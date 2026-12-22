import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { run, type RunOptions, type RunResult } from '../util/run.js';
import { hasControl } from '../util/text.js';

export interface Repo {
  dir: string;
  git(args: readonly string[], options?: RunOptions): Promise<RunResult>;
}

const GIT_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_NOSYSTEM: '1',
};

const SAFE_CONFIG = ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false'];

function gitCommand(dir: string, args: readonly string[]): string[] {
  return ['-c', 'core.hooksPath=/dev/null', ...SAFE_CONFIG, '-C', dir, ...args];
}

export function openRepo(dir: string): Repo {
  return {
    dir,
    async git(args, options) {
      return run('git', gitCommand(dir, args), {
        ...options,
        env: { ...options?.env, ...GIT_ENV },
      });
    },
  };
}

export async function openMirror(url: string, dir: string): Promise<Repo> {
  const repo = openRepo(dir);
  if (!existsSync(join(dir, 'HEAD'))) {
    await mkdir(dir, { recursive: true });
    await run('git', ['-c', 'core.hooksPath=/dev/null', ...SAFE_CONFIG, 'init', '--bare', '--quiet', dir], {
      env: GIT_ENV,
    });
    await repo.git(['remote', 'add', 'origin', url]);
  }
  return repo;
}

export async function fetchRefs(repo: Repo, refspecs: readonly string[]): Promise<void> {
  const chunkSize = 100;
  for (let i = 0; i < refspecs.length; i += chunkSize) {
    const chunk = refspecs.slice(i, i + chunkSize);
    await repo.git(['fetch', '--no-tags', '--force', 'origin', ...chunk]);
  }
}

export async function resolveSha(repo: Repo, ref: string): Promise<string> {
  const { stdout } = await repo.git(['rev-parse', '--verify', `${ref}^{commit}`]);
  const sha = stdout.trim();
  if (sha === '') {
    throw new Error(`cannot resolve ${ref}`);
  }
  return sha;
}

export function assertSafeRef(value: string): void {
  if (value === '') {
    throw new Error('a ref must not be empty');
  }
  if (value.startsWith('-')) {
    throw new Error('a ref must not start with a dash');
  }
  if (/\s/.test(value) || hasControl(value)) {
    throw new Error('a ref must not contain whitespace or control characters');
  }
  if (value.includes('..')) {
    throw new Error('a ref must not contain ..');
  }
  for (const ch of ['~', '^', ':', '?', '*', '[', '\\']) {
    if (value.includes(ch)) {
      throw new Error(`a ref must not contain ${ch}`);
    }
  }
}
