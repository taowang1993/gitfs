import type { BlobContent, GetBlobRequest, GitProvider, GitResolvedRef, GitTreeEntry } from "../types.ts";

interface GitHubCommitInfo {
  commitSha: string;
  treeSha: string | null;
  committedAt: string | null;
}

interface GitHubProviderOptions {
  owner: string;
  repo: string;
  token?: string;
  apiBaseUrl?: string;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
}

function parseMode(mode?: string): number | undefined {
  if (!mode) {
    return undefined;
  }
  return Number.parseInt(mode, 8);
}

async function readJson(response: Response): Promise<any> {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`GitHub API returned invalid JSON: ${(error as Error).message}`);
  }
}

export class GitHubProvider implements GitProvider {
  owner: string;
  repo: string;
  token?: string;
  apiBaseUrl: string;
  fetch: typeof globalThis.fetch;
  headers: Record<string, string>;
  id: string;
  commitInfo: Map<string, GitHubCommitInfo>;

  constructor({
    owner,
    repo,
    token,
    apiBaseUrl = "https://api.github.com",
    headers = {},
    fetch = globalThis.fetch,
  }: GitHubProviderOptions) {
    if (!owner || !repo) {
      throw new TypeError("GitHubProvider requires owner and repo");
    }
    if (typeof fetch !== "function") {
      throw new TypeError("GitHubProvider requires a fetch implementation");
    }

    this.owner = owner;
    this.repo = repo;
    this.token = token;
    this.apiBaseUrl = apiBaseUrl.replace(/\/+$/, "");
    this.fetch = fetch;
    this.headers = headers;
    this.id = `github:${owner}/${repo}`;
    this.commitInfo = new Map();
  }

  _headers(): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "gitfs",
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      ...this.headers,
    };
  }

  async _requestJson(pathname: string): Promise<any> {
    const response = await this.fetch(`${this.apiBaseUrl}${pathname}`, {
      headers: this._headers(),
    });

    if (!response.ok) {
      const body = await readJson(response).catch(() => null);
      const detail = body?.message ? `: ${body.message}` : "";
      throw new Error(`GitHub API request failed (${response.status})${detail}`);
    }

    return readJson(response);
  }

  async _getCommitInfo(refOrSha: string): Promise<GitHubCommitInfo> {
    const encodedRef = encodeURIComponent(refOrSha);
    const data = await this._requestJson(`/repos/${this.owner}/${this.repo}/commits/${encodedRef}`);
    const info = {
      commitSha: data.sha,
      treeSha: data.commit?.tree?.sha ?? null,
      committedAt: data.commit?.committer?.date ?? data.commit?.author?.date ?? null,
    } satisfies GitHubCommitInfo;
    this.commitInfo.set(info.commitSha, info);
    return info;
  }

  async resolveRef(ref = "HEAD"): Promise<GitResolvedRef> {
    const info = await this._getCommitInfo(ref);
    return {
      commitSha: info.commitSha,
      committedAt: info.committedAt,
    };
  }

  async listTree(commitSha: string): Promise<GitTreeEntry[]> {
    const info = this.commitInfo.get(commitSha) ?? (await this._getCommitInfo(commitSha));
    if (!info.treeSha) {
      throw new Error(`GitHub commit ${commitSha} did not include a tree SHA`);
    }

    const data = await this._requestJson(
      `/repos/${this.owner}/${this.repo}/git/trees/${encodeURIComponent(info.treeSha)}?recursive=1`,
    );

    if (data.truncated) {
      throw new Error(`GitHub tree response for ${this.owner}/${this.repo}@${commitSha} was truncated`);
    }

    return (data.tree ?? []).map((entry: any) => {
      const mode = entry.mode as string | undefined;
      if (entry.type === "tree") {
        return {
          kind: "directory",
          path: entry.path,
          oid: entry.sha,
          mode: parseMode(mode),
        } satisfies GitTreeEntry;
      }
      if (entry.type === "commit" || mode === "160000") {
        return {
          kind: "submodule",
          path: entry.path,
          oid: entry.sha,
          mode: parseMode(mode),
        } satisfies GitTreeEntry;
      }
      return {
        kind: mode === "120000" ? "symlink" : "file",
        path: entry.path,
        oid: entry.sha,
        mode: parseMode(mode),
        size: entry.size ?? null,
      } satisfies GitTreeEntry;
    });
  }

  async getBlob({ oid }: GetBlobRequest): Promise<BlobContent> {
    const data = await this._requestJson(
      `/repos/${this.owner}/${this.repo}/git/blobs/${encodeURIComponent(oid)}`,
    );

    if (data.encoding !== "base64") {
      throw new Error(`Unsupported GitHub blob encoding '${data.encoding}'`);
    }

    return new Uint8Array(Buffer.from(String(data.content).replace(/\n/g, ""), "base64"));
  }
}
