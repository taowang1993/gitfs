import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { PersistentGitFsCache } from "../src/persistent-cache.ts";
import { GitRepoFilesystem } from "../src/git-repo-filesystem.ts";

class PersistentProvider {
  id: string;
  resolveCalls: number;
  listTreeCalls: number;
  getBlobCalls: number;

  constructor() {
    this.id = "persistent:demo/repo";
    this.resolveCalls = 0;
    this.listTreeCalls = 0;
    this.getBlobCalls = 0;
  }

  async resolveRef(ref: string) {
    this.resolveCalls += 1;
    return {
      commitSha: ref === "main" ? "commit-1" : ref,
      committedAt: "2025-01-01T00:00:00.000Z",
    };
  }

  async listTree(): Promise<any[]> {
    this.listTreeCalls += 1;
    return [
      { kind: "file", path: "docs/index.md", oid: "blob-index", size: 7 },
      { kind: "symlink", path: "docs/latest", oid: "blob-link", size: 8 },
    ];
  }

  async getBlob({ oid }: { oid: string }): Promise<any> {
    this.getBlobCalls += 1;
    if (oid === "blob-index") {
      return new Uint8Array(Buffer.from("Hello\n"));
    }
    return "index.md";
  }
}

test("PersistentGitFsCache reuses manifest and blob data across cache instances", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gitfs-persistent-cache-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const firstProvider = new PersistentProvider();
  const firstCache = new PersistentGitFsCache({ dir });
  const firstFs = await GitRepoFilesystem.create({
    provider: firstProvider,
    ref: "main",
    root: "docs",
    cache: firstCache,
  });

  assert.equal(await firstFs.readFile("/index.md"), "Hello\n");
  assert.equal(await firstFs.readFile("/latest"), "Hello\n");
  assert.equal(firstProvider.listTreeCalls, 1);
  assert.equal(firstProvider.getBlobCalls, 2);

  const secondProvider = new PersistentProvider();
  const secondCache = new PersistentGitFsCache({ dir });
  const secondFs = await GitRepoFilesystem.create({
    provider: secondProvider,
    ref: "main",
    root: "docs",
    cache: secondCache,
  });

  assert.equal(await secondFs.readFile("/index.md"), "Hello\n");
  assert.equal(Buffer.from(await secondFs.readFileBuffer("/index.md")).toString("utf8"), "Hello\n");
  assert.equal(secondProvider.resolveCalls, 1);
  assert.equal(secondProvider.listTreeCalls, 0);
  assert.equal(secondProvider.getBlobCalls, 0);

  const manifestDirEntries = await fs.readdir(path.join(dir, "manifests"));
  const blobDirEntries = await fs.readdir(path.join(dir, "blobs"));
  assert.equal(manifestDirEntries.length, 1);
  assert.equal(blobDirEntries.length, 1);
});

test("PersistentGitFsCache persists blobs when used directly", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gitfs-persistent-blob-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  let loads = 0;
  const cacheA = new PersistentGitFsCache({ dir });
  const blobA = await cacheA.getOrLoadBlob("provider", "commit", "blob", async () => {
    loads += 1;
    return "payload";
  });
  assert.equal(blobA, "payload");

  const cacheB = new PersistentGitFsCache({ dir });
  const blobB = await cacheB.getOrLoadBlob("provider", "commit", "blob", async () => {
    loads += 1;
    return "new payload";
  });
  assert.equal(Buffer.from(blobB).toString("utf8"), "payload");
  assert.equal(loads, 1);
});
