import test from "node:test";
import assert from "node:assert/strict";
import { GitFsCache } from "../src/cache.ts";
import { GitRepoFilesystem } from "../src/git-repo-filesystem.ts";

class FakeProvider {
  id: string;
  resolveCalls: string[];
  listTreeCalls: Map<string, number>;
  getBlobCalls: Map<string, number>;
  getBlobRequests: Array<{ oid: string; commitSha?: string; path?: string; repoPath?: string; virtualPath?: string }>;
  refs: Record<string, string>;
  trees: Record<string, Array<{ kind: string; path: string; oid: string; size: number }>>;
  blobs: Record<string, string>;

  constructor() {
    this.id = "fake:demo/repo";
    this.resolveCalls = [];
    this.listTreeCalls = new Map();
    this.getBlobCalls = new Map();
    this.getBlobRequests = [];
    this.refs = {
      main: "commit-1",
      stable: "commit-1",
      next: "commit-2",
      broken: "commit-broken",
      looping: "commit-looping",
    };
    this.trees = {
      "commit-1": [
        { kind: "file", path: "README.md", oid: "blob-readme", size: 8 },
        { kind: "file", path: "docs/guide/setup.md", oid: "blob-setup", size: 12 },
        { kind: "symlink", path: "docs/latest", oid: "blob-latest", size: 14 },
      ],
      "commit-2": [{ kind: "file", path: "docs/guide/setup.md", oid: "blob-setup-2", size: 8 }],
      "commit-broken": [{ kind: "symlink", path: "docs/latest", oid: "blob-broken", size: 19 }],
      "commit-looping": [
        { kind: "symlink", path: "docs/a", oid: "blob-loop-a", size: 1 },
        { kind: "symlink", path: "docs/b", oid: "blob-loop-b", size: 1 },
      ],
    };
    this.blobs = {
      "blob-readme": "README\n",
      "blob-setup": "Setup guide\n",
      "blob-latest": "guide/setup.md",
      "blob-setup-2": "Updated\n",
      "blob-broken": "missing/file.md",
      "blob-loop-a": "b",
      "blob-loop-b": "a",
    };
  }

  async resolveRef(ref: string) {
    this.resolveCalls.push(ref);
    return {
      commitSha: this.refs[ref] ?? ref,
      committedAt: "2025-01-01T00:00:00.000Z",
    };
  }

  async listTree(commitSha: string): Promise<any[]> {
    this.listTreeCalls.set(commitSha, (this.listTreeCalls.get(commitSha) ?? 0) + 1);
    return this.trees[commitSha] ?? [];
  }

  async getBlob(request: { oid: string; commitSha?: string; path?: string; repoPath?: string; virtualPath?: string }): Promise<any> {
    this.getBlobRequests.push(request);
    this.getBlobCalls.set(request.oid, (this.getBlobCalls.get(request.oid) ?? 0) + 1);
    return this.blobs[request.oid];
  }
}

