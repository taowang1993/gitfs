import type { FsError, FsErrorCode, FsErrorOptions } from "./types.ts";

const DEFAULT_MESSAGES: Record<FsErrorCode, string> = {
  ENOENT: "No such file or directory",
  ENOTDIR: "Not a directory",
  EISDIR: "Is a directory",
  EROFS: "Read-only filesystem",
  EINVAL: "Invalid argument",
  ELOOP: "Too many symbolic links encountered",
  ENOSYS: "Operation not supported",
};

export function createFsError(code: FsErrorCode, options: FsErrorOptions = {}): FsError {
  const { path, syscall, message } = options;
  const err = new Error(message ?? DEFAULT_MESSAGES[code] ?? code) as FsError;
  err.name = "FilesystemError";
  err.code = code;
  if (path !== undefined) {
    err.path = path;
  }
  if (syscall !== undefined) {
    err.syscall = syscall;
  }
  return err;
}

export function createReadOnlyError(path: string, syscall = "write"): FsError {
  return createFsError("EROFS", {
    path,
    syscall,
    message: `EROFS: read-only filesystem, ${syscall} '${path}'`,
  });
}

export function ensureValidPath(path: string, syscall = "open"): void {
  if (typeof path !== "string" || path.length === 0) {
    throw createFsError("EINVAL", {
      path: String(path),
      syscall,
      message: `EINVAL: invalid path '${path}'`,
    });
  }
  if (path.includes("\u0000")) {
    throw createFsError("EINVAL", {
      path,
      syscall,
      message: `EINVAL: path contains null byte '${path}'`,
    });
  }
}

export function isMissingPathError(error: unknown): error is FsError {
  return Boolean(error && typeof error === "object" && (error as FsError).code === "ENOENT");
}
