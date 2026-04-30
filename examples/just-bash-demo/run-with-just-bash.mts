import { Bash, InMemoryFs, MountableFs } from "just-bash";
import { ReadWriteFs } from "just-bash/fs/read-write-fs";
import {
  GitHubProvider,
  PersistentGitFsCache,
} from "../../src/index.ts";
import { runJustBashDemo } from "./app.ts";

const owner = process.env.GITFS_GITHUB_OWNER;
const repo = process.env.GITFS_GITHUB_REPO;
const token = process.env.GITHUB_TOKEN;

if (!owner || !repo) {
  throw new Error(
    "Set GITFS_GITHUB_OWNER and GITFS_GITHUB_REPO before running this demo.",
  );
}

const provider = new GitHubProvider({ owner, repo, token });
const cache = process.env.GITFS_CACHE_DIR
  ? new PersistentGitFsCache({ dir: process.env.GITFS_CACHE_DIR })
  : undefined;

const output = await runJustBashDemo({
  provider,
  ref: process.env.GITFS_REF || "main",
  root: process.env.GITFS_ROOT || "",
  workspaceRoot: process.env.GITFS_WORKSPACE_ROOT || "/tmp/gitfs-demo-workspace",
  justBash: { Bash, InMemoryFs, MountableFs, ReadWriteFs },
  cache,
  commands: [
    "find /repo -name '*.md' | sort | head -20",
    "ls /repo",
    "cp /repo/README.md /workspace/README.md || true",
  ],
});

console.log(
  JSON.stringify(
    {
      snapshot: output.repoFs.info(),
      results: output.results,
    },
    null,
    2,
  ),
);
