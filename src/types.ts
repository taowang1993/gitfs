export type BlobContent = string | Uint8Array;

export type FsErrorCode =
  | "ENOENT"
  | "ENOTDIR"
  | "EISDIR"
  | "EROFS"
  | "EINVAL"
  | "ELOOP"
  | "ENOSYS";

export interface FsError extends Error {
  code?: FsErrorCode;
  path?: string;
  syscall?: string;
  isCliUsageError?: boolean;
}

export interface FsErrorOptions {
  path?: string;
  syscall?: string;
  message?: string;
}

export interface FsStat {
  isFile: boolean;
  isDirectory: boolean;
  isSymbolicLink: boolean;
  mode: number;
  size: number;
  mtime: Date;
}

export interface DirentEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymbolicLink: boolean;
}

export interface ReadFileOptions {
  encoding?: BufferEncoding | null;
}

export interface GitResolvedRef {
  commitSha: string;
  committedAt?: string | Date | null;
}

export type GitTreeEntryKind = "file" | "directory" | "symlink" | "submodule";

interface BaseGitTreeEntry {
  kind: GitTreeEntryKind;
  path: string;
  oid?: string;
  mode?: number;
  size?: number | null;
  content?: BlobContent;
}

export interface GitFileTreeEntry extends BaseGitTreeEntry {
  kind: "file";
}

export interface GitDirectoryTreeEntry extends BaseGitTreeEntry {
  kind: "directory";
}

export interface GitSymlinkTreeEntry extends BaseGitTreeEntry {
  kind: "symlink";
}

export interface GitSubmoduleTreeEntry extends BaseGitTreeEntry {
  kind: "submodule";
}

export type GitTreeEntry =
  | GitFileTreeEntry
  | GitDirectoryTreeEntry
  | GitSymlinkTreeEntry
  | GitSubmoduleTreeEntry;

export interface GetBlobRequest {
  oid: string;
  commitSha?: string;
  path?: string;
  repoPath?: string;
  virtualPath?: string;
}

export interface GitProvider {
  id?: string;
  name?: string;
  resolveRef(ref: string): Promise<GitResolvedRef>;
  listTree(commitSha: string): Promise<GitTreeEntry[]>;
  getBlob(request: GetBlobRequest): Promise<BlobContent>;
}

export interface DirectoryNode {
  kind: "directory";
  path: string;
  name: string;
  mode: number;
  mtime: Date;
  children: Set<string>;
  repoPath?: undefined;
  oid?: undefined;
  size?: undefined;
  content?: undefined;
}

interface BaseManifestLeafNode {
  kind: "file" | "symlink";
  path: string;
  repoPath: string;
  name: string;
  oid?: string;
  size: number | null;
  mode: number;
  mtime: Date;
  content?: BlobContent;
}

export interface FileNode extends BaseManifestLeafNode {
  kind: "file";
}

export interface SymlinkNode extends BaseManifestLeafNode {
  kind: "symlink";
}

export type ManifestNode = DirectoryNode | FileNode | SymlinkNode;

export interface RepoManifestInit {
  nodes: Map<string, ManifestNode>;
  providerId: string;
  commitSha: string;
  root: string;
  warnings?: string[];
}

export interface SerializedTextContent {
  type: "text";
  value: string;
}

export interface SerializedBase64Content {
  type: "base64";
  value: string;
}

export type SerializedContent = SerializedTextContent | SerializedBase64Content;

export interface SerializedDirectoryNode {
  kind: "directory";
  path: string;
  name: string;
  mode: number;
  mtime: string;
  children: string[];
}

export interface SerializedLeafNode {
  kind: "file" | "symlink";
  path: string;
  repoPath: string;
  name: string;
  oid?: string;
  size: number | null;
  mode: number;
  mtime: string;
  content?: SerializedContent;
}

export type SerializedManifestNode = SerializedDirectoryNode | SerializedLeafNode;

export interface SerializedManifest {
  providerId: string;
  commitSha: string;
  root: string;
  warnings: string[];
  nodes: SerializedManifestNode[];
}

export interface CacheEntry<T> {
  createdAt: number;
  promise: Promise<T>;
}

export interface CacheOptions {
  manifestTtlMs?: number;
  blobTtlMs?: number;
  now?: () => number;
}

export interface CliOptions {
  provider: string | null;
  owner: string | null;
  repo: string | null;
  project: string | null;
  token: string | null;
  apiBaseUrl: string | null;
  ref: string;
  root: string;
  cacheDir: string | null;
  help?: boolean;
}

export interface ParsedArgs {
  options: CliOptions;
  positionals: string[];
}

export interface WritableStreamLike {
  write(chunk: string): void;
}
