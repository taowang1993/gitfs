# Integration snippets

## 1. App-level install

Install `just-bash` in the app that will run the integration:

```bash
npm install just-bash
```

Do not add `just-bash` to GitFs core unless the user explicitly wants a coupled package.

## 2. GitHub + just-bash

```js
import { Bash, InMemoryFs, MountableFs } from "just-bash";
import { ReadWriteFs } from "just-bash/fs/read-write-fs";
import {
  GitHubProvider,
  GitRepoFilesystem,
  PersistentGitFsCache,
} from "gitfs";

const provider = new GitHubProvider({
  owner: process.env.GITFS_GITHUB_OWNER,
  repo: process.env.GITFS_GITHUB_REPO,
  token: process.env.GITHUB_TOKEN,
});

const repoFs = await GitRepoFilesystem.create({
  provider,
  ref: process.env.GITFS_REF || "main",
  root: process.env.GITFS_ROOT || "",
  cache: new PersistentGitFsCache({ dir: ".gitfs-cache" }),
});

const fs = new MountableFs({ base: new InMemoryFs() });
fs.mount("/repo", repoFs);
fs.mount("/workspace", new ReadWriteFs({ root: "/tmp/agent-workspace" }));

const bash = new Bash({ fs, cwd: "/workspace" });
```

## 3. GitLab provider

```js
import { GitLabProvider } from "gitfs";

const provider = new GitLabProvider({
  project: process.env.GITFS_GITLAB_PROJECT,
  token: process.env.GITLAB_TOKEN,
});
```

## 4. Gitea provider

```js
import { GiteaProvider } from "gitfs";

const provider = new GiteaProvider({
  owner: process.env.GITFS_GITEA_OWNER,
  repo: process.env.GITFS_GITEA_REPO,
  token: process.env.GITEA_TOKEN,
  apiBaseUrl: process.env.GITEA_API_BASE_URL,
});
```

## 5. Validation commands

```js
await bash.exec("ls /repo");
await bash.exec("find /repo -name '*.md' | head -20");
await bash.exec("rg 'TODO|FIXME' /repo || true");
await bash.exec("cp /repo/README.md /workspace/README.md || true");
```

## 6. Recommended wording for docs

Use wording close to this:

- "GitFs core does not require just-bash."
- "Install just-bash in the app that wants the mounted bash workflow."
- "Mount GitFs read-only at `/repo` and use a separate writable workspace such as `/workspace`."
- "Users do not need to install just-bash unless they want the just-bash integration path."
