import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GitHub } from '../src/github/client.js';
import { createFakeGitHub, type FakeGitHub } from '../src/github/fake.js';
import { openRepo, type Repo } from '../src/git/repo.js';
import { openLedger, type Ledger } from '../src/ledger/ledger.js';
import {
  closePublished,
  publishBranch,
  publishPull,
  type PublishDeps,
} from '../src/train/publish.js';
import { makeRepo, type TestRepo } from './helpers/repo.js';

const cleanups: Array<() => Promise<void>> = [];
const ledgers: Array<() => void> = [];
const TOKEN = 'tok_super_secret_value_12345';
const TOKEN_BASIC = Buffer.from(`x-access-token:${TOKEN}`, 'utf8').toString('base64');

afterEach(async () => {
  for (const close of ledgers.splice(0)) close();
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-publish-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function sourceRepo(): Promise<TestRepo> {
  const t = await makeRepo();
  cleanups.push(t.cleanup);
  return t;
}

async function bareRepo(): Promise<{ dir: string; repo: Repo }> {
  const dir = await tempDir();
  const repo = openRepo(dir);
  await repo.git(['init', '--bare', '--quiet']);
  return { dir, repo };
}

async function newLedger(name: string): Promise<{ file: string; ledger: Ledger }> {
  const dir = await tempDir();
  const file = join(dir, `${name}.jsonl`);
  const ledger = openLedger(file, name);
  ledgers.push(() => ledger.close());
  return { file, ledger };
}

function withBranches(github: GitHub, bare: Repo): GitHub {
  return {
    ...github,
    branchSha: async (_repo: string, branch: string) => {
      const result = await bare.git(['rev-parse', '--verify', `refs/heads/${branch}`], {
        okCodes: [0, 128],
      });
      return result.code === 0 ? result.stdout.trim() : null;
    },
  };
}

function countingGit(repo: Repo): { git: Repo; pushes: string[][] } {
  const pushes: string[][] = [];
  return {
    pushes,
    git: {
      dir: repo.dir,
      git(args, options) {
        if (args[0] === 'push') pushes.push([...args]);
        return repo.git(args, options);
      },
    },
  };
}

interface Setup {
  src: TestRepo;
  bare: { dir: string; repo: Repo };
  sha: string;
  fake: FakeGitHub;
  github: GitHub;
  deps: PublishDeps;
  pushes: string[][];
  ledgerFile: string;
}

async function setup(): Promise<Setup> {
  const src = await sourceRepo();
  await src.write('a.txt', 'a\n');
  await src.write('.github/workflows/ci.yml', 'on: push\n');
  const sha = await src.commitAll('base');
  const bare = await bareRepo();
  const fake = createFakeGitHub({ writable: ['o/r'] });
  const github = withBranches(fake.github, bare.repo);
  const counting = countingGit(src.repo);
  const { file, ledger } = await newLedger('run-one');
  const deps: PublishDeps = {
    ledger,
    github,
    git: counting.git,
    repo: 'o/r',
    token: TOKEN,
    pushUrl: bare.dir,
  };
  return {
    src,
    bare,
    sha,
    fake,
    github,
    deps,
    pushes: counting.pushes,
    ledgerFile: file,
  };
}

const BRANCH = 'first-train/abcdef123456';

describe('publishBranch', () => {
  it('pushes a branch guarded by its content hash', async () => {
    const { bare, deps, pushes, ledgerFile, sha } = await setup();

    const result = await publishBranch(deps, { branch: BRANCH, sha, baseSha: sha });

    expect(result).toEqual({ branch: BRANCH, sha });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.[0]).toBe('push');
    expect(pushes[0]?.[2]).toBe(`${sha}:refs/heads/${BRANCH}`);
    const { stdout } = await bare.repo.git(['rev-parse', `refs/heads/${BRANCH}`]);
    expect(stdout.trim()).toBe(sha);

    const ledgerText = readFileSync(ledgerFile, 'utf8');
    expect(ledgerText).not.toContain(TOKEN);
    expect(ledgerText).not.toContain(TOKEN_BASIC);
  });

  it('refuses a branch that adds or edits a workflow and pushes nothing', async () => {
    const { src, bare, deps, pushes, sha } = await setup();

    await src.source.git(['checkout', '--quiet', '-b', 'edit-workflow', sha]);
    await src.write('.github/workflows/ci.yml', 'on: pull_request\n');
    const edited = await src.commitAll('edit workflow');
    await expect(publishBranch(deps, { branch: BRANCH, sha: edited, baseSha: sha })).rejects.toThrow(/\.github/);

    await src.source.git(['checkout', '--quiet', '-b', 'add-workflow', sha]);
    await src.write('.github/workflows/extra.yml', 'on: push\n');
    const added = await src.commitAll('add workflow');
    await expect(publishBranch(deps, { branch: BRANCH, sha: added, baseSha: sha })).rejects.toThrow(/\.github/);

    expect(pushes).toHaveLength(0);
    const branch = await bare.repo.git(['rev-parse', '--verify', `refs/heads/${BRANCH}`], { okCodes: [0, 128] });
    expect(branch.code).not.toBe(0);
  });

  it('pushes the base branch because it is the base commit itself', async () => {
    const { bare, deps, sha } = await setup();
    const branch = 'first-train/base-abcdef123456';

    const result = await publishBranch(deps, { branch, sha, baseSha: sha });

    expect(result).toEqual({ branch, sha });
    const { stdout } = await bare.repo.git(['rev-parse', `refs/heads/${branch}`]);
    expect(stdout.trim()).toBe(sha);
  });

  it('does not push again after a restart following the push', async () => {
    const { src, bare, deps, pushes, sha } = await setup();
    await src.repo.git(['push', bare.dir, `${sha}:refs/heads/${BRANCH}`]);
    pushes.length = 0;
    const again = await newLedger('run-two');

    const result = await publishBranch({ ...deps, ledger: again.ledger }, { branch: BRANCH, sha, baseSha: sha });

    expect(result).toEqual({ branch: BRANCH, sha });
    expect(pushes).toHaveLength(0);
    const entry = again.ledger.entries().find((e) => e.kind === 'effect.done');
    expect(entry?.found).toBe(true);
  });

  it('refuses bad branch names before doing anything', async () => {
    const { deps, pushes, sha, fake } = await setup();
    for (const branch of ['main', 'first-train/../main', 'refs/heads/main', 'first-train/BadName', '']) {
      await expect(publishBranch(deps, { branch, sha, baseSha: sha })).rejects.toThrow();
    }
    expect(pushes).toHaveLength(0);
    expect(fake.calls).toHaveLength(0);
    expect(deps.ledger.entries()).toEqual([]);
  });

  it('refuses a branch that exists at another sha and never forces it', async () => {
    const { src, bare, deps, pushes, sha } = await setup();
    await src.write('other.txt', 'other\n');
    const other = await src.commitAll('other');
    await src.repo.git(['push', bare.dir, `${other}:refs/heads/${BRANCH}`]);
    pushes.length = 0;

    await expect(publishBranch(deps, { branch: BRANCH, sha, baseSha: sha })).rejects.toThrow(/already exists/);
    expect(pushes).toHaveLength(0);
    const { stdout } = await bare.repo.git(['rev-parse', `refs/heads/${BRANCH}`]);
    expect(stdout.trim()).toBe(other);
  });

  it('keeps the token and its base64 out of errors and the ledger', async () => {
    const { deps, ledgerFile, sha } = await setup();
    const failing: Repo = {
      dir: deps.git.dir,
      git: async () => {
        throw new Error(`remote said ${TOKEN} and ${TOKEN_BASIC} and Authorization: Basic ${TOKEN_BASIC}`);
      },
    };

    let error: Error | undefined;
    try {
      await publishBranch({ ...deps, git: failing }, { branch: BRANCH, sha, baseSha: sha });
    } catch (err) {
      error = err as Error;
    }
    expect(error).toBeDefined();
    expect(error?.message).not.toContain(TOKEN);
    expect(error?.message).not.toContain(TOKEN_BASIC);
    const ledgerText = readFileSync(ledgerFile, 'utf8');
    expect(ledgerText).not.toContain(TOKEN);
    expect(ledgerText).not.toContain(TOKEN_BASIC);
  });

  it('marks a network failure as retryable', async () => {
    const { deps, sha } = await setup();
    const failing: Repo = {
      dir: deps.git.dir,
      git: async () => {
        throw new Error('fatal: unable to access repository: Could not resolve host: github.com');
      },
    };
    let error: (Error & { retryable?: boolean }) | undefined;
    try {
      await publishBranch({ ...deps, git: failing }, { branch: BRANCH, sha, baseSha: sha });
    } catch (err) {
      error = err as Error & { retryable?: boolean };
    }
    expect(error?.retryable).toBe(true);
  });

  it('refuses a pushUrl for another repository', async () => {
    const { deps, pushes, sha } = await setup();
    await expect(
      publishBranch({ ...deps, pushUrl: 'https://github.com/other/repo.git' }, { branch: BRANCH, sha, baseSha: sha }),
    ).rejects.toThrow('First Train may only write to o/r, not other/repo.');
    expect(pushes).toHaveLength(0);
  });

  it('does not mark a plain rejection as retryable', async () => {
    const { deps, sha } = await setup();
    const failing: Repo = {
      dir: deps.git.dir,
      git: async () => {
        throw new Error('rejected: non-fast-forward');
      },
    };
    let error: (Error & { retryable?: boolean }) | undefined;
    try {
      await publishBranch({ ...deps, git: failing }, { branch: BRANCH, sha, baseSha: sha });
    } catch (err) {
      error = err as Error & { retryable?: boolean };
    }
    expect(error?.retryable).not.toBe(true);
  });
});

describe('publishPull', () => {
  it('opens one pull request even when the answer is lost', async () => {
    const { deps, fake, github, sha, bare, src } = await setup();
    await src.repo.git(['push', bare.dir, `${sha}:refs/heads/${BRANCH}`]);
    const lost = new Error('answer lost') as Error & { retryable: boolean };
    lost.retryable = true;
    fake.failNext('createPull', lost, 'after');

    const pull = await publishPull(
      { ...deps, github },
      { branch: BRANCH, base: 'main', title: 'Title @bob #12', body: 'Body #12 see https://github.com/o/r' },
    );

    expect(fake.state.owned).toHaveLength(1);
    expect(fake.calls.filter((c) => c.method === 'createPull')).toHaveLength(1);
    expect(pull.title).toBe('Title bob 12');
    expect(pull.body).toBe('Body 12 see /o/r');
  });

  it('finds an existing pull request on restart without making a second one', async () => {
    const { deps, fake, github, sha, bare, src } = await setup();
    await src.repo.git(['push', bare.dir, `${sha}:refs/heads/${BRANCH}`]);
    const first = await publishPull({ ...deps, github }, { branch: BRANCH, base: 'main', title: 'T', body: 'B' });
    const again = await newLedger('run-two');

    const second = await publishPull(
      { ...deps, github, ledger: again.ledger },
      { branch: BRANCH, base: 'main', title: 'T', body: 'B' },
    );

    expect(second.number).toBe(first.number);
    expect(fake.state.owned).toHaveLength(1);
    expect(fake.calls.filter((c) => c.method === 'createPull')).toHaveLength(1);
  });

  it('refuses a bad branch name', async () => {
    const { deps } = await setup();
    await expect(
      publishPull(deps, { branch: 'main', base: 'main', title: 'T', body: 'B' }),
    ).rejects.toThrow();
  });
});

describe('closePublished', () => {
  it('closes our open pull request once and refuses a bad branch', async () => {
    const { deps, fake, github, sha, bare, src } = await setup();
    await src.repo.git(['push', bare.dir, `${sha}:refs/heads/${BRANCH}`]);
    const pull = await publishPull({ ...deps, github }, { branch: BRANCH, base: 'main', title: 'T', body: 'B' });

    await closePublished({ ...deps, github }, { number: pull.number, branch: BRANCH, why: 'superseded', base: 'main' });
    expect(fake.state.owned).toHaveLength(0);
    await closePublished({ ...deps, github }, { number: pull.number, branch: BRANCH, why: 'again', base: 'main' });
    expect(fake.calls.filter((c) => c.method === 'closePull')).toHaveLength(1);

    await expect(
      closePublished({ ...deps, github }, { number: 1, branch: 'main', why: 'no', base: 'main' }),
    ).rejects.toThrow();
  });
});