test("GitRepoFilesystem exposes a subtree as a read-only filesystem", async () => {
  const provider = new FakeProvider();
  const fs = await GitRepoFilesystem.create({
    provider,
    ref: "main",
    root: "docs",
  });

  assert.deepEqual(await fs.readdir("/"), ["guide", "latest"]);
  assert.deepEqual(await fs.readdirWithFileTypes("/"), [
    { name: "guide", isFile: false, isDirectory: true, isSymbolicLink: false },
    { name: "latest", isFile: false, isDirectory: false, isSymbolicLink: true },
  ]);
  assert.deepEqual(fs.getAllPaths(), ["/", "/guide", "/guide/setup.md", "/latest"]);
  assert.equal(fs.resolvePath("/guide", "../latest"), "/latest");

  assert.equal(provider.getBlobCalls.size, 0);
  assert.equal(await fs.readFile("/guide/setup.md"), "Setup guide\n");
  assert.equal(await fs.readFile("/latest"), "Setup guide\n");
  assert.equal(await fs.readlink("/latest"), "guide/setup.md");
  assert.equal(await fs.realpath("/latest"), "/guide/setup.md");
  assert.equal(await fs.exists("/latest"), true);
  assert.equal(await fs.exists("/missing"), false);

  const linkedStat = await fs.stat("/latest");
  assert.equal(linkedStat.isFile, true);
  assert.equal(linkedStat.isSymbolicLink, false);

  const linkedLstat = await fs.lstat("/latest");
  assert.equal(linkedLstat.isFile, false);
  assert.equal(linkedLstat.isSymbolicLink, true);

  assert.deepEqual(provider.getBlobRequests[0], {
    commitSha: "commit-1",
    oid: "blob-setup",
    path: "docs/guide/setup.md",
    repoPath: "docs/guide/setup.md",
    virtualPath: "/guide/setup.md",
  });

  await assert.rejects(() => fs.writeFile("/new.txt", "hello"), { code: "EROFS" });
  await assert.rejects(() => fs.appendFile("/new.txt", "hello"), { code: "EROFS" });
  await assert.rejects(() => fs.mkdir("/new-dir"), { code: "EROFS" });
  await assert.rejects(() => fs.rm("/guide/setup.md"), { code: "EROFS" });
  await assert.rejects(() => fs.cp("/guide/setup.md", "/copy.md"), { code: "EROFS" });
  await assert.rejects(() => fs.mv("/guide/setup.md", "/move.md"), { code: "EROFS" });
  await assert.rejects(() => fs.chmod("/guide/setup.md", 0o777), { code: "EROFS" });
  await assert.rejects(() => fs.symlink("target", "/link"), { code: "EROFS" });
  await assert.rejects(() => fs.link("/guide/setup.md", "/link"), { code: "EROFS" });
  await assert.rejects(() => fs.utimes("/guide/setup.md", new Date(), new Date()), { code: "EROFS" });
});

test("GitRepoFilesystem caches manifests and blobs by commit SHA", async () => {
  const provider = new FakeProvider();
  const cache = new GitFsCache();

  const fsA = await GitRepoFilesystem.create({ provider, ref: "main", root: "docs", cache });
  const fsB = await GitRepoFilesystem.create({ provider, ref: "stable", root: "docs", cache });

  assert.deepEqual(await fsA.readdir("/"), ["guide", "latest"]);
  assert.deepEqual(await fsB.readdir("/"), ["guide", "latest"]);
  assert.equal(provider.listTreeCalls.get("commit-1"), 1);

  assert.equal(await fsA.readFile("/guide/setup.md"), "Setup guide\n");
  assert.equal(await fsB.readFile("/guide/setup.md"), "Setup guide\n");
  assert.equal(provider.getBlobCalls.get("blob-setup"), 1);
});

test("GitRepoFilesystem invalidates cache naturally when the commit SHA changes", async () => {
  const provider = new FakeProvider();
  const cache = new GitFsCache();

  const fs = await GitRepoFilesystem.create({ provider, ref: "next", root: "docs", cache });

  assert.equal(await fs.readFile("/guide/setup.md"), "Updated\n");
  assert.equal(provider.listTreeCalls.get("commit-2"), 1);
  assert.equal(provider.getBlobCalls.get("blob-setup-2"), 1);
  assert.equal(fs.info().commitSha, "commit-2");
});

test("GitRepoFilesystem treats broken symlinks as non-existent for exists() and loops as ELOOP", async () => {
  const provider = new FakeProvider();
  const brokenFs = await GitRepoFilesystem.create({ provider, ref: "broken", root: "docs" });
  const loopingFs = await GitRepoFilesystem.create({ provider, ref: "looping", root: "docs" });

  assert.equal(await brokenFs.exists("/latest"), false);
  await assert.rejects(() => brokenFs.realpath("/latest"), { code: "ENOENT" });
  await assert.rejects(() => loopingFs.realpath("/a"), { code: "ELOOP" });
  assert.equal(await loopingFs.exists("/a"), false);
});
