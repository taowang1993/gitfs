import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

async function readJson(path: URL) {
  return JSON.parse(await fs.readFile(path, "utf8"));
}

test("package.json exports compiled dist artifacts", async () => {
  const pkg = await readJson(new URL("../package.json", import.meta.url));

  assert.equal(pkg.name, "@taowang1993/gitfs");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.publishConfig.access, "public");
  assert.equal(pkg.main, "./dist/index.js");
  assert.equal(pkg.types, "./dist/index.d.ts");
  assert.equal(pkg.bin.gitfs, "dist/cli/gitfs.js");
  assert.match(pkg.scripts.build, /tsc -p tsconfig\.build\.json/);
  assert.match(pkg.scripts.typecheck, /tsc -p tsconfig\.json --noEmit/);
  assert.match(pkg.scripts["typecheck:tests"], /tsc -p tsconfig\.tests\.json --noEmit/);
  assert.match(pkg.scripts.prepack, /npm run build/);
  assert.match(pkg.scripts["pack:dry-run"], /npm pack --dry-run/);
  assert.match(pkg.scripts["release:check"], /npm run check/);
  assert.match(pkg.scripts["version:patch"], /npm version patch/);
  assert.match(pkg.scripts["version:minor"], /npm version minor/);
  assert.match(pkg.scripts["version:major"], /npm version major/);
  assert.match(pkg.scripts.check, /npm run typecheck:tests/);
  assert.deepEqual(pkg.exports["."], {
    types: "./dist/index.d.ts",
    default: "./dist/index.js",
  });
});

test("TypeScript config is stricter and build config emits JS plus declarations", async () => {
  const tsconfig = await readJson(new URL("../tsconfig.json", import.meta.url));
  const testConfig = await readJson(new URL("../tsconfig.tests.json", import.meta.url));
  const buildConfig = await readJson(new URL("../tsconfig.build.json", import.meta.url));

  assert.equal(tsconfig.compilerOptions.strict, true);
  assert.equal(tsconfig.compilerOptions.noUncheckedIndexedAccess, true);
  assert.equal(tsconfig.compilerOptions.noImplicitReturns, true);
  assert.equal(tsconfig.compilerOptions.useUnknownInCatchVariables, true);
  assert.equal(tsconfig.compilerOptions.rewriteRelativeImportExtensions, true);

  assert.equal(testConfig.extends, "./tsconfig.json");
  assert.equal(testConfig.compilerOptions.strict, false);

  assert.equal(buildConfig.extends, "./tsconfig.json");
  assert.equal(buildConfig.compilerOptions.outDir, "./dist");
  assert.equal(buildConfig.compilerOptions.declaration, true);
  assert.equal(buildConfig.compilerOptions.declarationMap, true);
  assert.equal(buildConfig.compilerOptions.noEmit, false);
});
