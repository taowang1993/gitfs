import type { BlobContent, GetBlobRequest, GitProvider, GitResolvedRef, GitTreeEntry } from "../types.ts";

interface GitLabProviderOptions {
  project?: string;
  projectId?: string;
  token?: string;
  tokenType?: "bearer" | "private-token" | "job-token";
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

async function parseJsonSafely(response: Response): Promise<any> {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`GitLab API returned invalid JSON: ${(error as Error).message}`);
  }
}

export class GitLabProvider implements GitProvider {
  project: string;
  token?: string;
  tokenType: "bearer" | "private-token" | "job-token";
  apiBaseUrl: string;
  headers: Record<string, string>;
  fetch: typeof globalThis.fetch;
  id: string;

  constructor({
    project,
    projectId,
    token,
    tokenType = "bearer",
    apiBaseUrl = "https://gitlab.com/api/v4",
    headers = {},
    fetch = globalThis.fetch,
  }: GitLabProviderOptions) {
    const resolvedProject = project ?? projectId;
    if (!resolvedProject) {
      throw new TypeError("GitLabProvider requires project or projectId");
    }
    if (typeof fetch !== "function") {
      throw new TypeError("GitLabProvider requires a fetch implementation");
    }

    this.project = String(resolvedProject);
    this.token = token;
    this.tokenType = tokenType;
    this.apiBaseUrl = apiBaseUrl.replace(/\/+$/, "");
    this.headers = headers;
    this.fetch = fetch;
    this.id = `gitlab:${this.project}`;
  }

  _projectPath(): string {
    return encodeURIComponent(this.project);
  }

  _headers(): Record<string, string> {
    const authHeaders: Record<string, string> = {};
    if (this.token) {
      if (this.tokenType === "private-token") {
        authHeaders["PRIVATE-TOKEN"] = this.token;
      } else if (this.tokenType === "job-token") {
        authHeaders["JOB-TOKEN"] = this.token;
      } else {
        authHeaders.Authorization = `Bearer ${this.token}`;
      }
    }

    return {
      Accept: "application/json",
      "User-Agent": "gitfs",
      ...authHeaders,
      ...this.headers,
    };
  }

  async _request(
    pathname: string,
    { query, responseType = "json" }: {
      query?: Record<string, string | number | boolean | null | undefined>;
      responseType?: "json" | "buffer";
    } = {},
  ): Promise<{ data: any; headers: Headers }> {
    const url = new URL(`${this.apiBaseUrl}${pathname}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const response = await this.fetch(url, { headers: this._headers() });
    if (!response.ok) {
      const body = await parseJsonSafely(response).catch(() => null);
      const detail = body?.message
        ? `: ${typeof body.message === "string" ? body.message : JSON.stringify(body.message)}`
        : "";
      throw new Error(`GitLab API request failed (${response.status})${detail}`);
    }

    if (responseType === "buffer") {
      return {
        data: new Uint8Array(await response.arrayBuffer()),
        headers: response.headers,
      };
    }

    return {
      data: await parseJsonSafely(response),
      headers: response.headers,
    };
  }

  async resolveRef(ref = "HEAD"): Promise<GitResolvedRef> {
    const { data } = await this._request(
      `/projects/${this._projectPath()}/repository/commits/${encodeURIComponent(ref)}`,
    );
    return {
      commitSha: data.id,
      committedAt: data.committed_date ?? data.created_at ?? null,
    };
  }

  async listTree(commitSha: string): Promise<GitTreeEntry[]> {
    const entries: GitTreeEntry[] = [];
    let nextPage = "1";

    while (nextPage) {
      const { data, headers } = await this._request(`/projects/${this._projectPath()}/repository/tree`, {
        query: {
          ref: commitSha,
          recursive: true,
          per_page: 100,
          page: nextPage,
        },
      });

      for (const entry of data ?? []) {
        if (entry.type === "tree") {
          entries.push({
            kind: "directory",
            path: entry.path,
            oid: entry.id,
            mode: parseMode(entry.mode),
          });
          continue;
        }
        if (entry.type === "commit" || entry.mode === "160000") {
          entries.push({
            kind: "submodule",
            path: entry.path,
            oid: entry.id,
            mode: parseMode(entry.mode),
          });
          continue;
        }
        entries.push({
          kind: entry.mode === "120000" ? "symlink" : "file",
          path: entry.path,
          oid: entry.id,
          mode: parseMode(entry.mode),
          size: entry.size ?? null,
        });
      }

      nextPage = headers.get("x-next-page") || "";
    }

    return entries;
  }

  async getBlob({ oid }: GetBlobRequest): Promise<BlobContent> {
    const { data } = await this._request(
      `/projects/${this._projectPath()}/repository/blobs/${encodeURIComponent(oid)}/raw`,
      { responseType: "buffer" },
    );
    return data;
  }
}
