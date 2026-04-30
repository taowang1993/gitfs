# GitFs implementation plan

Based on `/Users/max/projects/knowledge/gitfs.md` and the just-bash docs, this repo will implement a **read-only, git-backed filesystem adapter** that makes a remote repository feel like a normal folder tree.

## Goals

1. Build a **provider-agnostic core** for browsing a git-hosted repo as a filesystem.
2. Implement a first provider adapter for **GitHub**.
3. Preload a **path manifest** before use, with optional **subtree exposure**.
4. Fetch file contents **lazily**.
5. Cache the manifest and blobs by **commit SHA**, not branch name.
6. Expose a **just-bash-compatible read-only filesystem object** so it can be mounted and searched with `ls`, `find`, `rg`, and `cat`.
7. Keep write access separate; this adapter should return read-only filesystem errors for mutations.

## Scope for v1

### In scope
- Generic provider contract:
  - resolve a ref to a commit SHA
  - list tree entries for a commit
  - fetch blob contents by object id
- Manifest builder:
  - normalized POSIX paths
  - directory tree construction
  - subtree mounting / path prefix stripping
  - symlink support when the provider exposes git symlink blobs
- Cache layer:
  - in-memory manifest cache keyed by `provider + commit SHA + subtree`
  - in-memory blob cache keyed by `provider + commit SHA + blob SHA`
- Read-only filesystem adapter:
  - `readFile`, `readFileBuffer`
  - `exists`, `stat`, `lstat`, `readdir`, `readdirWithFileTypes`
  - `resolvePath`, `realpath`, `readlink`, `getAllPaths`
  - mutation methods that fail with `EROFS`
- GitHub provider using GitHub’s commit/tree/blob APIs
- Tests for manifest building, caching, subtree mounting, symlink traversal, and GitHub API wiring
- README with just-bash integration example

### Out of scope for v1
- GitLab/Gitea/GitBucket adapters
- Persistent cache backends
- Auth flows beyond token/header support
- Write-through git commits/pushes
- Submodule expansion

## Implementation steps

1. Initialize package metadata and source layout.
2. Implement shared utilities:
   - error helpers
   - POSIX path normalization helpers
   - in-memory commit/blob cache
3. Implement manifest builder.
4. Implement `GitRepoFilesystem` as a read-only just-bash-compatible filesystem.
5. Implement `GitHubProvider`.
6. Add tests with a fake provider and mocked fetch.
7. Write README with usage and architecture notes.
8. Run the test suite and verify the repo state.

## Deliverables

- `src/manifest.js`
- `src/git-repo-filesystem.js`
- `src/providers/github.js`
- `src/cache.js`, `src/path.js`, `src/errors.js`
- `src/index.js`
- `test/*.test.js`
- `README.md`

## Success criteria

- A consumer can create a remote snapshot for a ref and browse it like a filesystem.
- The filesystem is safe by default: read-only, normalized paths, bounded symlink resolution.
- just-bash can consume the adapter object by duck typing against its filesystem interface.
- Caching is keyed by commit SHA so repeated reads of the same snapshot avoid repeated tree/blob fetches.
