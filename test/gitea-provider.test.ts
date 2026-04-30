import test from "node:test";
import assert from "node:assert/strict";
import { GiteaProvider } from "../src/providers/gitea.ts";

function jsonResponse(body: unknown, init: { status?: number } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json" },
  });
}

test("GiteaProvider hits commit, tree, and blob endpoints", async () => {
  const calls = [];
  const provider = new GiteaProvider({
    owner: "tea",
    repo: "demo",
    token: "secret",
    fetch: async (url, options) => {
      const href = String(url);
      calls.push({ href, options });
      if (href.endsWith("/repos/tea/demo/commits/main")) {
        return jsonResponse({
          sha: "commit-1",
          commit: {
            committer: { date: "2025-04-01T00:00:00.000Z" },
            tree: { sha: "tree-1" },
          },
        });
      }
      if (href.endsWith("/repos/tea/demo/git/trees/tree-1?recursive=1")) {
        return jsonResponse({
          truncated: false,
          tree: [
            { path: "docs", type: "tree", mode: "040000", sha: "tree-docs" },
            { path: "docs/latest", type: "blob", mode: "120000", sha: "blob-link", size: 14 },
            { path: "docs/index.md", type: "blob", mode: "100644", sha: "blob-index", size: 6 },
          ],
        });
      }
      if (href.endsWith("/repos/tea/demo/git/blobs/blob-index")) {
        return jsonResponse({ encoding: "base64", content: "SGVsbG8K" });
      }
      throw new Error(`unexpected url: ${href}`);
    },
  });

  const ref = await provider.resolveRef("main");
  assert.deepEqual(ref, {
    commitSha: "commit-1",
    committedAt: "2025-04-01T00:00:00.000Z",
  });

  const entries = await provider.listTree("commit-1");
  assert.deepEqual(entries, [
    { kind: "directory", path: "docs", oid: "tree-docs", mode: 0o040000 },
    { kind: "symlink", path: "docs/latest", oid: "blob-link", mode: 0o120000, size: 14 },
    { kind: "file", path: "docs/index.md", oid: "blob-index", mode: 0o100644, size: 6 },
  ]);

  const blob = await provider.getBlob({ oid: "blob-index" });
  assert.equal(Buffer.from(blob).toString("utf8"), "Hello\n");
  assert.equal(calls[0].options.headers.Authorization, "token secret");
});

test("GiteaProvider supports bearer auth and truncated tree errors", async () => {
  let authHeader;
  const provider = new GiteaProvider({
    owner: "tea",
    repo: "demo",
    token: "secret",
    tokenType: "bearer",
    fetch: async (url, options) => {
      authHeader = (options?.headers as Record<string, string> | undefined)?.Authorization;
      if (String(url).endsWith("/repos/tea/demo/commits/main")) {
        return jsonResponse({
          sha: "commit-1",
          commit: { tree: { sha: "tree-1" } },
        });
      }
      return jsonResponse({ truncated: true, tree: [] });
    },
  });

  await provider.resolveRef("main");
  await assert.rejects(() => provider.listTree("commit-1"), {
    message: /was truncated/,
  });
  assert.equal(authHeader, "Bearer secret");
});
