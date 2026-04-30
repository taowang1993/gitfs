export { GitFsCache } from "./cache.ts";
export {
  createGitRepoFilesystem,
  GitRepoFilesystem,
  type GitRepoFilesystemOptions,
} from "./git-repo-filesystem.ts";
export {
  buildManifest,
  deserializeManifest,
  RepoManifest,
  serializeManifest,
} from "./manifest.ts";
export { PersistentGitFsCache } from "./persistent-cache.ts";
export { GiteaProvider } from "./providers/gitea.ts";
export { GitHubProvider } from "./providers/github.ts";
export { GitLabProvider } from "./providers/gitlab.ts";
export type {
  BlobContent,
  DirentEntry,
  FsError,
  FsStat,
  GetBlobRequest,
  GitProvider,
  GitResolvedRef,
  GitTreeEntry,
  ManifestNode,
  ReadFileOptions,
} from "./types.ts";
