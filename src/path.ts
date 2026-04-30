import path from "node:path";
import { createFsError, ensureValidPath } from "./errors.ts";

const posix = path.posix;

export function normalizeVirtualPath(inputPath: string, syscall = "open"): string {
  ensureValidPath(inputPath, syscall);
  return posix.resolve("/", inputPath);
}

export function resolveVirtualPath(basePath: string, targetPath: string): string {
  ensureValidPath(basePath, "resolve");
  ensureValidPath(targetPath, "resolve");
  return posix.resolve(basePath, targetPath);
}

export function splitVirtualPath(inputPath: string): string[] {
  const normalized = normalizeVirtualPath(inputPath);
  if (normalized === "/") {
    return [];
  }
  return normalized.slice(1).split("/");
}

export function normalizeRepoPath(repoPath: string): string {
  ensureValidPath(repoPath, "manifest");
  const normalized = posix.normalize(repoPath.replace(/^\/+/, ""));
  if (normalized === "" || normalized === ".") {
    throw createFsError("EINVAL", {
      path: repoPath,
      syscall: "manifest",
      message: `EINVAL: repository path must point to an entry: '${repoPath}'`,
    });
  }
  if (normalized.startsWith("../") || normalized === "..") {
    throw createFsError("EINVAL", {
      path: repoPath,
      syscall: "manifest",
      message: `EINVAL: repository path escapes root: '${repoPath}'`,
    });
  }
  return normalized;
}

export function normalizeRepoRoot(root = ""): string {
  if (root === "" || root === "." || root === "/") {
    return "";
  }
  const normalized = posix.normalize(String(root).replace(/^\/+/, "").replace(/\/+$/, ""));
  if (normalized === "" || normalized === ".") {
    return "";
  }
  if (normalized.startsWith("../") || normalized === "..") {
    throw createFsError("EINVAL", {
      path: root,
      syscall: "manifest",
      message: `EINVAL: subtree root escapes repository: '${root}'`,
    });
  }
  return normalized;
}

export function isWithinRepoRoot(repoPath: string, root: string): boolean {
  if (!root) {
    return true;
  }
  return repoPath === root || repoPath.startsWith(`${root}/`);
}

export function stripRepoRoot(repoPath: string, root: string): string {
  if (!root) {
    return repoPath;
  }
  if (repoPath === root) {
    return "";
  }
  if (!repoPath.startsWith(`${root}/`)) {
    throw createFsError("EINVAL", {
      path: repoPath,
      syscall: "manifest",
      message: `EINVAL: path '${repoPath}' is not inside subtree '${root}'`,
    });
  }
  return repoPath.slice(root.length + 1);
}

export function dirname(inputPath: string): string {
  return posix.dirname(inputPath);
}

export function basename(inputPath: string): string {
  return posix.basename(inputPath);
}

export function joinAbsolute(...segments: string[]): string {
  return posix.resolve("/", ...segments);
}
