import { createFsError } from "./errors.ts";
import {
  basename,
  dirname,
  isWithinRepoRoot,
  joinAbsolute,
  normalizeRepoPath,
  normalizeRepoRoot,
  stripRepoRoot,
} from "./path.ts";
import type {
  BlobContent,
  DirectoryNode,
  GitTreeEntry,
  ManifestNode,
  RepoManifestInit,
  SerializedContent,
  SerializedManifest,
  SerializedManifestNode,
} from "./types.ts";

function makeDirectoryNode(path: string, mtime: Date): DirectoryNode {
  return {
    kind: "directory",
    path,
    name: path === "/" ? "" : basename(path),
    mode: 0o040755,
    mtime,
    children: new Set<string>(),
  };
}

function addChild(
  nodes: Map<string, ManifestNode>,
  dirPath: string,
  childName: string,
  mtime: Date,
): void {
  const existing = nodes.get(dirPath);
  const dirNode = existing && existing.kind === "directory"
    ? existing
    : makeDirectoryNode(dirPath, mtime);
  dirNode.children.add(childName);
  nodes.set(dirPath, dirNode);
}

function ensureDirectory(
  nodes: Map<string, ManifestNode>,
  dirPath: string,
  mtime: Date,
): DirectoryNode {
  if (nodes.has(dirPath)) {
    const existing = nodes.get(dirPath);
    if (!existing || existing.kind !== "directory") {
      throw createFsError("EINVAL", {
        path: dirPath,
        syscall: "manifest",
        message: `EINVAL: path conflict for '${dirPath}'`,
      });
    }
    return existing;
  }

  if (dirPath !== "/") {
    const parent = dirname(dirPath);
    ensureDirectory(nodes, parent, mtime);
    addChild(nodes, parent, basename(dirPath), mtime);
  }

  const node = makeDirectoryNode(dirPath, mtime);
  nodes.set(dirPath, node);
  return node;
}

export class RepoManifest {
  nodes: Map<string, ManifestNode>;
  providerId: string;
  commitSha: string;
  root: string;
  warnings: string[];

  constructor({ nodes, providerId, commitSha, root, warnings = [] }: RepoManifestInit) {
    this.nodes = nodes;
    this.providerId = providerId;
    this.commitSha = commitSha;
    this.root = root;
    this.warnings = warnings;
  }

  has(path: string): boolean {
    return this.nodes.has(path);
  }

  getNode(path: string): ManifestNode | null {
    return this.nodes.get(path) ?? null;
  }

  list(path: string): string[] {
    const node = this.getNode(path);
    if (!node || node.kind !== "directory") {
      return [];
    }
    return [...node.children].sort();
  }

  paths(): string[] {
    return [...this.nodes.keys()].sort();
  }
}

export function buildManifest({
  entries,
  providerId,
  commitSha,
  root = "",
  mtime = new Date(),
}: {
  entries: GitTreeEntry[];
  providerId: string;
  commitSha: string;
  root?: string;
  mtime?: Date;
}): RepoManifest {
  const subtreeRoot = normalizeRepoRoot(root);
  const warnings: string[] = [];
  const nodes = new Map<string, ManifestNode>();
  let rootEntryKind: GitTreeEntry["kind"] | null = null;
  let sawRootDescendant = false;
  ensureDirectory(nodes, "/", mtime);

  for (const rawEntry of entries) {
    const repoPath = normalizeRepoPath(rawEntry.path);

    if (subtreeRoot && repoPath === subtreeRoot) {
      rootEntryKind = rawEntry.kind;
    }
    if (subtreeRoot && repoPath.startsWith(`${subtreeRoot}/`)) {
      sawRootDescendant = true;
    }

    if (!isWithinRepoRoot(repoPath, subtreeRoot)) {
      continue;
    }

    if (rawEntry.kind === "submodule") {
      warnings.push(`Skipped submodule '${repoPath}'`);
      continue;
    }

    const relativePath = stripRepoRoot(repoPath, subtreeRoot);
    if (!relativePath) {
      continue;
    }

    const virtualPath = joinAbsolute("/", relativePath);
    const parentDir = dirname(virtualPath);
    ensureDirectory(nodes, parentDir, mtime);
    addChild(nodes, parentDir, basename(virtualPath), mtime);

    if (rawEntry.kind === "directory") {
      ensureDirectory(nodes, virtualPath, mtime);
      continue;
    }

    const node: ManifestNode = {
      kind: rawEntry.kind,
      path: virtualPath,
      repoPath,
      name: basename(virtualPath),
      oid: rawEntry.oid,
      size: rawEntry.size ?? null,
      mode: rawEntry.mode ?? (rawEntry.kind === "symlink" ? 0o120777 : 0o100644),
      mtime,
      content: rawEntry.content,
    };

    nodes.set(virtualPath, node);
  }

  if (subtreeRoot) {
    if (rootEntryKind && rootEntryKind !== "directory") {
      throw createFsError("ENOTDIR", {
        path: subtreeRoot,
        syscall: "manifest",
        message: `ENOTDIR: subtree root is not a directory: '${subtreeRoot}'`,
      });
    }
    if (!rootEntryKind && !sawRootDescendant) {
      throw createFsError("ENOENT", {
        path: subtreeRoot,
        syscall: "manifest",
        message: `ENOENT: subtree root does not exist: '${subtreeRoot}'`,
      });
    }
  }

  return new RepoManifest({
    nodes,
    providerId,
    commitSha,
    root: subtreeRoot,
    warnings,
  });
}

