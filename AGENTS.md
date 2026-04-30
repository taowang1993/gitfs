# AGENTS.md

## Overview

> **Enable AI to browse Git repos like local folders.**

GitFs turns a git-hosted repository into a filesystem-shaped view that tools like `just-bash` can search, list, and read like a local project tree.

### Without GitFs vs with GitFs

| Capability | Without GitFs | With GitFs |
| --- | --- | --- |
| Repo access | User has to clone, download, or script access manually | Repo is exposed as filesystem paths |
| File discovery | Agent must guess paths or use provider-specific APIs | Agent can traverse directories and search naturally |
| `find` / `rg` / `ls` | Often unavailable or awkward | Works like a local checkout |
| Multi-provider support | Usually custom code per host | One git-backed abstraction, multiple provider adapters |
| Caching | Often repeated clones or repeated full fetches | Manifest + blob cache keyed by commit SHA |
| Runtime portability | Usually tied to one server/runtime | Can work in Node.js, functions, or edge runtimes with the right backend |
| AI workflow | "Where is the file?" becomes a manual step | Agent can search, then read the exact file it finds |

## Tech Stack

| Tech | Use Case |
| --- | --- |
| Node.js 22+ | Runtime for providers, cache layer, CLI, and tests |
| TypeScript (ES modules) | Core implementation language |
| Node built-in test runner (`node --experimental-strip-types --test`) | Automated tests |
| Node `fs/promises` | Persistent cache storage and local file utilities |
| GitHub REST API | GitHub commit/tree/blob provider |
| GitLab REST API | GitLab commit/tree/blob provider |
| Gitea REST API | Gitea commit/tree/blob provider |
| just-bash | Optional integration target for mounted repo browsing |

## Architecture

```text
                         +-----------------------+
                         |  Git host provider    |
                         |-----------------------|
                         | GitHub / GitLab /     |
                         | Gitea                 |
                         +-----------+-----------+
                                     |
                         resolveRef / listTree / getBlob
                                     |
                                     v
+-------------------+      +-----------------------+      +----------------------+
|   Cache layer     |<---->|  GitRepoFilesystem    |<---->|   Consumer runtime   |
|-------------------|      |-----------------------|      |----------------------|
| GitFsCache        |      | Read-only FS adapter  |      | direct app usage     |
| PersistentGitFs   |      | stat/readdir/readFile |      | CLI                  |
| cache keyed by    |      | symlink resolution    |      | just-bash mounts     |
| commit SHA        |      | subtree exposure      |      | agent tools          |
+-------------------+      +-----------+-----------+      +----------------------+
                                        |
                                        v
                              +-----------------------+
                              |   Manifest builder     |
                              |-----------------------|
                              | path normalization    |
                              | directory tree nodes  |
                              | subtree stripping     |
                              | submodule warnings    |
                              +-----------------------+
```

### Explainers

- **Provider layer**: Convert host-specific APIs into a common contract: `resolveRef`, `listTree`, and `getBlob`.
- **Manifest layer**: Build an in-memory path map for one commit SHA and optional subtree root.
- **Filesystem layer**: Expose a read-only just-bash-shaped filesystem with `readFile`, `stat`, `readdir`, `readlink`, `realpath`, and read-only mutation failures.
- **Cache layer**: Reuse manifests and blobs by commit SHA. Persistent cache can also prune expired files using TTL rules.
- **Consumer layer**: Use GitFs directly in app code, through the included CLI, or mounted into `just-bash` as `/repo` with a separate writable workspace.

## Project Structure

```text
.
├── AGENTS.md
├── README.md
├── package.json
├── plan.md
├── src/
│   ├── cache.ts
│   ├── cli/
│   │   ├── app.ts
│   │   └── gitfs.ts
│   ├── errors.ts
│   ├── git-repo-filesystem.ts
│   ├── index.ts
│   ├── manifest.ts
│   ├── path.ts
│   ├── persistent-cache.ts
│   ├── types.ts
│   └── providers/
│       ├── gitea.ts
│       ├── github.ts
│       └── gitlab.ts
├── examples/
│   └── just-bash-demo/
│       ├── app.ts
│       ├── package.json
│       └── run-with-just-bash.mts
├── skills/
│   └── gitfs-just-bash-integration/
│       ├── SKILL.md
│       └── references/
│           └── integration-snippets.md
└── test/
    ├── cache-ttl.test.ts
    ├── cli.test.ts
    ├── gitea-provider.test.ts
    ├── git-repo-filesystem.test.ts
    ├── gitfs-features-from-doc.test.ts
    ├── github-provider.test.ts
    ├── gitlab-provider.test.ts
    ├── just-bash-demo.test.ts
    ├── manifest.test.ts
    └── persistent-cache.test.ts
```

## Development Guidelines

- Keep GitFs core provider-agnostic.
- Keep the filesystem read-only; mutation methods must fail clearly.
- Cache by **commit SHA**, not branch name.
- Preserve the just-bash-shaped API surface.
- Mount GitFs separately from writable workspace paths when integrating with `just-bash`.
- Keep `just-bash` optional for the core package; install it in demos or consuming apps that need the mounted bash workflow.
- Prefer subtree exposure when the agent only needs part of a repo.
- Treat submodules as skipped entries with warnings unless explicit support is added.
- Add tests for every new provider, cache behavior, and CLI/integration behavior.
- Validate doc claims with tests when possible.
- Run `npm run typecheck && npm test && npm run build` before finishing when you change the public API or build setup.
- Keep TypeScript imports extension-explicit (`.ts` / `.mts`) because source is executed directly in dev and rewritten to `.js` during the dist build.
- Keep published entry points pointed at `dist/` artifacts and keep declarations in sync.
- When editing the included agent skill, keep `SKILL.md` concise and put reusable snippets into `skills/.../references/`.
