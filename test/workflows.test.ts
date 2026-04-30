import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

async function readText(path: URL) {
  return fs.readFile(path, "utf8");
}

test("CI workflow runs install, check, and pack verification", async () => {
  const content = await readText(new URL("../.github/workflows/ci.yml", import.meta.url));

  assert.match(content, /uses: actions\/checkout@v4/);
  assert.match(content, /uses: actions\/setup-node@v4/);
  assert.match(content, /node-version: 22/);
  assert.match(content, /npm ci/);
  assert.match(content, /npm run check/);
  assert.match(content, /npm run pack:dry-run/);
});

test("release workflow uses trusted publishing and creates releases", async () => {
  const content = await readText(new URL("../.github/workflows/release.yml", import.meta.url));

  assert.match(content, /permissions:/);
  assert.match(content, /id-token: write/);
  assert.match(content, /node-version: 24/);
  assert.match(content, /npm run release:check/);
  assert.match(content, /npm pack/);
  assert.match(content, /npm publish --access public/);
  assert.doesNotMatch(content, /NPM_TOKEN/);
  assert.match(content, /actions\/upload-artifact@v4/);
  assert.match(content, /softprops\/action-gh-release@v2/);
});
