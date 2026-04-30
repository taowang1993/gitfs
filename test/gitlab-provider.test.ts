import test from "node:test";
import assert from "node:assert/strict";
import { GitLabProvider } from "../src/providers/gitlab.ts";

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: init.headers ?? { "content-type": "application/json" },
  });
}

test("GitLabProvider hits commit, paginated tree, and raw blob endpoints", async () => {
  const calls = [];
  const provider = new GitLabProvider({
    project: "group/demo",
    token: "secret",
    tokenType: "private-token",
    fetch: async (url, options) => {
      const resolvedUrl = url instanceof URL ? url : new URL(String(url));
      const href = resolvedUrl.toString();
      const page = resolvedUrl.searchParams.get("page");
      calls.push({ href, options });
      if (href.endsWith("/projects/group%2Fdemo/repository/commits/main")) {
        return jsonResponse({
          id: "commit-1",
          committed_date: "2025-03-01T00:00:00.000Z",
        });
      }
      if (href.includes("/repository/tree?") && page === "1") {
        return jsonResponse(
          [
            { path: "docs", type: "tree", mode: "040000", id: "tree-docs" },
            { path: "docs/latest", type: "blob", mode: "120000", id: "blob-link", size: 14 },
          ],
          { headers: { "content-type": "application/json", "x-next-page": "2" } },
        );
      }
      if (href.includes("/repository/tree?") && page === "2") {
        return jsonResponse(
          [
            {
              path: "docs/index.md",
              type: "blob",
              mode: "100644",
              id: "blob-index",
              size: 6,
            },
            { path: "vendor/tool", type: "commit", mode: "160000", id: "submodule-1" },
          ],
          { headers: { "content-type": "application/json", "x-next-page": "" } },
        );
      }
      if (href.endsWith("/projects/group%2Fdemo/repository/blobs/blob-index/raw")) {
        return new Response(Buffer.from("Hello\n"), { status: 200 });
      }
      throw new Error(`unexpected url: ${href}`);
    },
  });

  const ref = await provider.resolveRef("main");
  assert.deepEqual(ref, {
    commitSha: "commit-1",
    committedAt: "2025-03-01T00:00:00.000Z",
  });

  const entries = await provider.listTree("commit-1");
  assert.deepEqual(entries, [
    { kind: "directory", path: "docs", oid: "tree-docs", mode: 0o040000 },
    { kind: "symlink", path: "docs/latest", oid: "blob-link", mode: 0o120000, size: 14 },
    { kind: "file", path: "docs/index.md", oid: "blob-index", mode: 0o100644, size: 6 },
    { kind: "submodule", path: "vendor/tool", oid: "submodule-1", mode: 0o160000 },
  ]);

  const blob = await provider.getBlob({ oid: "blob-index" });
  assert.equal(Buffer.from(blob).toString("utf8"), "Hello\n");
  assert.equal(calls.length, 4);
  assert.equal(calls[0].options.headers["PRIVATE-TOKEN"], "secret");
});

test("GitLabProvider uses bearer auth by default and surfaces API errors", async () => {
  let header;
  const provider = new GitLabProvider({
    project: "group/demo",
    token: "secret",
    fetch: async (_url, options) => {
      header = (options?.headers as Record<string, string> | undefined)?.Authorization;
      return jsonResponse({ message: "404 Commit Not Found" }, { status: 404 });
    },
  });

  await assert.rejects(() => provider.resolveRef("missing"), {
    message: /404 Commit Not Found/,
  });
  assert.equal(header, "Bearer secret");
});
