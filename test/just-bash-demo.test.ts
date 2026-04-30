import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  createJustBashDemo,
  runJustBashDemo,
} from "../examples/just-bash-demo/app.ts";

class DemoProvider {
  id: string;

  constructor() {
    this.id = "demo:repo";
  }

  async resolveRef(ref: string) {
    return {
      commitSha: ref === "main" ? "commit-1" : ref,
      committedAt: "2025-01-01T00:00:00.000Z",
    };
  }

  async listTree(): Promise<any[]> {
    return [{ kind: "file", path: "docs/index.md", oid: "blob-index", size: 6 }];
  }

  async getBlob() {
    return "Hello\n";
  }
}

class FakeInMemoryFs {}

class FakeMountableFs {
  base: unknown;
  mounts: Array<{ mountPoint: string; filesystem: unknown }>;

  constructor({ base }: { base: unknown }) {
    this.base = base;
    this.mounts = [];
  }

  mount(mountPoint: string, filesystem: unknown) {
    this.mounts.push({ mountPoint, filesystem });
  }
}

class FakeReadWriteFs {
  root: string;

  constructor({ root }: { root: string }) {
    this.root = root;
  }
}

class FakeBash {
  config: { fs: unknown; cwd: string };
  commands: string[];

  constructor(config: { fs: unknown; cwd: string }) {
    this.config = config;
    this.commands = [];
  }

  async exec(command: string) {
    this.commands.push(command);
    return { stdout: `ran ${command}\n`, stderr: "", exitCode: 0 };
  }
}

const fakeJustBash = {
  Bash: FakeBash,
  InMemoryFs: FakeInMemoryFs,
  MountableFs: FakeMountableFs,
  ReadWriteFs: FakeReadWriteFs,
};

test("createJustBashDemo mounts repo and workspace filesystems", async () => {
  const session = await createJustBashDemo({
    provider: new DemoProvider(),
    justBash: fakeJustBash,
    ref: "main",
    root: "docs",
    workspaceRoot: "/tmp/demo-workspace",
  });

  assert.equal((session.bash as FakeBash).config.cwd, "/workspace");
  assert.equal((session.workspaceFs as FakeReadWriteFs).root, "/tmp/demo-workspace");
  assert.deepEqual(
    (session.fs as FakeMountableFs).mounts.map((entry) => entry.mountPoint),
    ["/repo", "/workspace"],
  );
  assert.equal(await session.repoFs.readFile("/index.md"), "Hello\n");
});

test("runJustBashDemo executes the requested commands through Bash", async () => {
  const session = await runJustBashDemo({
    provider: new DemoProvider(),
    justBash: fakeJustBash,
    ref: "main",
    root: "docs",
    commands: ["find /repo -name '*.md'", "cp /repo/index.md /workspace/index.md"],
  });

  assert.deepEqual(
    session.results.map((entry) => entry.command),
    ["find /repo -name '*.md'", "cp /repo/index.md /workspace/index.md"],
  );
  assert.deepEqual(
    session.results.map((entry) => entry.result.stdout),
    ["ran find /repo -name '*.md'\n", "ran cp /repo/index.md /workspace/index.md\n"],
  );
});

test("run-with-just-bash demo file uses real just-bash imports", async () => {
  const content = await fs.readFile(new URL("../examples/just-bash-demo/run-with-just-bash.mts", import.meta.url), "utf8");
  const packageJson = JSON.parse(
    await fs.readFile(new URL("../examples/just-bash-demo/package.json", import.meta.url), "utf8"),
  );

  assert.match(content, /from "just-bash"/);
  assert.match(content, /from "just-bash\/fs\/read-write-fs"/);
  assert.match(content, /runJustBashDemo/);
  assert.match(content, /PersistentGitFsCache/);
  assert.match(packageJson.dependencies["just-bash"], /\^2\.14\.3/);
});
