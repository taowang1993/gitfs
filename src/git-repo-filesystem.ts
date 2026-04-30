import path from "node:path";
import { GitFsCache } from "./cache.ts";
import { createFsError, createReadOnlyError } from "./errors.ts";
import { buildManifest, RepoManifest } from "./manifest.ts";
import {
  dirname,
  normalizeRepoRoot,
  normalizeVirtualPath,
  resolveVirtualPath,
  splitVirtualPath,
} from "./path.ts";
import type {
  BlobContent,
  DirentEntry,
  FileNode,
  FsError,
  FsStat,
  GitProvider,
  ManifestNode,
  ReadFileOptions,
  SymlinkNode,
} from "./types.ts";

const posix = path.posix;
const MAX_SYMLINK_REDIRECTS = 40;

type TextEncoding = NonNullable<ReadFileOptions["encoding"]>;

export interface GitRepoFilesystemOptions {
  provider: GitProvider;
  ref?: string;
  root?: string;
  cache?: GitFsCache;
}

interface ResolvedNode {
  path: string;
  node: ManifestNode;
}

function providerIdOf(provider: GitProvider): string {
  return provider.id ?? provider.name ?? provider.constructor?.name ?? "git-provider";
}

function validateProvider(provider: unknown): asserts provider is GitProvider {
  if (!provider || typeof provider !== "object") {
    throw new TypeError("provider must be an object");
  }

  const record = provider as Record<string, unknown>;
  for (const method of ["resolveRef", "listTree", "getBlob"] as const) {
    if (typeof record[method] !== "function") {
      throw new TypeError(`provider must implement ${method}()`);
    }
  }
}

function toUint8Array(content: BlobContent): Uint8Array {
  if (content instanceof Uint8Array) {
    return content;
  }
  if (typeof content === "string") {
    return new Uint8Array(Buffer.from(content, "utf8"));
  }
  throw new TypeError("blob content must be a string or Uint8Array");
}

function sizeOfNode(node: ManifestNode, contentLength = 0): number {
  if (node.kind === "directory") {
    return 0;
  }
  if (typeof node.size === "number") {
    return node.size;
  }
  return contentLength;
}

function statFromNode(node: ManifestNode, size: number): FsStat {
  return {
    isFile: node.kind === "file",
    isDirectory: node.kind === "directory",
    isSymbolicLink: node.kind === "symlink",
    mode: node.mode,
    size,
    mtime: node.mtime,
  };
}

function encodingName(encoding: TextEncoding): BufferEncoding {
  switch (encoding) {
    case "utf-8":
      return "utf8";
    case "binary":
      return "latin1";
    default:
      return encoding;
  }
}

function isFsError(value: unknown): value is FsError {
  return Boolean(value && typeof value === "object" && "code" in value);
}

export class GitRepoFilesystem {
  provider: GitProvider;
  providerId: string;
  ref: string;
  root: string;
  cache: GitFsCache;
  commitSha: string | null;
  committedAt: Date | null;
  manifest: RepoManifest | null;
  _readyPromise: Promise<void> | null;

  static async create(options: GitRepoFilesystemOptions): Promise<GitRepoFilesystem> {
    const fs = new GitRepoFilesystem(options);
    await fs.ready();
    return fs;
  }

  constructor({ provider, ref = "HEAD", root = "", cache = new GitFsCache() }: GitRepoFilesystemOptions) {
    validateProvider(provider);
    this.provider = provider;
    this.providerId = providerIdOf(provider);
    this.ref = ref;
    this.root = normalizeRepoRoot(root);
    this.cache = cache;
    this.commitSha = null;
    this.committedAt = null;
    this.manifest = null;
    this._readyPromise = null;
  }

  async ready(): Promise<GitRepoFilesystem> {
    if (!this._readyPromise) {
      this._readyPromise = this._loadSnapshot();
    }
    await this._readyPromise;
    return this;
  }

  info(): {
    providerId: string;
    ref: string;
    root: string;
    commitSha: string | null;
    committedAt: Date | null;
    warnings: string[];
  } {
    return {
      providerId: this.providerId,
      ref: this.ref,
      root: this.root,
      commitSha: this.commitSha,
      committedAt: this.committedAt,
      warnings: this.manifest?.warnings ?? [],
    };
  }

