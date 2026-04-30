declare module "just-bash" {
  export class Bash {
    constructor(config: { fs: unknown; cwd: string });
    exec(command: string): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  }

  export class InMemoryFs {
    constructor();
  }

  export class MountableFs {
    constructor(config: { base: unknown });
    mount(mountPoint: string, filesystem: unknown): void;
  }
}

declare module "just-bash/fs/read-write-fs" {
  export class ReadWriteFs {
    constructor(config: { root: string });
  }
}
