import test from "node:test";
import assert from "node:assert/strict";
import { runCli } from "../src/cli/app.ts";

class FakeProvider {
  async resolveRef(ref) {
    return {
      commitSha: ref === "main" ? "commit-1" : ref,
      committedAt: "2025-05-01T00:00:00.000Z",
    };
  }

  async listTree() {
    return [
      { kind: "file", path: "docs/index.md", oid: "blob-index", size: 6 },
      { kind: "symlink", path: "docs/latest", oid: "blob-link", size: 8 },
    ];
  }

  async getBlob({ oid }) {
    if (oid === "blob-link") {
      return "index.md";
    }
    return "Hello\n";
  }
}

function createStream() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(String(chunk));
    },
    text() {
      return chunks.join("");
    },
  };
}

const providerFactories = {
  fake: () => new FakeProvider(),
};

test("runCli supports ls, cat, info, and readlink", async () => {
  const stdout = createStream();
  const stderr = createStream();

  assert.equal(
    await runCli({
      argv: ["--provider", "fake", "--ref", "main", "--root", "docs", "ls", "/"],
      stdout,
      stderr,
      providerFactories,
    }),
    0,
  );
  assert.equal(stdout.text(), "index.md\nlatest\n");
  assert.equal(stderr.text(), "");

  const catStdout = createStream();
  assert.equal(
    await runCli({
      argv: ["--provider", "fake", "--ref", "main", "--root", "docs", "cat", "/latest"],
      stdout: catStdout,
      stderr: createStream(),
      providerFactories,
    }),
    0,
  );
  assert.equal(catStdout.text(), "Hello\n");

  const infoStdout = createStream();
  assert.equal(
    await runCli({
      argv: ["--provider", "fake", "--ref", "main", "--root", "docs", "info"],
      stdout: infoStdout,
      stderr: createStream(),
      providerFactories,
    }),
    0,
  );
  assert.match(infoStdout.text(), /"commitSha": "commit-1"/);

  const readlinkStdout = createStream();
  assert.equal(
    await runCli({
      argv: ["--provider", "fake", "--ref", "main", "--root", "docs", "readlink", "/latest"],
      stdout: readlinkStdout,
      stderr: createStream(),
      providerFactories,
    }),
    0,
  );
  assert.equal(readlinkStdout.text(), "index.md\n");
});

test("runCli reports usage errors and help output", async () => {
  const helpStdout = createStream();
  assert.equal(
    await runCli({
      argv: ["--help"],
      stdout: helpStdout,
      stderr: createStream(),
      providerFactories,
    }),
    0,
  );
  assert.match(helpStdout.text(), /Usage:/);

  const stderr = createStream();
  assert.equal(
    await runCli({
      argv: ["--provider", "fake", "bogus"],
      stdout: createStream(),
      stderr,
      providerFactories,
    }),
    2,
  );
  assert.match(stderr.text(), /Unknown command 'bogus'/);
  assert.match(stderr.text(), /Usage:/);
});
