import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { GitFsCache } from "../src/cache.ts";
import { buildManifest } from "../src/manifest.ts";
import { PersistentGitFsCache } from "../src/persistent-cache.ts";

function createManifest(label: string) {
  return buildManifest({
    providerId: "provider",
    commitSha: `commit-${label}`,
    root: "root",
    entries: [{ kind: "file", path: "root/index.md", oid: `blob-${label}` }],
  });
}

test("GitFsCache reloads expired entries and prunes them", async () => {
  let now = 1_000;
  const cache = new GitFsCache({
    manifestTtlMs: 100,
    blobTtlMs: 100,
    now: () => now,
  });

  let manifestLoads = 0;
  let blobLoads = 0;

  assert.equal(
    (await cache.getOrLoadManifest("provider", "commit", "root", async () => {
      manifestLoads += 1;
      return createManifest("a");
    })).commitSha,
    "commit-a",
  );
  assert.equal(
    await cache.getOrLoadBlob("provider", "commit", "blob", async () => {
      blobLoads += 1;
      return "blob-a";
    }),
    "blob-a",
  );

  now += 50;
  assert.equal(
    (await cache.getOrLoadManifest("provider", "commit", "root", async () => {
      manifestLoads += 1;
      return createManifest("b");
    })).commitSha,
    "commit-a",
  );
  assert.equal(
    await cache.getOrLoadBlob("provider", "commit", "blob", async () => {
      blobLoads += 1;
      return "blob-b";
    }),
    "blob-a",
  );

  now += 1000;
  assert.equal(
    (await cache.getOrLoadManifest("provider", "commit", "root", async () => {
      manifestLoads += 1;
      return createManifest("c");
    })).commitSha,
    "commit-c",
  );
  assert.equal(
    await cache.getOrLoadBlob("provider", "commit", "blob", async () => {
      blobLoads += 1;
      return "blob-c";
    }),
    "blob-c",
  );

  now += 1000;
  const removed = await cache.pruneExpired();
  assert.deepEqual(removed, { manifests: 1, blobs: 1 });
  assert.equal(manifestLoads, 2);
  assert.equal(blobLoads, 2);
});

test("PersistentGitFsCache prunes expired files from disk", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gitfs-ttl-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  let now = Date.now();
  const cache = new PersistentGitFsCache({
    dir,
    manifestTtlMs: 10,
    blobTtlMs: 10,
    now: () => now,
  });

  await cache.getOrLoadManifest("provider", "commit", "root", async () => createManifest("disk"));
  await cache.getOrLoadBlob("provider", "commit", "blob", async () => "payload");

  const manifestFile = cache.manifestFile("provider", "commit", "root");
  const blobFile = cache.blobFile("provider", "commit", "blob");
  const oldDate = new Date(0);
  await fs.utimes(manifestFile, oldDate, oldDate);
  await fs.utimes(blobFile, oldDate, oldDate);

  now += 1000;
  cache.clear();
  const removed = await cache.pruneExpired();

  assert.deepEqual(removed, { manifests: 1, blobs: 1 });
  assert.equal(await fs.stat(manifestFile).catch(() => null), null);
  assert.equal(await fs.stat(blobFile).catch(() => null), null);
});