  async _loadSnapshot(): Promise<void> {
    const resolved = await this.provider.resolveRef(this.ref);
    if (!resolved || typeof resolved.commitSha !== "string" || resolved.commitSha.length === 0) {
      throw new TypeError("provider.resolveRef() must return { commitSha }");
    }

    this.commitSha = resolved.commitSha;
    this.committedAt = resolved.committedAt ? new Date(resolved.committedAt) : new Date();
    this.manifest = await this.cache.getOrLoadManifest(
      this.providerId,
      this.commitSha,
      this.root,
      async () => {
        const entries = await this.provider.listTree(this.commitSha!);
        return buildManifest({
          entries,
          providerId: this.providerId,
          commitSha: this.commitSha!,
          root: this.root,
          mtime: this.committedAt ?? new Date(),
        });
      },
    );
  }

  _requireManifest(): RepoManifest {
    if (!this.manifest) {
      throw new Error("GitRepoFilesystem is not ready");
    }
    return this.manifest;
  }

  async _getBlobBuffer(node: FileNode | SymlinkNode): Promise<Uint8Array> {
    if (node.content !== undefined) {
      return toUint8Array(node.content);
    }
    if (!node.oid) {
      throw createFsError("ENOENT", {
        path: node.path,
        syscall: "readFile",
        message: `ENOENT: missing blob id for '${node.path}'`,
      });
    }

    const content = await this.cache.getOrLoadBlob(
      this.providerId,
      this.commitSha!,
      node.oid,
      () =>
        this.provider.getBlob({
          commitSha: this.commitSha!,
          oid: node.oid!,
          path: node.repoPath ?? node.path,
          repoPath: node.repoPath ?? node.path,
          virtualPath: node.path,
        }),
    );
    return toUint8Array(content);
  }

  async _getSymlinkTarget(node: SymlinkNode): Promise<string> {
    const buffer = await this._getBlobBuffer(node);
    return Buffer.from(buffer).toString("utf8");
  }

  async _resolveNode(
    inputPath: string,
    { followFinalSymlink = true }: { followFinalSymlink?: boolean } = {},
  ): Promise<ResolvedNode> {
    await this.ready();
    const manifest = this._requireManifest();
    let currentPath = normalizeVirtualPath(inputPath);

    for (let redirects = 0; redirects < MAX_SYMLINK_REDIRECTS; redirects += 1) {
      if (currentPath === "/") {
        return { path: "/", node: manifest.getNode("/")! };
      }

      const parts = splitVirtualPath(currentPath);
      let cursor = "/";
      let redirected = false;

      for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index]!;
        const nextPath = cursor === "/" ? `/${part}` : `${cursor}/${part}`;
        const node = manifest.getNode(nextPath);
        if (!node) {
          throw createFsError("ENOENT", {
            path: nextPath,
            syscall: "open",
            message: `ENOENT: no such file or directory, open '${nextPath}'`,
          });
        }

        const isFinal = index === parts.length - 1;
        if (node.kind === "symlink" && (!isFinal || followFinalSymlink)) {
          const target = await this._getSymlinkTarget(node);
          const remaining = parts.slice(index + 1).join("/");
          const base = dirname(nextPath);
          currentPath = remaining ? posix.resolve(base, target, remaining) : posix.resolve(base, target);
          redirected = true;
          break;
        }

        if (!isFinal && node.kind !== "directory") {
          throw createFsError("ENOTDIR", {
            path: nextPath,
            syscall: "open",
            message: `ENOTDIR: not a directory, open '${nextPath}'`,
          });
        }

        cursor = nextPath;
      }

