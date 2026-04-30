import fs from "node:fs/promises";
import path from "node:path";
import { GitFsCache } from "./cache.ts";
import { deserializeManifest, RepoManifest, serializeManifest } from "./manifest.ts";
import type { BlobContent, CacheEntry, CacheOptions } from "./types.ts";

interface PersistentGitFsCacheOptions extends CacheOptions {
  dir: string;
}

function safeSegment(value: string): string {
  return encodeURIComponent(value === "" ? "__root__" : String(value));
}

function isFiniteTtl(ttlMs: number): boolean {
  return Number.isFinite(ttlMs) && ttlMs >= 0;
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function statIfExists(filePath: string): Promise<Awaited<ReturnType<typeof fs.stat>> | null> {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

async function writeFileAtomic(filePath: string, content: string | Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, content);
  await fs.rename(tempPath, filePath);
}

async function deleteIfExpired(filePath: string, ttlMs: number, nowMs: number): Promise<boolean> {
  if (!isFiniteTtl(ttlMs)) {
    return false;
  }
  const stat = await statIfExists(filePath);
  if (!stat) {
    return false;
  }
  if (nowMs - Number(stat.mtimeMs) <= ttlMs) {
    return false;
  }
  await fs.rm(filePath, { force: true });
  return true;
}

function remember<T>(
  store: Map<string, CacheEntry<T>>,
  key: string,
  loader: () => Promise<T> | T,
  { ttlMs, now }: { ttlMs: number; now: () => number },
): Promise<T> {
  const nowMs = now();
  const existing = store.get(key);
  if (existing && (!isFiniteTtl(ttlMs) || nowMs - existing.createdAt <= ttlMs)) {
    return existing.promise;
  }
  if (existing) {
    store.delete(key);
  }

  const entry: CacheEntry<T> = {
    createdAt: nowMs,
    promise: Promise.resolve()
      .then(loader)
      .catch((error) => {
        store.delete(key);
        throw error;
      }),
  };
  store.set(key, entry);
  return entry.promise;
}

async function listFiles(rootDir: string): Promise<string[]> {
  const output: string[] = [];
  const stack = [rootDir];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }
    let entries: import("node:fs").Dirent<string>[];
    try {
      entries = await fs.readdir(current, { withFileTypes: true }) as import("node:fs").Dirent<string>[];
    } catch {
      continue;
    }
    for (const entry of entries) {
      const filePath = path.join(current, String(entry.name));
      if (entry.isDirectory()) {
        stack.push(filePath);
      } else if (entry.isFile()) {
        output.push(filePath);
      }
    }
  }

  return output;
}

export class PersistentGitFsCache extends GitFsCache {
  dir: string;

  constructor({ dir, manifestTtlMs, blobTtlMs, now }: PersistentGitFsCacheOptions) {
    super({ manifestTtlMs, blobTtlMs, now });
    if (!dir || typeof dir !== "string") {
      throw new TypeError("PersistentGitFsCache requires a directory path");
    }
    this.dir = path.resolve(dir);
  }

  manifestFile(providerId: string, commitSha: string, root: string): string {
    return path.join(
      this.dir,
      "manifests",
      safeSegment(providerId),
      safeSegment(commitSha),
      `${safeSegment(root)}.json`,
    );
  }

  blobFile(providerId: string, commitSha: string, oid: string): string {
    return path.join(
      this.dir,
      "blobs",
      safeSegment(providerId),
      safeSegment(commitSha),
      safeSegment(oid),
    );
  }

  async getOrLoadManifest(
    providerId: string,
    commitSha: string,
    root: string,
    loader: () => Promise<RepoManifest> | RepoManifest,
  ): Promise<RepoManifest> {
    const key = this.manifestKey(providerId, commitSha, root);
    return remember(this.manifests, key, async () => {
      const filePath = this.manifestFile(providerId, commitSha, root);
      const nowMs = this.now();
      await deleteIfExpired(filePath, this.manifestTtlMs, nowMs);
      if (await pathExists(filePath)) {
        const content = await fs.readFile(filePath, "utf8");
        return deserializeManifest(JSON.parse(content));
      }

      const manifest = await loader();
      await writeFileAtomic(filePath, JSON.stringify(serializeManifest(manifest), null, 2));
      return manifest;
    }, { ttlMs: this.manifestTtlMs, now: this.now });
  }

  async getOrLoadBlob(
    providerId: string,
    commitSha: string,
    oid: string,
    loader: () => Promise<BlobContent> | BlobContent,
  ): Promise<BlobContent> {
    const key = this.blobKey(providerId, commitSha, oid);
    return remember(this.blobs, key, async () => {
      const filePath = this.blobFile(providerId, commitSha, oid);
      const nowMs = this.now();
      await deleteIfExpired(filePath, this.blobTtlMs, nowMs);
      if (await pathExists(filePath)) {
        return new Uint8Array(await fs.readFile(filePath));
      }

      const blob = await loader();
      const buffer = blob instanceof Uint8Array ? blob : Buffer.from(String(blob), "utf8");
      await writeFileAtomic(filePath, buffer);
      return blob;
    }, { ttlMs: this.blobTtlMs, now: this.now });
  }

  async pruneExpired(): Promise<{ manifests: number; blobs: number }> {
    const removed = await super.pruneExpired();
    const nowMs = this.now();
    const manifestFiles = await listFiles(path.join(this.dir, "manifests"));
    const blobFiles = await listFiles(path.join(this.dir, "blobs"));

    let manifestCount = removed.manifests;
    for (const filePath of manifestFiles) {
      if (await deleteIfExpired(filePath, this.manifestTtlMs, nowMs)) {
        manifestCount += 1;
      }
    }

    let blobCount = removed.blobs;
    for (const filePath of blobFiles) {
      if (await deleteIfExpired(filePath, this.blobTtlMs, nowMs)) {
        blobCount += 1;
      }
    }

    return {
      manifests: manifestCount,
      blobs: blobCount,
    };
  }
}
