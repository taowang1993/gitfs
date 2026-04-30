import { GitFsCache } from "../../src/cache.ts";
import {
  GitRepoFilesystem,
  type GitRepoFilesystemOptions,
} from "../../src/git-repo-filesystem.ts";
import { PersistentGitFsCache } from "../../src/persistent-cache.ts";
import type { GitProvider } from "../../src/types.ts";

interface BashLike {
  exec(command: string): Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

interface JustBashAdapters {
  Bash: new (config: { fs: unknown; cwd: string }) => BashLike;
  InMemoryFs: new () => unknown;
  MountableFs: new (config: { base: unknown }) => { mount(mountPoint: string, filesystem: unknown): void };
  ReadWriteFs: new (config: { root: string }) => unknown;
}

interface DemoSession {
  bash: BashLike;
  repoFs: GitRepoFilesystem;
  fs: { mount(mountPoint: string, filesystem: unknown): void };
  workspaceFs: unknown;
  repoMountPoint: string;
  workspaceMountPoint: string;
}

interface CreateJustBashDemoOptions {
  provider: GitProvider;
  justBash: JustBashAdapters;
  ref?: string;
  root?: string;
  repoMountPoint?: string;
  workspaceMountPoint?: string;
  workspaceRoot?: string;
  cache?: GitFsCache | PersistentGitFsCache;
  cacheDir?: string;
}

interface RunJustBashDemoOptions extends CreateJustBashDemoOptions {
  commands?: string[];
}

function assertJustBashApi(justBash: unknown): asserts justBash is JustBashAdapters {
  if (!justBash || typeof justBash !== "object") {
    throw new TypeError("justBash adapters are required");
  }
  for (const name of ["Bash", "InMemoryFs", "MountableFs", "ReadWriteFs"] as const) {
    if (typeof (justBash as Record<string, unknown>)[name] !== "function") {
      throw new TypeError(`justBash.${name} is required`);
    }
  }
}

function createCache({ cache, cacheDir }: Pick<CreateJustBashDemoOptions, "cache" | "cacheDir">) {
  if (cache) {
    return cache;
  }
  if (cacheDir) {
    return new PersistentGitFsCache({ dir: cacheDir });
  }
  return new GitFsCache();
}

export async function createJustBashDemo({
  provider,
  justBash,
  ref = "HEAD",
  root = "",
  repoMountPoint = "/repo",
  workspaceMountPoint = "/workspace",
  workspaceRoot = "/tmp/gitfs-demo-workspace",
  cache,
  cacheDir,
}: CreateJustBashDemoOptions): Promise<DemoSession> {
  assertJustBashApi(justBash);
  const { Bash, InMemoryFs, MountableFs, ReadWriteFs } = justBash;

  const repoFs = await GitRepoFilesystem.create({
    provider,
    ref,
    root,
    cache: createCache({ cache, cacheDir }),
  } satisfies GitRepoFilesystemOptions);

  const mountableFs = new MountableFs({ base: new InMemoryFs() });
  const workspaceFs = new ReadWriteFs({ root: workspaceRoot });
  mountableFs.mount(repoMountPoint, repoFs);
  mountableFs.mount(workspaceMountPoint, workspaceFs);

  const bash = new Bash({
    fs: mountableFs,
    cwd: workspaceMountPoint,
  });

  return {
    bash,
    repoFs,
    fs: mountableFs,
    workspaceFs,
    repoMountPoint,
    workspaceMountPoint,
  };
}

export async function runJustBashDemo(options: RunJustBashDemoOptions): Promise<
  DemoSession & { results: Array<{ command: string; result: Awaited<ReturnType<BashLike["exec"]>> }> }
> {
  const session = await createJustBashDemo(options);
  const commands = options.commands ?? [
    `find ${session.repoMountPoint} -type f | sort`,
    `ls ${session.repoMountPoint}`,
  ];

  const results: Array<{ command: string; result: Awaited<ReturnType<BashLike["exec"]>> }> = [];
  for (const command of commands) {
    results.push({
      command,
      result: await session.bash.exec(command),
    });
  }

  return {
    ...session,
    results,
  };
}
