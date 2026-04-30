import test from "node:test";
import assert from "node:assert/strict";
import { GitFsCache } from "../src/cache.ts";
import { GitRepoFilesystem } from "../src/git-repo-filesystem.ts";

class FeatureProvider {
  id: string;
  resolveRefCalls: string[];
  listTreeCalls: string[];
  blobCalls: Array<{ oid: string; commitSha?: string; path?: string; repoPath?: string; virtualPath?: string }>;
  refs: Record<string, string>;
  trees: Record<string, Array<{ kind: string; path: string; oid?: string }>>;
  blobs: Record<string, string>;

  constructor() {
    this.id = "feature:docs/repo";
    this.resolveRefCalls = [];
    this.listTreeCalls = [];
    this.blobCalls = [];
    this.refs = {
      main: "commit-1",
      alias: "commit-1",
      next: "commit-2",
    };
    this.trees = {
      "commit-1": [
        { kind: "file", path: "README.md", oid: "blob-readme" },
        { kind: "directory", path: "docs" },
        { kind: "directory", path: "docs/content" },
        { kind: "directory", path: "docs/content/en" },
        { kind: "file", path: "docs/content/en/index.md", oid: "blob-index" },
        { kind: "directory", path: "docs/content/en/guides" },
        { kind: "file", path: "docs/content/en/guides/setup.md", oid: "blob-setup" },
      ],
      "commit-2": [
        { kind: "directory", path: "docs" },
        { kind: "directory", path: "docs/content" },
        { kind: "directory", path: "docs/content/en" },
        { kind: "file", path: "docs/content/en/index.md", oid: "blob-index-v2" },
      ],
    };
    this.blobs = {
      "blob-readme": "Top level\n",
      "blob-index": "# Docs\nsearch term\n",
      "blob-setup": "Install\nsearch term\n",
      "blob-index-v2": "# Docs v2\n",
    };
  }

  async resolveRef(ref: string) {
    this.resolveRefCalls.push(ref);
    return {
      commitSha: this.refs[ref] ?? ref,
      committedAt: "2025-01-01T00:00:00.000Z",
    };
  }

  async listTree(commitSha: string): Promise<any[]> {
    this.listTreeCalls.push(commitSha);
    return this.trees[commitSha] ?? [];
  }

  async getBlob(request: { oid: string; commitSha?: string; path?: string; repoPath?: string; virtualPath?: string }): Promise<any> {
    this.blobCalls.push(request);
    return this.blobs[request.oid];
  }
}

function createFindLikeListing(paths: string[], suffix: string) {
  return paths.filter((entry) => entry.endsWith(suffix)).sort();
}

async function createRgLikeMatches(fs: GitRepoFilesystem, needle: string) {
  const matches: string[] = [];
  for (const filePath of fs.getAllPaths()) {
    if (!filePath.endsWith(".md")) {
      continue;
    }
    const content = await fs.readFile(filePath);
    if (content.includes(needle)) {
      matches.push(filePath);
    }
  }
  return matches.sort();
}

test("gitfs.md feature: repos can be browsed like local folders", async () => {
  const provider = new FeatureProvider();
  const fs = await GitRepoFilesystem.create({
    provider,
    ref: "main",
    root: "docs/content/en",
  });

  assert.deepEqual(await fs.readdir("/"), ["guides", "index.md"]);
  assert.deepEqual(createFindLikeListing(fs.getAllPaths(), ".md"), ["/guides/setup.md", "/index.md"]);
  assert.deepEqual(await createRgLikeMatches(fs, "search term"), ["/guides/setup.md", "/index.md"]);
  assert.equal(await fs.readFile("/index.md"), "# Docs\nsearch term\n");
  assert.equal(await fs.readFile("/guides/setup.md"), "Install\nsearch term\n");
});

test("gitfs.md feature: subtree manifests expose only the selected prefix", async () => {
  const provider = new FeatureProvider();
  const fs = await GitRepoFilesystem.create({
    provider,
    ref: "main",
    root: "docs/content/en",
  });

  assert.deepEqual(fs.getAllPaths(), ["/", "/guides", "/guides/setup.md", "/index.md"]);
  assert.equal(await fs.exists("/README.md"), false);
  await assert.rejects(() => fs.readFile("/README.md"), { code: "ENOENT" });
});

test("gitfs.md feature: manifest and blob caches are keyed by commit SHA", async () => {
  const provider = new FeatureProvider();
  const cache = new GitFsCache();
  const mainFs = await GitRepoFilesystem.create({
    provider,
    ref: "main",
    root: "docs/content/en",
    cache,
  });
  const aliasFs = await GitRepoFilesystem.create({
    provider,
    ref: "alias",
    root: "docs/content/en",
    cache,
  });
  const nextFs = await GitRepoFilesystem.create({
    provider,
    ref: "next",
    root: "docs/content/en",
    cache,
  });

  assert.equal(provider.listTreeCalls.filter((value) => value === "commit-1").length, 1);
  assert.equal(provider.listTreeCalls.filter((value) => value === "commit-2").length, 1);
  assert.equal(provider.blobCalls.length, 0);

  assert.equal(await mainFs.readFile("/index.md"), "# Docs\nsearch term\n");
  assert.equal(await aliasFs.readFile("/index.md"), "# Docs\nsearch term\n");
  assert.equal(await nextFs.readFile("/index.md"), "# Docs v2\n");

  assert.equal(provider.blobCalls.filter((call) => call.oid === "blob-index").length, 1);
  assert.equal(provider.blobCalls.filter((call) => call.oid === "blob-index-v2").length, 1);
});

test("gitfs.md feature: the adapter is provider-agnostic and just-bash-shaped", async () => {
  const provider = new FeatureProvider();
  const fs = await GitRepoFilesystem.create({ provider, ref: "main", root: "docs/content/en" });

  for (const method of [
    "readFile",
    "readFileBuffer",
    "writeFile",
    "appendFile",
    "exists",
    "stat",
    "mkdir",
    "readdir",
    "readdirWithFileTypes",
    "rm",
    "cp",
    "mv",
    "resolvePath",
    "getAllPaths",
    "chmod",
    "symlink",
    "link",
    "readlink",
    "lstat",
    "realpath",
    "utimes",
  ]) {
    assert.equal(typeof (fs as unknown as Record<string, unknown>)[method], "function", `${method} should exist for just-bash compatibility`);
  }

  await assert.rejects(() => fs.writeFile("/note.md", "hello"), { code: "EROFS" });
});

test("gitfs.md feature: cache retries after transient loader failures", async () => {
  let attempts = 0;
  const cache = new GitFsCache();

  await assert.rejects(
    () =>
      cache.getOrLoadBlob("provider", "commit", "blob", async () => {
        attempts += 1;
        throw new Error("temporary failure");
      }),
    { message: /temporary failure/ },
  );

  const value = await cache.getOrLoadBlob("provider", "commit", "blob", async () => {
    attempts += 1;
    return "ok";
  });

  assert.equal(value, "ok");
  assert.equal(attempts, 2);
});
