import type { BlobContent, GetBlobRequest, GitProvider, GitResolvedRef, GitTreeEntry } from "../types.ts";

interface GiteaCommitInfo {
  commitSha: string;
  treeSha: string | null;
  committedAt: string | null;
}

interface GiteaProviderOptions {
  owner: string;
  repo: string;
  token?: string;
  tokenType?: "token" | "bearer";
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
    throw new Error(`Gitea API returned invalid JSON: ${(error as Error).message}`);
  }
}

export class GiteaProvider implements GitProvider {
  owner: string;
  repo: string;
  token?: string;
  tokenType: "token" | "bearer";
  apiBaseUrl: string;
  fetch: typeof globalThis.fetch;
  headers: Record<string, string>;
  id: string;
  commitInfo: Map<string, GiteaCommitInfo>;

  constructor({
    owner,
    repo,
    token,
    tokenType = "token",
    apiBaseUrl = "https://gitea.com/api/v1",
    headers = {},
    fetch = globalThis.fetch,
  }: GiteaProviderOptions) {
    if (!owner || !repo) {
      throw new TypeError("GiteaProvider requires owner and repo");
    }
    if (typeof fetch !== "function") {
      throw new TypeError("GiteaProvider requires a fetch implementation");
    }

    this.owner = owner;
    this.repo = repo;
    this.token = token;
    this.tokenType = tokenType;
    this.apiBaseUrl = apiBaseUrl.replace(/\/+$/, "");
    this.fetch = fetch;
    this.headers = headers;
    this.id = `gitea:${owner}/${repo}`;
    this.commitInfo = new Map();
  }

  _headers(): Record<string, string> {
    return {
      Accept: "application/json",
      "User-Agent": "gitfs",
      ...(this.token
        ? {
            Authorization:
              this.tokenType === "bearer" ? `Bearer ${this.token}` : `token ${this.token}`,
          }
        : {}),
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
      throw new Error(`Gitea API request failed (${response.status})${detail}`);
    }

    return readJson(response);
  }

  async _getCommitInfo(refOrSha: string): Promise<GiteaCommitInfo> {
    const data = await this._requestJson(
      `/repos/${this.owner}/${this.repo}/commits/${encodeURIComponent(refOrSha)}`,
    );
    const info = {
      commitSha: data.sha ?? data.id,
      treeSha: data.commit?.tree?.sha ?? data.commit?.tree?.id ?? null,
      committedAt:
        data.commit?.committer?.date ??
        data.committer?.date ??
        data.created ??
        data.commit?.author?.date ??
        null,
    } satisfies GiteaCommitInfo;
    if (!info.commitSha) {
      throw new Error("Gitea commit response did not include a commit SHA");
    }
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
    const treeSha = info.treeSha ?? commitSha;
    const data = await this._requestJson(
      `/repos/${this.owner}/${this.repo}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
    );

    if (data.truncated) {
      throw new Error(`Gitea tree response for ${this.owner}/${this.repo}@${commitSha} was truncated`);
    }

    return (data.tree ?? []).map((entry: any) => {
      if (entry.type === "tree") {
        return {
          kind: "directory",
          path: entry.path,
          oid: entry.sha,
          mode: parseMode(entry.mode),
        } satisfies GitTreeEntry;
      }
      if (entry.type === "commit" || entry.mode === "160000") {
        return {
          kind: "submodule",
          path: entry.path,
          oid: entry.sha,
          mode: parseMode(entry.mode),
        } satisfies GitTreeEntry;
      }
      return {
        kind: entry.mode === "120000" ? "symlink" : "file",
        path: entry.path,
        oid: entry.sha,
        mode: parseMode(entry.mode),
        size: entry.size ?? null,
      } satisfies GitTreeEntry;
    });
  }

  async getBlob({ oid }: GetBlobRequest): Promise<BlobContent> {
    const data = await this._requestJson(
      `/repos/${this.owner}/${this.repo}/git/blobs/${encodeURIComponent(oid)}`,
    );

    if (data.encoding !== "base64") {
      throw new Error(`Unsupported Gitea blob encoding '${data.encoding}'`);
    }

    return new Uint8Array(Buffer.from(String(data.content).replace(/\n/g, ""), "base64"));
  }
}
