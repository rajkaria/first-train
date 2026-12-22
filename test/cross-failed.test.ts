import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Context } from '../src/context.js';
import { detectiveNoRepair } from '../src/crew/round-mend.js';
import { emptyState, type PairCandidate } from '../src/crew/round-model.js';
import { createFakeGitHub } from '../src/github/fake.js';
import { openLedger } from '../src/ledger/ledger.js';
import { commitOnBranch, mirrorSetup } from './helpers/repo.js';

const { repo, tempDir, track } = mirrorSetup();

function config(): Config {
  return {
    repo: 'acme/app',
    queue: 'acme/app',
    base: 'main',
    syncBase: false,
    node: '24',
    setup: [],
    checks: [{ name: 'unit', run: 'npm test' }],
    checkMinutes: 1,
    maxCars: 12,
    limit: 100,
    models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek:v4' },
    budgetUsd: { night: 20, repair: 1 },
  };
}

describe('cross-test failure', () => {
  it('writes cross.failed with the message instead of swallowing it', async () => {
    const t = await repo();
    track(t.cleanup);
    await t.write('src/code.ts', 'export const value = 1;\n');
    await t.write('test/code.test.ts', 'test("base", () => {});\n');
    const base = await t.commitAll('base');
    const codeSha = await commitOnBranch(t, base, 'code', { 'src/code.ts': 'export const value = 2;\n' }, null, 'code');
    const testsSha = await commitOnBranch(t, base, 'tests', { 'test/code.test.ts': 'test("base", () => {});\ntest("new", () => {});\n' }, null, 'tests');

    const dir = await tempDir('first-train-cross-');
    const ledger = openLedger(join(dir, 'ledger.jsonl'), 'run-1');
    track(async () => ledger.close());
    const fake = createFakeGitHub({ writable: ['acme/app'] });
    fake.failNext('branchSha', new Error('GitHub broke'), 'before');
    const ctx: Context = {
      config: config(),
      github: fake.github,
      git: t.repo,
      ledger,
      token: 'token_value_123456',
      runDir: dir,
      gate: null,
      modelKeys: {},
      mend: (async () => {
        throw new Error('mend is not used');
      }) as unknown as Context['mend'],
      close: async () => {
        ledger.close();
      },
    };
    const pair: PairCandidate = {
      id: '1+2',
      a: 1,
      b: 2,
      aTitle: 'Code',
      bTitle: 'Tests',
      aSha: codeSha,
      bSha: testsSha,
      files: ['src/code.ts'],
      failures: [],
      onlyLists: false,
      hidden: false,
    };
    const state = {
      ...emptyState(),
      baseSha: base,
      baseChecks: {
        sha: base,
        finished: true,
        results: [{ name: 'unit', state: 'passed' as const, failures: null, url: '' }],
        runUrl: null,
      },
    };

    const entry = await detectiveNoRepair(ctx, state, pair, 'same-fix', 'Both make the same change.');

    expect(entry.outcome).toBe('needs-person');
    const failed = ledger.entries().find((item) => item.kind === 'cross.failed');
    expect(failed).toMatchObject({ id: '1+2' });
    expect(String(failed?.message)).toContain('GitHub broke');
  });
});
