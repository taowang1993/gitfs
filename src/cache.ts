import type { BlobContent, CacheEntry, CacheOptions } from "./types.ts";
import type { RepoManifest } from "./manifest.ts";

function createStore<T>(): Map<string, CacheEntry<T>> {
  return new Map();
}

function isFiniteTtl(ttlMs: number): boolean {
  return Number.isFinite(ttlMs) && ttlMs >= 0;
}

function isExpired<T>(entry: CacheEntry<T>, ttlMs: number, nowMs: number): boolean {
  return isFiniteTtl(ttlMs) && nowMs - entry.createdAt > ttlMs;
}

function remember<T>(
  store: Map<string, CacheEntry<T>>,
  key: string,
  loader: () => Promise<T> | T,
  { ttlMs, now }: { ttlMs: number; now: () => number },
): Promise<T> {
  const nowMs = now();
  const existing = store.get(key);
  if (existing && !isExpired(existing, ttlMs, nowMs)) {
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

function pruneStore<T>(store: Map<string, CacheEntry<T>>, ttlMs: number, nowMs: number): number {
  if (!isFiniteTtl(ttlMs)) {
    return 0;
  }

  let removed = 0;
  for (const [key, entry] of store.entries()) {
    if (isExpired(entry, ttlMs, nowMs)) {
      store.delete(key);
      removed += 1;
    }
  }
  return removed;
}

export class GitFsCache {
  manifests: Map<string, CacheEntry<RepoManifest>>;
  blobs: Map<string, CacheEntry<BlobContent>>;
  manifestTtlMs: number;
  blobTtlMs: number;
  now: () => number;

  constructor({
    manifestTtlMs = Number.POSITIVE_INFINITY,
    blobTtlMs = Number.POSITIVE_INFINITY,
    now = () => Date.now(),
  }: CacheOptions = {}) {
    this.manifests = createStore<RepoManifest>();
    this.blobs = createStore<BlobContent>();
    this.manifestTtlMs = manifestTtlMs;
    this.blobTtlMs = blobTtlMs;
    this.now = now;
  }

  manifestKey(providerId: string, commitSha: string, root: string): string {
    return `${providerId}::${commitSha}::${root}`;
  }

  blobKey(providerId: string, commitSha: string, oid: string): string {
    return `${providerId}::${commitSha}::${oid}`;
  }

  async getOrLoadManifest(
    providerId: string,
    commitSha: string,
    root: string,
    loader: () => Promise<RepoManifest> | RepoManifest,
  ): Promise<RepoManifest> {
    const key = this.manifestKey(providerId, commitSha, root);
    return remember(this.manifests, key, loader, {
      ttlMs: this.manifestTtlMs,
      now: this.now,
    });
  }

  async getOrLoadBlob(
    providerId: string,
    commitSha: string,
    oid: string,
    loader: () => Promise<BlobContent> | BlobContent,
  ): Promise<BlobContent> {
    const key = this.blobKey(providerId, commitSha, oid);
    return remember(this.blobs, key, loader, {
      ttlMs: this.blobTtlMs,
      now: this.now,
    });
  }

  async pruneExpired(): Promise<{ manifests: number; blobs: number }> {
    const nowMs = this.now();
    return {
      manifests: pruneStore(this.manifests, this.manifestTtlMs, nowMs),
      blobs: pruneStore(this.blobs, this.blobTtlMs, nowMs),
    };
  }

  clear(): void {
    this.manifests.clear();
    this.blobs.clear();
  }
}
