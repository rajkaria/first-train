import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
import { openRepo, resolveSha, type Repo } from '../../src/git/repo.js';

export interface TestRepo {
  dir: string;
  repo: Repo;
  write(path: string, content: string): Promise<void>;
  commitAll(message: string): Promise<string>;
  branch(name: string): Promise<void>;
  checkout(name: string): Promise<void>;
  sha(ref: string): Promise<string>;
  cleanup(): Promise<void>;
}

export async function makeRepo(): Promise<TestRepo> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-test-'));
  const repo = openRepo(dir);
  await repo.git(['init', '--quiet', '-b', 'main']);
  await repo.git(['config', 'user.email', 'test@example.com']);
  await repo.git(['config', 'user.name', 'Test User']);

  async function write(path: string, content: string): Promise<void> {
    const abs = join(dir, path);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }

  async function commitAll(message: string): Promise<string> {
    await repo.git(['add', '-A']);
    await repo.git(['commit', '--quiet', '-m', message]);
    return resolveSha(repo, 'HEAD');
  }

  return {
    dir,
    repo,
    write,
    commitAll,
    branch: async (name) => {
      await repo.git(['branch', name]);
    },
    checkout: async (name) => {
      await repo.git(['checkout', '--quiet', name]);
    },
    sha: (ref) => resolveSha(repo, ref),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

export function tempSetup(): {
  repo(): Promise<TestRepo>;
  tempDir(prefix?: string): Promise<string>;
  track(cleanup: () => Promise<void>): void;
} {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });
  return {
    async repo() {
      const t = await makeRepo();
      cleanups.push(t.cleanup);
      return t;
    },
    async tempDir(prefix = 'first-train-test-') {
      const dir = await mkdtemp(join(tmpdir(), prefix));
      cleanups.push(() => rm(dir, { recursive: true, force: true }));
      return dir;
    },
    track(cleanup) {
      cleanups.push(cleanup);
    },
  };
}

export async function commitOnBranch(
  t: TestRepo,
  baseSha: string,
  name: string,
  files: Record<string, string> | null,
  remove: readonly string[] | null,
  message: string,
): Promise<string> {
  await t.checkout('main');
  await t.repo.git(['checkout', '--quiet', '-b', name, baseSha]);
  if (files !== null) {
    for (const [path, content] of Object.entries(files)) {
      await t.write(path, content);
    }
  }
  if (remove !== null) {
    for (const path of remove) {
      await t.repo.git(['rm', '--quiet', path]);
    }
  }
  return t.commitAll(message);
}