      if (!redirected) {
        const node = manifest.getNode(currentPath);
        if (!node) {
          throw createFsError("ENOENT", {
            path: currentPath,
            syscall: "open",
            message: `ENOENT: no such file or directory, open '${currentPath}'`,
          });
        }
        return { path: currentPath, node };
      }
    }

    throw createFsError("ELOOP", {
      path: inputPath,
      syscall: "open",
      message: `ELOOP: too many symbolic links encountered, open '${inputPath}'`,
    });
  }

  async readFileBuffer(filePath: string): Promise<Uint8Array> {
    const { node } = await this._resolveNode(filePath, { followFinalSymlink: true });
    if (node.kind === "directory") {
      throw createFsError("EISDIR", {
        path: normalizeVirtualPath(filePath),
        syscall: "readFile",
        message: `EISDIR: illegal operation on a directory, read '${filePath}'`,
      });
    }
    if (node.kind !== "file") {
      throw createFsError("EINVAL", {
        path: normalizeVirtualPath(filePath),
        syscall: "readFile",
        message: `EINVAL: cannot read '${filePath}'`,
      });
    }
    return this._getBlobBuffer(node);
  }

  async readFile(filePath: string, options: ReadFileOptions | BufferEncoding = {}): Promise<string> {
    const encoding = typeof options === "string" ? options : options.encoding ?? "utf8";
    if (encoding === null) {
      throw createFsError("EINVAL", {
        path: normalizeVirtualPath(filePath),
        syscall: "readFile",
        message: `EINVAL: readFile() requires a text encoding for '${filePath}'`,
      });
    }
    const buffer = await this.readFileBuffer(filePath);
    return Buffer.from(buffer).toString(encodingName(encoding));
  }

  async writeFile(filePath: string, _content?: BlobContent, _options?: unknown): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(filePath), "writeFile");
  }

  async appendFile(filePath: string, _content?: BlobContent, _options?: unknown): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(filePath), "appendFile");
  }

  async exists(filePath: string): Promise<boolean> {
    await this.ready();
    try {
      await this._resolveNode(filePath, { followFinalSymlink: true });
      return true;
    } catch (error) {
      if (isFsError(error) && ["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code ?? "")) {
        return false;
      }
      throw error;
    }
  }

  async stat(filePath: string): Promise<FsStat> {
    const { node } = await this._resolveNode(filePath, { followFinalSymlink: true });
    if (node.kind === "directory") {
      return statFromNode(node, 0);
    }
    const content = await this._getBlobBuffer(node);
    return statFromNode(node, sizeOfNode(node, content.byteLength));
  }

  async lstat(filePath: string): Promise<FsStat> {
    const { node } = await this._resolveNode(filePath, { followFinalSymlink: false });
    if (node.kind === "directory") {
      return statFromNode(node, 0);
    }
    const content = await this._getBlobBuffer(node);
    return statFromNode(node, sizeOfNode(node, content.byteLength));
  }

  async mkdir(dirPath: string, _options?: unknown): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(dirPath), "mkdir");
  }

  async readdir(dirPath: string): Promise<string[]> {
    const { path: resolvedPath, node } = await this._resolveNode(dirPath, { followFinalSymlink: true });
    if (node.kind !== "directory") {
      throw createFsError("ENOTDIR", {
        path: resolvedPath,
        syscall: "readdir",
        message: `ENOTDIR: not a directory, scandir '${resolvedPath}'`,
      });
    }
    return this._requireManifest().list(resolvedPath);
  }

  async readdirWithFileTypes(dirPath: string): Promise<DirentEntry[]> {
    const names = await this.readdir(dirPath);
    const resolvedDir = await this.realpath(dirPath);
    return names.map((name) => {
      const childPath = resolvedDir === "/" ? `/${name}` : `${resolvedDir}/${name}`;
      const child = this._requireManifest().getNode(childPath);
      return {
        name,
        isFile: child?.kind === "file",
        isDirectory: child?.kind === "directory",
        isSymbolicLink: child?.kind === "symlink",
      };
    });
  }

  async rm(targetPath: string, _options?: unknown): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(targetPath), "rm");
  }

  async cp(_src: string, dest: string, _options?: unknown): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(dest), "cp");
  }

  async mv(_src: string, dest: string): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(dest), "mv");
  }

  resolvePath(base: string, target: string): string {
    return resolveVirtualPath(base, target);
  }

  getAllPaths(): string[] {
    return this.manifest?.paths() ?? ["/"];
  }

  async chmod(targetPath: string, _mode?: number): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(targetPath), "chmod");
  }

  async symlink(_target: string, linkPath: string): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(linkPath), "symlink");
  }

  async link(_existingPath: string, newPath: string): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(newPath), "link");
  }

  async readlink(filePath: string): Promise<string> {
    const { node } = await this._resolveNode(filePath, { followFinalSymlink: false });
    if (node.kind !== "symlink") {
      throw createFsError("EINVAL", {
        path: normalizeVirtualPath(filePath),
        syscall: "readlink",
        message: `EINVAL: invalid argument, readlink '${filePath}'`,
      });
    }
    return this._getSymlinkTarget(node);
  }

  async realpath(filePath: string): Promise<string> {
    const { path: resolvedPath } = await this._resolveNode(filePath, { followFinalSymlink: true });
    return resolvedPath;
  }

  async utimes(targetPath: string, _atime?: Date, _mtime?: Date): Promise<never> {
    throw createReadOnlyError(normalizeVirtualPath(targetPath), "utimes");
  }
}

export async function createGitRepoFilesystem(options: GitRepoFilesystemOptions): Promise<GitRepoFilesystem> {
  return GitRepoFilesystem.create(options);
}
