import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Context } from '../src/context.js';
import { createFakeGitHub } from '../src/github/fake.js';
import { openRepo } from '../src/git/repo.js';
import { openLedger } from '../src/ledger/ledger.js';
import { ASK_AGAIN_MESSAGE, resolveAsked } from '../src/train/ask-again.js';
import { run } from '../src/util/run.js';
import { makeRepo } from './helpers/repo.js';

const cleanups: Array<() => Promise<void>> = [];
const ledgers: Array<() => void> = [];

afterEach(async () => {
  for (const close of ledgers.splice(0)) close();
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-ask-again-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function config(): Config {
  return {
    repo: 'owner/repo',
    queue: 'owner/repo',
    base: 'main',
    syncBase: false,
    node: '24',
    setup: [],
    checks: [{ name: 'test', run: 'npm test' }],
    checkMinutes: 1,
    maxCars: 12,
    limit: 100,
    models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek:deepseek-v4-pro' },
    budgetUsd: { night: 20, repair: 1 },
  };
}

describe('resolveAsked', () => {
  it('fetches a branch commit from the remote into a fresh clone', async () => {
    const root = await tempDir();
    const bareDir = join(root, 'remote.git');
    await mkdir(bareDir, { recursive: true });
    const bare = openRepo(bareDir);
    await bare.git(['init', '--bare', '--quiet', '-b', 'main']);

    const source = await makeRepo();
    cleanups.push(source.cleanup);
    await source.write('a.txt', 'a\n');
    const base = await source.commitAll('base');
    await source.repo.git(['push', bareDir, 'main:refs/heads/main']);

    const freshDir = join(root, 'fresh');
    await run('git', ['clone', '--quiet', bareDir, freshDir]);
    const fresh = openRepo(freshDir);

    const branch = 'first-train/ask-again';
    await source.repo.git(['checkout', '--quiet', '-b', branch, base]);
    await source.repo.git(['commit', '--quiet', '--allow-empty', '-m', ASK_AGAIN_MESSAGE]);
    const asked = await source.sha('HEAD');
    await source.repo.git(['push', bareDir, `${asked}:refs/heads/${branch}`]);

    const before = await fresh.git(['cat-file', '-e', `${asked}^{commit}`], { okCodes: [0, 1, 128] });
    expect(before.code).not.toBe(0);

    const runDir = await tempDir();
    const ledger = openLedger(join(runDir, 'ledger.jsonl'), 'run');
    ledgers.push(() => ledger.close());
    const fake = createFakeGitHub({ writable: ['owner/repo'] });
    fake.state.shas[`owner/repo:${branch}`] = asked;
    const ctx: Context = {
      config: config(),
      github: fake.github,
      git: fresh,
      ledger,
      token: 'github-token',
      runDir,
      gate: null,
      modelKeys: {},
      mend: (async () => {
        throw new Error('not used');
      }) as Context['mend'],
      close: async () => ledger.close(),
    };

    const result = await resolveAsked(ctx, branch, base);

    expect(result).toEqual({ sha: asked, asked: true, replace: base });
    const after = await fresh.git(['cat-file', '-e', `${asked}^{commit}`], { okCodes: [0, 1, 128] });
    expect(after.code).toBe(0);
  });
});
