import { GitFsCache } from "../cache.ts";
import { GitRepoFilesystem } from "../git-repo-filesystem.ts";
import { PersistentGitFsCache } from "../persistent-cache.ts";
import { GiteaProvider } from "../providers/gitea.ts";
import { GitHubProvider } from "../providers/github.ts";
import { GitLabProvider } from "../providers/gitlab.ts";
import type { CliOptions, FsError, ParsedArgs, WritableStreamLike } from "../types.ts";
import type { GitProvider } from "../types.ts";

export interface ProviderFactories {
  [key: string]: (options: CliOptions) => unknown;
}

function usage(): string {
  return `Usage:
  gitfs --provider <github|gitlab|gitea> [provider options] [--ref <ref>] [--root <path>] [--cache-dir <dir>] <command> [args]

Commands:
  info                 Print snapshot info as JSON
  ls [path]            List a directory (default: /)
  cat <path>           Print file contents
  stat <path>          Print stat info as JSON
  paths [needle]       List all virtual paths, optionally filtered by substring
  find [needle]        Alias for paths
  readlink <path>      Print the target of a symlink

Provider options:
  GitHub: --owner <owner> --repo <repo>
  GitLab: --project <namespace/project>
  Gitea:  --owner <owner> --repo <repo>

Common options:
  --token <token>
  --api-base-url <url>
  --ref <ref>          default: HEAD
  --root <path>        expose only this repo subtree
  --cache-dir <dir>    enable persistent cache
  --help               show this message
`;
}

function fail(message: string): FsError {
  const error = new Error(message) as FsError;
  error.isCliUsageError = true;
  return error;
}

function parseArgs(argv: string[]): ParsedArgs {
  const options: CliOptions = {
    provider: null,
    owner: null,
    repo: null,
    project: null,
    token: null,
    apiBaseUrl: null,
    ref: "HEAD",
    root: "",
    cacheDir: null,
  };
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }

    const name = arg.slice(2);
    if (name === "help") {
      options.help = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw fail(`Missing value for --${name}`);
    }
    index += 1;

    switch (name) {
      case "provider":
        options.provider = value;
        break;
      case "owner":
        options.owner = value;
        break;
      case "repo":
        options.repo = value;
        break;
      case "project":
        options.project = value;
        break;
      case "token":
        options.token = value;
        break;
      case "api-base-url":
        options.apiBaseUrl = value;
        break;
      case "ref":
        options.ref = value;
        break;
      case "root":
        options.root = value;
        break;
      case "cache-dir":
        options.cacheDir = value;
        break;
      default:
        throw fail(`Unknown option --${name}`);
    }
  }

  return { options, positionals };
}

function defaultProviderFactories(): ProviderFactories {
  return {
    github: (options) =>
      new GitHubProvider({
        owner: options.owner ?? "",
        repo: options.repo ?? "",
        token: options.token ?? undefined,
        apiBaseUrl: options.apiBaseUrl ?? undefined,
      }),
    gitlab: (options) =>
      new GitLabProvider({
        project: options.project ?? undefined,
        token: options.token ?? undefined,
        apiBaseUrl: options.apiBaseUrl ?? undefined,
      }),
    gitea: (options) =>
      new GiteaProvider({
        owner: options.owner ?? "",
        repo: options.repo ?? "",
        token: options.token ?? undefined,
        apiBaseUrl: options.apiBaseUrl ?? undefined,
      }),
  };
}

function createCache(options: CliOptions): GitFsCache | PersistentGitFsCache {
  if (options.cacheDir) {
    return new PersistentGitFsCache({ dir: options.cacheDir });
  }
  return new GitFsCache();
}

async function executeCommand(
  snapshot: GitRepoFilesystem,
  command: string,
  args: string[],
  stdout: WritableStreamLike,
): Promise<number> {
  switch (command) {
    case "info":
      stdout.write(`${JSON.stringify(snapshot.info(), null, 2)}\n`);
      return 0;
    case "ls": {
      const target = args[0] ?? "/";
      const entries = await snapshot.readdir(target);
      stdout.write(entries.join("\n"));
      if (entries.length > 0) {
        stdout.write("\n");
      }
      return 0;
    }
    case "cat": {
      if (!args[0]) {
        throw fail("cat requires a path");
      }
      stdout.write(await snapshot.readFile(args[0]));
      return 0;
    }
    case "stat": {
      if (!args[0]) {
        throw fail("stat requires a path");
      }
      stdout.write(`${JSON.stringify(await snapshot.stat(args[0]), null, 2)}\n`);
      return 0;
    }
    case "paths":
    case "find": {
      const needle = args[0] ?? "";
      const lines = snapshot.getAllPaths().filter((entry) => entry.includes(needle));
      stdout.write(lines.join("\n"));
      if (lines.length > 0) {
        stdout.write("\n");
      }
      return 0;
    }
    case "readlink": {
      if (!args[0]) {
        throw fail("readlink requires a path");
      }
      stdout.write(`${await snapshot.readlink(args[0])}\n`);
      return 0;
    }
    default:
      throw fail(`Unknown command '${command}'`);
  }
}

export async function runCli({
  argv,
  stdout = process.stdout,
  stderr = process.stderr,
  providerFactories = defaultProviderFactories(),
}: {
  argv?: string[];
  stdout?: WritableStreamLike;
  stderr?: WritableStreamLike;
  providerFactories?: ProviderFactories;
} = {}): Promise<number> {
  try {
    const { options, positionals } = parseArgs(argv ?? process.argv.slice(2));
    if (options.help) {
      stdout.write(usage());
      return 0;
    }
    if (!options.provider) {
      throw fail("--provider is required");
    }

    const providerFactory = providerFactories[options.provider];
    if (!providerFactory) {
      throw fail(`Unsupported provider '${options.provider}'`);
    }

    const [command, ...commandArgs] = positionals;
    if (!command) {
      throw fail("A command is required");
    }

    const snapshot = await GitRepoFilesystem.create({
      provider: providerFactory(options) as GitProvider,
      ref: options.ref,
      root: options.root,
      cache: createCache(options),
    });
    return await executeCommand(snapshot, command, commandArgs, stdout);
  } catch (error) {
    const message = (error as FsError)?.message ?? String(error);
    stderr.write(`${message}\n`);
    if ((error as FsError)?.isCliUsageError) {
      stderr.write(usage());
      return 2;
    }
    return 1;
  }
}

export { parseArgs, usage };
