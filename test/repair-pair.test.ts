import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Context } from '../src/context.js';
import type { GitHub } from '../src/github/client.js';
import { createFakeGitHub, type FakeGitHub } from '../src/github/fake.js';
import type { Repo } from '../src/git/repo.js';
import { openLedger } from '../src/ledger/ledger.js';
import { repairPair } from '../src/repair/repair-pair.js';
import type { MendInput, MendResult } from '../src/repair/mender.js';
import type { GateDeps } from '../src/sonar/gate.js';
import type { CommitChecks } from '../src/train/checks.js';
import { makeRepo, type TestRepo } from './helpers/repo.js';

const cleanups: Array<() => Promise<void>> = [];
const ledgers: Array<() => void> = [];

afterEach(async () => {
  for (const close of ledgers.splice(0)) close();
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-repair-pair-'));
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
    sonar: { projectKey: 'acme_app', host: 'https://sonarcloud.io' },
  };
}

interface ClashRepo {
  t: TestRepo;
  baseSha: string;
  a: { number: number; title: string; sha: string };
  b: { number: number; title: string; sha: string };
}

async function contentClash(): Promise<ClashRepo> {
  const t = await makeRepo();
  cleanups.push(t.cleanup);
  await t.write('f.txt', 'header\n');
  await t.write('test/a.test.ts', 'test("base a", () => {});\n');
  await t.write('test/b.test.ts', 'test("base b", () => {});\n');
  const baseSha = await t.commitAll('base');
  await t.branch('a');
  await t.branch('b');

  await t.checkout('a');
  await t.write('f.txt', 'header\nA1\nA2\n');
  await t.write('test/a.test.ts', 'test("base a", () => {});\ntest("a added", () => {});\n');
  const aSha = await t.commitAll('a');

  await t.checkout('b');
  await t.write('f.txt', 'header\nB1\nB2\n');
  await t.write('test/b.test.ts', 'test("base b", () => {});\ntest("b added", () => {});\n');
  const bSha = await t.commitAll('b');

  return {
    t,
    baseSha,
    a: { number: 1704, title: 'Add A', sha: aSha },
    b: { number: 1756, title: 'Add B', sha: bSha },
  };
}

async function changelogClash(): Promise<ClashRepo> {
  const t = await makeRepo();
  cleanups.push(t.cleanup);
  await t.write('CHANGELOG.md', '# Changelog\n- base\n');
  const baseSha = await t.commitAll('base');
  await t.branch('a');
  await t.branch('b');

  await t.checkout('a');
  await t.write('CHANGELOG.md', '# Changelog\n- base\n- Added A\n');
  const aSha = await t.commitAll('a');

  await t.checkout('b');
  await t.write('CHANGELOG.md', '# Changelog\n- base\n- Added B\n');
  const bSha = await t.commitAll('b');

  return {
    t,
    baseSha,
    a: { number: 1704, title: 'Add A', sha: aSha },
    b: { number: 1756, title: 'Add B', sha: bSha },
  };
}

function noPushGit(repo: Repo, pushed: { sha: string }): Repo {
  return {
    dir: repo.dir,
    async git(args, options) {
      if (args[0] === 'push') {
        const refspec = args[2] ?? '';
        pushed.sha = refspec.split(':')[0] ?? '';
        return { code: 0, stdout: '', stderr: '', timedOut: false };
      }
      return repo.git(args, options);
    },
  };
}

function passingChecks(github: GitHub): GitHub {
  return {
    ...github,
    runsForCommit: async () => [
      {
        id: 1,
        title: 'checks',
        headSha: '',
        status: 'completed',
        conclusion: 'success',
        url: 'https://github.com/owner/repo/actions/runs/1',
        createdAt: '2024-01-01T00:00:00Z',
      },
    ],
    workflowJobs: async () => [
      { id: 1, name: 'test', status: 'completed', conclusion: 'success', url: 'https://example.com/job/1' },
    ],
  };
}