function serializeContent(content: BlobContent | undefined): SerializedContent | undefined {
  if (content === undefined) {
    return undefined;
  }
  if (typeof content === "string") {
    return { type: "text", value: content };
  }
  if (content instanceof Uint8Array) {
    return { type: "base64", value: Buffer.from(content).toString("base64") };
  }
  throw new TypeError("manifest node content must be a string or Uint8Array");
}

function deserializeContent(content: SerializedContent | undefined | null): BlobContent | undefined {
  if (content === undefined || content === null) {
    return undefined;
  }
  if (content.type === "text") {
    return content.value;
  }
  if (content.type === "base64") {
    return new Uint8Array(Buffer.from(content.value, "base64"));
  }
  throw new TypeError(`unsupported serialized manifest content type '${(content as { type: string }).type}'`);
}

function serializeNode(node: ManifestNode): SerializedManifestNode {
  if (node.kind === "directory") {
    return {
      kind: "directory",
      path: node.path,
      name: node.name,
      mode: node.mode,
      mtime: node.mtime.toISOString(),
      children: [...node.children].sort(),
    };
  }

  return {
    kind: node.kind,
    path: node.path,
    repoPath: node.repoPath,
    name: node.name,
    oid: node.oid,
    size: node.size ?? null,
    mode: node.mode,
    mtime: node.mtime.toISOString(),
    content: serializeContent(node.content),
  };
}

function deserializeNode(node: SerializedManifestNode): ManifestNode {
  if (node.kind === "directory") {
    return {
      kind: "directory",
      path: node.path,
      name: node.name,
      mode: node.mode,
      mtime: new Date(node.mtime),
      children: new Set(node.children ?? []),
    };
  }

  return {
    kind: node.kind,
    path: node.path,
    repoPath: node.repoPath,
    name: node.name,
    oid: node.oid,
    size: node.size ?? null,
    mode: node.mode,
    mtime: new Date(node.mtime),
    content: deserializeContent(node.content),
  };
}

export function serializeManifest(manifest: RepoManifest): SerializedManifest {
  return {
    providerId: manifest.providerId,
    commitSha: manifest.commitSha,
    root: manifest.root,
    warnings: [...manifest.warnings],
    nodes: manifest.paths().map((path) => serializeNode(manifest.getNode(path)!)),
  };
}

export function deserializeManifest(data: SerializedManifest): RepoManifest {
  const nodes = new Map<string, ManifestNode>();
  for (const node of data.nodes ?? []) {
    const hydrated = deserializeNode(node);
    nodes.set(hydrated.path, hydrated);
  }
  if (!nodes.has("/")) {
    ensureDirectory(nodes, "/", new Date());
  }
  return new RepoManifest({
    nodes,
    providerId: data.providerId,
    commitSha: data.commitSha,
    root: data.root ?? "",
    warnings: data.warnings ?? [],
  });
}
