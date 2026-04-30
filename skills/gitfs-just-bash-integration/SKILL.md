---
name: gitfs-just-bash-integration
description: Integrate GitFs and just-bash into AI agents so remote Git repos can be mounted as a read-only searchable repo filesystem plus a separate writable workspace. Use when asked to add GitFs to an agent, wire just-bash mounts, choose GitHub/GitLab/Gitea providers, configure persistent cache or TTL, scaffold examples/tests, or document how agents should browse remote repos like local folders.
---

# GitFs + just-bash integration

Use GitFs as the read-only repo view and use just-bash as the execution/search layer.

Follow this workflow:

1. Identify the consuming app/package.
2. Install `just-bash` in the consuming app only if that app will run the mounted bash workflow.
3. Create the Git provider and cache.
4. Create `GitRepoFilesystem` with a ref and optional subtree root.
5. Mount GitFs at a read-only path such as `/repo`.
6. Mount a separate writable workspace such as `/workspace`.
7. Start `Bash` with `cwd: "/workspace"`.
8. Validate `ls`, `find`, `rg`, `cat`, and copy-to-workspace flows.
9. Document env vars, mount points, and cache behavior.

## Non-negotiable rules

- Install `just-bash` in the consuming app, demo, or integration package; do not add it as a hard dependency of GitFs core unless the user explicitly wants that coupling.
- Keep GitFs read-only.
- Keep writable output in a separate workspace mount.
- Cache by commit SHA, not branch name.
- Prefer `PersistentGitFsCache` for long-lived apps or repeated agent sessions.
- Use subtree roots when the agent only needs part of a repo.
- For local checkouts already on disk, suggest `OverlayFs` instead of GitFs unless the user specifically wants remote-only browsing.

## Provider selection

Choose the provider from the git host:

- GitHub → `GitHubProvider`
- GitLab → `GitLabProvider`
- Gitea → `GiteaProvider`

If the host is not yet supported, preserve the provider-agnostic `resolveRef` / `listTree` / `getBlob` contract.

## Cache selection

Choose cache type from runtime needs:

- quick prototype or tests → `GitFsCache`
- repeated runs, agent servers, demos, local dev cache → `PersistentGitFsCache`
- freshness requirements → set `manifestTtlMs` / `blobTtlMs` and call `pruneExpired()` when appropriate

## Recommended mount layout

Use this default layout unless the user asks for something else:

- `/repo` → GitFs snapshot
- `/workspace` → writable working area

This gives the agent a clean rule:

- search and read in `/repo`
- write notes, patches, and generated files in `/workspace`

## Implementation checklist

- Add `just-bash` to the consuming app if needed.
- Create provider with env-based auth.
- Create GitFs snapshot with cache.
- Mount `/repo` and `/workspace`.
- Start `Bash` in `/workspace`.
- Add one example command flow.
- Add tests that prove repo browsing works.
- Update docs so developers know whether `just-bash` is optional or required in that app.

## Validation checklist

Verify these behaviors:

- `await bash.exec("ls /repo")`
- `await bash.exec("find /repo -name '*.md' | head")`
- `await bash.exec("rg 'TODO|FIXME' /repo || true")`
- `await bash.exec("cp /repo/some-file /workspace/ || true")`
- writes fail on GitFs paths and succeed in workspace paths
- repeated reads reuse cache for the same commit SHA

## Documentation checklist

Document all of the following in the target project:

- whether `just-bash` is optional or required
- where to install `just-bash`
- which env vars are required for provider auth
- mount points (`/repo`, `/workspace` or custom)
- whether the cache is in-memory or persistent
- whether a subtree root is exposed

## Read this reference when implementing

Read `references/integration-snippets.md` for copy-paste patterns for:

- GitHub / GitLab / Gitea setup
- just-bash mount wiring
- persistent cache setup
- doc wording for "do users need to install just-bash?"