function gateFetch(pushed: { sha: string }, wrongSha = false): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/api/project_pull_requests/list')) {
      const sha = wrongSha ? '0'.repeat(40) : pushed.sha;
      return new Response(
        JSON.stringify({
          pullRequests: [
            { key: '1', analysisDate: '2024-01-01T00:00:00+0000', commit: { sha }, status: { qualityGateStatus: 'OK' } },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('/api/issues/search')) {
      return new Response(JSON.stringify({ issues: [] }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
}

function passedBaseChecks(sha: string): CommitChecks {
  return {
    sha,
    finished: true,
    results: [{ name: 'test', state: 'passed', failures: null, url: '' }],
    runUrl: null,
  };
}

interface FakeMend {
  mend: (input: MendInput) => Promise<MendResult>;
  calls: () => number;
}

function makeMender(
  behavior: (attempt: number) => { outcome: MendResult['outcome']; write?: (dir: string) => Promise<void> },
): FakeMend {
  let count = 0;
  const mend = async (input: MendInput): Promise<MendResult> => {
    count += 1;
    const step = behavior(count);
    if (step.write !== undefined) await step.write(input.dir);
    return {
      outcome: step.outcome,
      retryable: false,
      answer: '',
      usd: 0.01,
      seconds: 1,
      model: 'deepseek',
      exit: 0,
      tools: { calls: 1, successes: 1, errors: 0, denials: 0 },
    };
  };
  return { mend, calls: () => count };
}

const goodWrite = async (dir: string): Promise<void> => {
  await writeFile(join(dir, 'f.txt'), 'header\nA1\nA2\nB1\nB2\n');
};
const dropBWrite = async (dir: string): Promise<void> => {
  await writeFile(join(dir, 'f.txt'), 'header\nA1\nA2\n');
};
const deleteTestWrite = async (dir: string): Promise<void> => {
  await writeFile(join(dir, 'f.txt'), 'header\nA1\nA2\nB1\nB2\n');
  await writeFile(join(dir, 'test/a.test.ts'), 'test("base a", () => {});\n');
};

interface BuiltContext {
  ctx: Context;
  fake: FakeGitHub;
  ledgerFile: string;
  pushed: { sha: string };
}

async function buildContext(
  clash: ClashRepo,
  options: { mend: FakeMend; wrongSha?: boolean; ledgerFile?: string; runDir?: string },
): Promise<BuiltContext> {
  const runDir = options.runDir ?? (await tempDir());
  const ledgerFile = options.ledgerFile ?? join(runDir, 'ledger.jsonl');
  const ledger = openLedger(ledgerFile, 'run');
  ledgers.push(() => ledger.close());

  const pushed = { sha: '' };
  const fake = createFakeGitHub();
  const github = passingChecks(fake.github);

  let gateTime = 0;
  const gate: GateDeps = {
    host: 'https://sonarcloud.io',
    projectKey: 'acme_app',
    token: 'sonar-token',
    fetch: gateFetch(pushed, options.wrongSha === true),
    sleep: async (ms) => {
      gateTime += ms;
    },
    now: () => gateTime,
  };

  const ctx: Context = {
    config: config(),
    github,
    git: noPushGit(clash.t.repo, pushed),
    ledger,
    token: 'github-token',
    runDir,
    gate,
    modelKeys: { deepseek: 'key' },
    mend: options.mend.mend,
    close: async () => {
      ledger.close();
    },
  };

  return { ctx, fake, ledgerFile, pushed };
}

describe('repairPair', () => {
  it('repairs on the first try with Tirion', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, { mend: mender });

    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('repaired');
    expect(result.how).toBe('tirion');
    expect(result.id).toBe('1704+1756');
    expect(result.car).not.toBeNull();
    expect(result.proof?.ok).toBe(true);
    expect(mender.calls()).toBe(1);
  });

  it('refuses a first attempt that deletes a test line and accepts the second', async () => {
    const clash = await contentClash();
    const mender = makeMender((attempt) =>
      attempt === 1 ? { outcome: 'edited', write: deleteTestWrite } : { outcome: 'edited', write: goodWrite },
    );
    const { ctx } = await buildContext(clash, { mend: mender });

    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('repaired');
    expect(mender.calls()).toBe(2);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]?.findings.some((finding) => finding.rule === 'lost-test-line')).toBe(true);
  });

  it('goes to a person with the findings when both attempts are refused', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: dropBWrite }));
    const { ctx } = await buildContext(clash, { mend: mender });

    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('needs-person');
    expect(mender.calls()).toBe(2);
    expect(result.attempts.some((attempt) => attempt.findings.some((finding) => finding.rule === 'one-side-dropped'))).toBe(true);
  });

  it('merges a changelog only clash without calling the mender', async () => {
    const clash = await changelogClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, { mend: mender });

    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('repaired');
    expect(result.how).toBe('lists');
    expect(mender.calls()).toBe(0);
    expect(result.proof?.ok).toBe(true);
  });

  it('does not call the mender again after a restart', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const runDir = await tempDir();
    const ledgerFile = join(runDir, 'ledger.jsonl');

    const first = await buildContext(clash, { mend: mender, runDir, ledgerFile });
    const firstResult = await repairPair(first.ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(firstResult.outcome).toBe('repaired');
    expect(mender.calls()).toBe(1);
    first.ctx.close();

    const second = await buildContext(clash, { mend: mender, runDir, ledgerFile });
    const secondResult = await repairPair(second.ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(secondResult.outcome).toBe('repaired');
    expect(mender.calls()).toBe(1);
    second.ctx.close();
  });

  it('does not count a gate for another commit', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, { mend: mender, wrongSha: true });

    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).not.toBe('repaired');
  });
});
