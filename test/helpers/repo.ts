import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
