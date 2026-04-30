import test from "node:test";
import assert from "node:assert/strict";
import {
  buildManifest,
  deserializeManifest,
  serializeManifest,
} from "../src/manifest.ts";

test("buildManifest normalizes paths and strips subtree prefixes", () => {
  const manifest = buildManifest({
    providerId: "fake",
    commitSha: "abc123",
    root: "docs/content/en",
    mtime: new Date("2025-01-01T00:00:00Z"),
    entries: [
      { kind: "file", path: "README.md", oid: "ignore" },
      { kind: "file", path: "docs/content/en/index.md", oid: "1", size: 10 },
      { kind: "file", path: "docs/content/en/guide/setup.md", oid: "2", size: 20 },
      { kind: "symlink", path: "docs/content/en/latest", oid: "3", size: 7 },
    ],
  });

  assert.deepEqual(manifest.paths(), [
    "/",
    "/guide",
    "/guide/setup.md",
    "/index.md",
    "/latest",
  ]);
  assert.deepEqual(manifest.list("/"), ["guide", "index.md", "latest"]);
  assert.deepEqual(manifest.list("/guide"), ["setup.md"]);
  assert.equal(manifest.getNode("/index.md")?.kind, "file");
  assert.equal(manifest.getNode("/latest")?.kind, "symlink");
  assert.equal(manifest.root, "docs/content/en");
});

test("buildManifest keeps repo root at slash when no subtree is provided", () => {
  const manifest = buildManifest({
    providerId: "fake",
    commitSha: "abc123",
    entries: [{ kind: "file", path: "src/index.ts", oid: "1" }],
  });

  assert.deepEqual(manifest.paths(), ["/", "/src", "/src/index.ts"]);
  assert.deepEqual(manifest.list("/"), ["src"]);
});

test("buildManifest skips submodules and records warnings", () => {
  const manifest = buildManifest({
    providerId: "fake",
    commitSha: "abc123",
    entries: [
      { kind: "submodule", path: "vendor/tooling", oid: "deadbeef" },
      { kind: "file", path: "README.md", oid: "1" },
    ],
  });

  assert.deepEqual(manifest.paths(), ["/", "/README.md"]);
  assert.deepEqual(manifest.warnings, ["Skipped submodule 'vendor/tooling'"]);
});

test("buildManifest stores repo paths for lazy blob loaders", () => {
  const manifest = buildManifest({
    providerId: "fake",
    commitSha: "abc123",
    root: "docs",
    entries: [{ kind: "file", path: "docs/guide/setup.md", oid: "1" }],
  });

  assert.equal(manifest.getNode("/guide/setup.md")?.repoPath, "docs/guide/setup.md");
});

test("buildManifest rejects missing subtree roots", () => {
  assert.throws(
    () =>
      buildManifest({
        providerId: "fake",
        commitSha: "abc123",
        root: "docs/missing",
        entries: [{ kind: "file", path: "docs/index.md", oid: "1" }],
      }),
    { code: "ENOENT" },
  );
});

test("buildManifest rejects subtree roots that are files", () => {
  assert.throws(
    () =>
      buildManifest({
        providerId: "fake",
        commitSha: "abc123",
        root: "docs/index.md",
        entries: [{ kind: "file", path: "docs/index.md", oid: "1" }],
      }),
    { code: "ENOTDIR" },
  );
});

test("manifest serialization round-trips directories, files, symlinks, and inline content", () => {
  const original = buildManifest({
    providerId: "fake",
    commitSha: "abc123",
    root: "docs",
    mtime: new Date("2025-04-01T00:00:00.000Z"),
    entries: [
      { kind: "file", path: "docs/index.md", oid: "1", content: "hello\n" },
      { kind: "symlink", path: "docs/latest", oid: "2", content: "index.md" },
      {
        kind: "file",
        path: "docs/logo.bin",
        oid: "3",
        content: new Uint8Array([1, 2, 3]),
      },
    ],
  });

  const restored = deserializeManifest(serializeManifest(original));
  assert.deepEqual(restored.paths(), ["/", "/index.md", "/latest", "/logo.bin"]);
  assert.equal(restored.getNode("/index.md")?.content, "hello\n");
  assert.equal(restored.getNode("/latest")?.content, "index.md");
  assert.deepEqual(
    [...((restored.getNode("/") as { children: Set<string> }).children)],
    ["index.md", "latest", "logo.bin"],
  );
  assert.deepEqual(
    [...((restored.getNode("/logo.bin") as { content: Uint8Array }).content)],
    [1, 2, 3],
  );
});
