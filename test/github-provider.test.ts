import test from "node:test";
import assert from "node:assert/strict";
import { GitHubProvider } from "../src/providers/github.ts";

function jsonResponse(body: unknown, init: { status?: number } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json" },
  });
}

test("GitHubProvider hits commit, tree, and blob endpoints", async () => {
  const calls = [];
  const provider = new GitHubProvider({
    owner: "octo",
    repo: "demo",
    token: "secret",
    fetch: async (url, options) => {
      const href = String(url);
      calls.push({ url: href, options });
      if (href.endsWith("/repos/octo/demo/commits/main")) {
        return jsonResponse({
          sha: "commit-1",
          commit: {
            committer: { date: "2025-02-01T00:00:00.000Z" },
            tree: { sha: "tree-1" },
          },
        });
      }
      if (href.includes("/git/trees/tree-1?recursive=1")) {
        return jsonResponse({
          truncated: false,
          tree: [
            { path: "docs", type: "tree", mode: "040000", sha: "tree-docs" },
            {
              path: "docs/latest",
              type: "blob",
              mode: "120000",
              sha: "blob-link",
              size: 14,
            },
            {
              path: "docs/index.md",
              type: "blob",
              mode: "100644",
              sha: "blob-index",
              size: 6,
            },
          ],
        });
      }
      if (href.endsWith("/repos/octo/demo/git/blobs/blob-index")) {
        return jsonResponse({ encoding: "base64", content: "SGVsbG8K" });
      }
      throw new Error(`unexpected url: ${href}`);
    },
  });

  const ref = await provider.resolveRef("main");
  assert.deepEqual(ref, {
    commitSha: "commit-1",
    committedAt: "2025-02-01T00:00:00.000Z",
  });

  const entries = await provider.listTree("commit-1");
  assert.deepEqual(entries, [
    { kind: "directory", path: "docs", oid: "tree-docs", mode: 0o040000 },
    { kind: "symlink", path: "docs/latest", oid: "blob-link", mode: 0o120000, size: 14 },
    { kind: "file", path: "docs/index.md", oid: "blob-index", mode: 0o100644, size: 6 },
  ]);

  const blob = await provider.getBlob({ oid: "blob-index" });
  assert.equal(Buffer.from(blob).toString("utf8"), "Hello\n");
  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.headers.Authorization, "Bearer secret");
});

test("GitHubProvider throws when GitHub truncates the recursive tree", async () => {
  const provider = new GitHubProvider({
    owner: "octo",
    repo: "demo",
    fetch: async (url) => {
      if (String(url).includes("/git/trees/tree-1?recursive=1")) {
        return jsonResponse({ truncated: true, tree: [] });
      }
      return jsonResponse({ sha: "commit-1", commit: { tree: { sha: "tree-1" } } });
    },
  });

  await assert.rejects(() => provider.listTree("commit-1"), {
    message: /was truncated/,
  });
});

test("GitHubProvider surfaces API errors with GitHub messages", async () => {
  const provider = new GitHubProvider({
    owner: "octo",
    repo: "demo",
    fetch: async () => jsonResponse({ message: "Not Found" }, { status: 404 }),
  });

  await assert.rejects(() => provider.resolveRef("missing"), {
    message: /Not Found/,
  });
});
