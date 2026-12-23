import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Context } from '../src/context.js';
import type { GitHub } from '../src/github/client.js';
import { createFakeGitHub, type FakeGitHub } from '../src/github/fake.js';
import type { Repo } from '../src/git/repo.js';
import { openLedger } from '../src/ledger/ledger.js';
import { gateKey, openMemory } from '../src/crew/memory.js';
import { readFacts } from '../src/report/facts.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { repairPair } from '../src/repair/repair-pair.js';
import type { MendInput, MendResult } from '../src/repair/mender.js';
import type { GateDeps } from '../src/sonar/gate.js';
import type { CommitChecks } from '../src/train/checks.js';
import { pairBranch } from '../src/train/couple.js';
import { makeMirrorRepo, type TestRepo } from './helpers/repo.js';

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
  const t = await makeMirrorRepo();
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
  const t = await makeMirrorRepo();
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

async function cleanPair(): Promise<ClashRepo> {
  const t = await makeMirrorRepo();
  cleanups.push(t.cleanup);
  await t.write('f.txt', 'base\n');
  const baseSha = await t.commitAll('base');
  await t.branch('a');
  await t.branch('b');

  await t.checkout('a');
  await t.write('a.txt', 'from a\n');
  const aSha = await t.commitAll('a');

  await t.checkout('b');
  await t.write('b.txt', 'from b\n');
  const bSha = await t.commitAll('b');

  return {
    t,
    baseSha,
    a: { number: 1704, title: 'Add A', sha: aSha },
    b: { number: 1756, title: 'Add B', sha: bSha },
  };
}

async function oldBaseClash(): Promise<ClashRepo> {
  const t = await makeMirrorRepo();
  cleanups.push(t.cleanup);
  const filler = Array.from({ length: 12 }, (_, i) => `// filler ${i}`).join('\n');
  const oldTest = `test("base", () => {});\ntest("old", () => {});\n${filler}\n`;
  await t.write('f.txt', 'header\n');
  await t.write('test/x.test.ts', oldTest);
  const oldBase = await t.commitAll('old base');
  await t.checkout('main');
  await t.source.git(['checkout', '--quiet', '-b', 'a', oldBase]);
  await t.write('f.txt', 'header\nA1\n');
  await t.write('test/x.test.ts', `${oldTest}test("a", () => {});\n`);
  const aSha = await t.commitAll('a');

  await t.checkout('main');
  await t.write('test/x.test.ts', `test("base", () => {});\n${filler}\n`);
  const baseSha = await t.commitAll('new base');
  await t.source.git(['checkout', '--quiet', '-b', 'b', baseSha]);
  await t.write('f.txt', 'header\nB1\n');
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

function failedGateFetch(
  pushed: { sha: string },
  files: { path: string; duplicated: number; newLines: number }[],
  actual = '49.5',
): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/api/project_pull_requests/list')) {
      return new Response(
        JSON.stringify({
          pullRequests: [
            {
              key: '1',
              analysisDate: '2024-01-01T00:00:00+0000',
              commit: { sha: pushed.sha },
              status: { qualityGateStatus: 'ERROR', bugs: 0, vulnerabilities: 0, codeSmells: 0 },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('project_status')) {
      return new Response(
        JSON.stringify({
          projectStatus: {
            status: 'ERROR',
            conditions: [
              {
                metricKey: 'new_duplicated_lines_density',
                status: 'ERROR',
                actualValue: actual,
                errorThreshold: '3',
              },
            ],
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes('component_tree')) {
      return new Response(
        JSON.stringify({
          components: files.map((file) => ({
            key: `acme_app:${file.path}`,
            path: file.path,
            measures: [
              { metric: 'new_duplicated_lines', period: { index: 1, value: String(file.duplicated) } },
              { metric: 'new_lines', period: { index: 1, value: String(file.newLines) } },
            ],
          })),
        }),
        { status: 200 },
      );
    }
    if (url.includes('/api/issues/search')) {
      return new Response(JSON.stringify({ issues: [] }), { status: 200 });
    }
    if (url.includes('hotspots/search')) {
      return new Response(JSON.stringify({ hotspots: [] }), { status: 200 });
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

interface FakeMendStep {
  outcome: MendResult['outcome'];
  retryable?: boolean;
  answer?: string;
  usd?: number;
  seconds?: number;
  exit?: number;
  timedOut?: boolean;
  tools?: Record<string, number>;
  exitClassification?: string;
  sessionRefused?: boolean;
  write?: (dir: string) => Promise<void>;
}

interface FakeMend {
  mend: (input: MendInput) => Promise<MendResult>;
  calls: () => number;
  inputs: MendInput[];
}

function makeMender(behavior: (attempt: number) => FakeMendStep): FakeMend {
  let count = 0;
  const inputs: MendInput[] = [];
  const mend = async (input: MendInput): Promise<MendResult> => {
    count += 1;
    inputs.push(input);
    const step = behavior(count);
    if (step.write !== undefined) await step.write(input.dir);
    return {
      outcome: step.outcome,
      retryable: step.retryable ?? false,
      answer: step.answer ?? '',
      usd: step.usd ?? 0.01,
      seconds: step.seconds ?? 1,
      model: 'deepseek',
      exit: step.exit ?? 0,
      tools: step.tools ?? { calls: 1, successes: 1, errors: 0, denials: 0 },
      ...(step.timedOut === undefined ? {} : { timedOut: step.timedOut }),
      ...(step.exitClassification === undefined ? {} : { exitClassification: step.exitClassification }),
      ...(step.sessionRefused === undefined ? {} : { sessionRefused: step.sessionRefused }),
    };
  };
  return { mend, calls: () => count, inputs };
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
  options: {
    mend: FakeMend;
    wrongSha?: boolean;
    ledgerFile?: string;
    runDir?: string;
    makeGateFetch?: (pushed: { sha: string }) => typeof fetch;
  },
): Promise<BuiltContext> {
  const runDir = options.runDir ?? (await tempDir());
  const ledgerFile = options.ledgerFile ?? join(runDir, 'ledger.jsonl');
  const ledger = openLedger(ledgerFile, 'run');
  ledgers.push(() => ledger.close());

  const pushed = { sha: '' };
  const fake = createFakeGitHub({ writable: ['owner/repo'] });
  const github = passingChecks(fake.github);

  let gateTime = 0;
  const gate: GateDeps = {
    host: 'https://sonarcloud.io',
    projectKey: 'acme_app',
    token: 'sonar-token',
    fetch: options.makeGateFetch ? options.makeGateFetch(pushed) : gateFetch(pushed, options.wrongSha === true),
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
    expect(mender.inputs[0]?.timeoutMs).toBe(10 * 60 * 1000);
    expect(mender.inputs[1]?.timeoutMs).toBe(10 * 60 * 1000);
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

  it('names the pair branch from the repaired tree', async () => {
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
    const tree = (await clash.t.repo.git(['rev-parse', `${result.proof!.sha}^{tree}`])).stdout.trim();
    expect(result.proof?.branch).toBe(pairBranch(clash.baseSha, [clash.a.sha, clash.b.sha, tree], ctx.ledger.run));
  });

  it('works in a temporary folder outside the run folder and removes it', async () => {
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
    const workDir = mender.inputs[0]!.dir;
    expect(relative(ctx.runDir, workDir).startsWith('..')).toBe(true);
    expect(workDir).toContain('first-train-repair-');
    await expect(access(workDir)).rejects.toThrow();
  });

  it('puts session exports under the run folder and logs a refused session', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite, sessionRefused: true }));
    const { ctx } = await buildContext(clash, { mend: mender });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(result.outcome).toBe('repaired');
    expect(mender.inputs[0]?.sessionFile).toBe(
      join(ctx.runDir, 'sessions', '1704+1756-1.session.jsonl.gz'),
    );
    expect(mender.inputs[0]?.githubToken).toBe('github-token');
    expect(ctx.ledger.entries().some((entry) => entry.kind === 'session.refused' && entry.id === '1704+1756' && entry.attempt === 1)).toBe(true);
  });

  it('logs each attempt with the answer trimmed to 500 characters', async () => {
    const clash = await contentClash();
    const answer = 'x'.repeat(600);
    const mender = makeMender(() => ({
      outcome: 'edited',
      write: goodWrite,
      answer,
      seconds: 7,
      usd: 0.25,
      tools: { calls: 2, successes: 2, errors: 0, denials: 0 },
    }));
    const { ctx } = await buildContext(clash, { mend: mender });
    await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    const entry = ctx.ledger.entries().find((item) => item.kind === 'repair.attempt');
    expect(entry).toMatchObject({
      id: '1704+1756',
      attempt: 1,
      outcome: 'accepted',
      seconds: 7,
      usd: 0.25,
      tools: { calls: 2, successes: 2, errors: 0, denials: 0 },
      files: ['f.txt'],
      findings: [],
    });
    expect(String(entry?.answer)).toHaveLength(500);
  });

  it('says when Tirion ran out of time and does not try a second attempt in the same round', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({
      outcome: 'failed',
      retryable: true,
      exit: 143,
      seconds: 284,
      answer: "I'll start by locating the conflict markers",
      usd: 0.4,
    }));
    const { ctx } = await buildContext(clash, { mend: mender });

    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('failed');
    expect(result.retryable).toBe(true);
    expect(result.reason).toBe('Tirion ran out of time after 284 seconds.');
    expect(result.reason).not.toContain('conflict markers');
    expect(mender.calls()).toBe(1);
    const interrupted = ctx.ledger.entries().find((entry) => entry.kind === 'repair.interrupted');
    expect(interrupted).toMatchObject({ id: '1704+1756', attempt: 1, exit: 143, seconds: 284, usd: 0.4 });
  });

  it('returns a retryable failure, logs the cost, and tries again on a later call', async () => {
    const clash = await contentClash();
    const runDir = await tempDir();
    const ledgerFile = join(runDir, 'ledger.jsonl');
    const mender = makeMender((attempt) =>
      attempt === 1 ? { outcome: 'failed', retryable: true, usd: 0.4 } : { outcome: 'edited', write: goodWrite },
    );
    const first = await buildContext(clash, { mend: mender, runDir, ledgerFile });
    const firstResult = await repairPair(first.ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(firstResult.outcome).toBe('failed');
    expect(firstResult.retryable).toBe(true);
    const interrupted = first.ctx.ledger.entries().find((entry) => entry.kind === 'repair.interrupted');
    expect(interrupted).toMatchObject({ id: '1704+1756', attempt: 1, usd: 0.4 });
    first.ctx.close();

    const second = await buildContext(clash, { mend: mender, runDir, ledgerFile });
    const secondResult = await repairPair(second.ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(secondResult.outcome).toBe('repaired');
    expect(mender.calls()).toBe(2);
    second.ctx.close();
  });

  it('marks a non-retryable failed result as not retryable', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'failed', retryable: false }));
    const { ctx } = await buildContext(clash, { mend: mender });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(result.outcome).toBe('failed');
    expect(result.retryable).toBe(false);
  });

  it('turns a permission_fail into a refused attempt with asked-outside feedback', async () => {
    const clash = await contentClash();
    const mender = makeMender((attempt) =>
      attempt === 1
        ? { outcome: 'failed', exitClassification: 'permission_fail' }
        : { outcome: 'edited', write: goodWrite },
    );
    const { ctx } = await buildContext(clash, { mend: mender });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(result.outcome).toBe('repaired');
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]?.outcome).toBe('refused');
    expect(result.attempts[0]?.findings[0]).toMatchObject({
      rule: 'asked-outside',
      detail: 'asked for something outside its folder, or for a tool it does not have',
    });
    expect(mender.inputs[1]?.prompt).toContain('asked-outside');
  });

  it('repairs a clean pair when failures are given, and refuses no change', async () => {
    const clash = await cleanPair();
    const mender = makeMender((attempt) =>
      attempt === 1
        ? { outcome: 'edited' }
        : {
            outcome: 'edited',
            write: async (dir) => {
              await writeFile(join(dir, 'a.txt'), 'from a\nfixed\n');
            },
          },
    );
    const { ctx } = await buildContext(clash, { mend: mender });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
      failures: ['test "both together" fails'],
    });
    expect(result.outcome).toBe('repaired');
    expect(result.how).toBe('tirion');
    expect(result.files).toEqual(['a.txt']);
    expect(result.attempts[0]?.findings[0]?.rule).toBe('nothing-changed');
    expect(mender.calls()).toBe(2);
    expect(mender.inputs[0]?.prompt).toContain('Both pull requests work alone and break together.');
    expect(mender.inputs[0]?.prompt).toContain('test "both together" fails');
    const done = ctx.ledger.entries().find((entry) => entry.kind === 'repair.done');
    expect(done?.files).toEqual(['a.txt']);
    const message = (await clash.t.repo.git(['show', '-s', '--format=%B', result.proof!.sha])).stdout;
    expect(message).toContain('Files: a.txt');
  });

  it('goes to a person as same-fix when two sides add nearly the same list entry', async () => {
    const t = await makeMirrorRepo();
    cleanups.push(t.cleanup);
    await t.write('CHANGELOG.md', '# Changelog\n- base\n');
    const baseSha = await t.commitAll('base');
    await t.branch('a');
    await t.branch('b');
    await t.checkout('a');
    await t.write('CHANGELOG.md', '# Changelog\n- base\n- [AllSwap](https://example.test/same) added\n');
    const aSha = await t.commitAll('a');
    await t.checkout('b');
    await t.write('CHANGELOG.md', '# Changelog\n- base\n- [AllSwap](https://example.test/same) updated\n');
    const bSha = await t.commitAll('b');
    const clash: ClashRepo = {
      t,
      baseSha,
      a: { number: 1758, title: 'Add AllSwap', sha: aSha },
      b: { number: 1781, title: 'Also add AllSwap', sha: bSha },
    };
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, { mend: mender });

    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('needs-person');
    expect(result.kind).toBe('same-fix');
    expect(result.reason).toContain('both add nearly the same entry: ');
    expect(mender.calls()).toBe(0);
  });

  it('blames a pull request when the gate failure is outside the repaired files', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const root = await tempDir();
    const runDir = join(root, 'run');
    await mkdir(runDir, { recursive: true });
    const { ctx } = await buildContext(clash, {
      mend: mender,
      runDir,
      ledgerFile: join(runDir, 'ledger.jsonl'),
      makeGateFetch: (pushed) => failedGateFetch(pushed, [{ path: 'test/a.test.ts', duplicated: 99, newLines: 200 }]),
    });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('needs-person');
    expect(result.gateBlame).toBe(clash.a.number);
    expect(result.reason).toBe(
      `${clash.a.number} does not pass the quality gate by itself: 49.5% of the new lines are copies, the limit is 3%.`,
    );
    expect(mender.calls()).toBe(1);
    const blamed = ctx.ledger.entries().find((entry) => entry.kind === 'gate.blamed');
    expect(blamed).toMatchObject({ id: '1704+1756', pullRequest: clash.a.number });
    const memory = openMemory(join(runDir, '..', 'memory.jsonl'));
    const verdict = memory.get(gateKey(clash.a.sha));
    expect(verdict?.kind).toBe('gate');
    expect(String(verdict?.facts.reason)).toContain('does not pass the quality gate by itself');
  });

  it('sends copied lines in pull request files to a person without a second attempt', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, {
      mend: mender,
      makeGateFetch: (pushed) =>
        failedGateFetch(pushed, [{ path: 'test/a.test.ts', duplicated: 1, newLines: 200 }], '13.0'),
    });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('needs-person');
    expect(result.reason).toBe(
      'The repair works and all checks pass. SonarQube counts 13.0% copied lines in files the pull requests brought, the limit is 3%.',
    );
    expect(result.gateBlame).toBeUndefined();
    expect(mender.calls()).toBe(1);
    expect(ctx.ledger.entries().filter((entry) => entry.kind === 'gate.blamed')).toHaveLength(0);
  });

  it('retries with feedback naming only the repaired files', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, {
      mend: mender,
      makeGateFetch: (pushed) =>
        failedGateFetch(pushed, [
          { path: 'f.txt', duplicated: 99, newLines: 200 },
          { path: 'test/a.test.ts', duplicated: 99, newLines: 200 },
        ]),
    });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('needs-person');
    expect(mender.calls()).toBe(2);
    const refused = ctx.ledger.entries().find((entry) => entry.kind === 'repair.refused');
    expect(String(refused?.detail)).toContain('f.txt');
    expect(String(refused?.detail)).not.toContain('test/a.test.ts');
  });

  it('stops when the second attempt makes the same tree and keeps the gate detail', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, {
      mend: mender,
      makeGateFetch: (pushed) => failedGateFetch(pushed, [{ path: 'f.txt', duplicated: 99, newLines: 200 }]),
    });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('needs-person');
    expect(result.reason).toContain('49.5% of the new lines are copies, the limit is 3%');
    expect(result.reason).toContain('f.txt');
    expect(mender.calls()).toBe(2);
    const refused = ctx.ledger.entries().find((entry) => entry.kind === 'repair.refused');
    expect(String(refused?.detail)).toContain('49.5% of the new lines are copies, the limit is 3%');
    expect(String(refused?.detail)).toContain('f.txt');
    expect(String(refused?.detail)).toContain('99 new duplicated lines');
  });

  it('replaces PR A and PR B in a needs-person reason with the real numbers', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({
      outcome: 'needs-person',
      answer: 'NEEDS A PERSON: PR A and PR B want different things.',
    }));
    const { ctx } = await buildContext(clash, { mend: mender });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(result.outcome).toBe('needs-person');
    expect(result.reason).toContain(`${clash.a.number} and ${clash.b.number}`);
    expect(result.reason).not.toContain('PR A');
  });

  it('reads both sides from the base-merged trees, not the pull request heads', async () => {
    const clash = await oldBaseClash();
    const mender = makeMender(() => ({
      outcome: 'edited',
      write: async (dir) => {
        await writeFile(join(dir, 'f.txt'), 'header\nA1\nB1\n');
      },
    }));
    const { ctx } = await buildContext(clash, { mend: mender });
    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(result.outcome).toBe('repaired');
    expect(result.attempts[0]?.findings.some((finding) => finding.rule === 'lost-test-line')).toBe(false);
  });

  it('does not write a second attempt or done line when the same pair is replayed', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, { mend: mender });
    const input = {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    };
    const first = await repairPair(ctx, input);
    const second = await repairPair(ctx, input);
    expect(first.outcome).toBe('repaired');
    expect(second.outcome).toBe('repaired');
    const entries = ctx.ledger.entries();
    expect(entries.filter((entry) => entry.kind === 'repair.attempt')).toHaveLength(1);
    expect(entries.filter((entry) => entry.kind === 'repair.done')).toHaveLength(1);
    expect(typeof entries.find((entry) => entry.kind === 'repair.attempt')?.key).toBe('string');
    expect(typeof entries.find((entry) => entry.kind === 'repair.done')?.key).toBe('string');
  });

  it('asks SonarQube again with one empty commit and proves the new commit', async () => {
    const clash = await contentClash();
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    let silentSha = '';
    const { ctx } = await buildContext(clash, {
      mend: mender,
      makeGateFetch: (pushed) =>
        (async (input: string | URL | Request) => {
          const url = String(input);
          if (url.includes('/api/project_pull_requests/list')) {
            if (silentSha === '') silentSha = pushed.sha;
            const answered = pushed.sha !== '' && pushed.sha !== silentSha;
            return new Response(
              JSON.stringify({
                pullRequests: answered
                  ? [{ key: '1', analysisDate: '2024-01-01T00:00:00+0000', commit: { sha: pushed.sha }, status: { qualityGateStatus: 'OK' } }]
                  : [],
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ issues: [] }), { status: 200 });
        }) as typeof fetch,
    });

    const result = await repairPair(ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });

    expect(result.outcome).toBe('repaired');
    expect(mender.calls()).toBe(1);
    const asked = ctx.ledger.entries().filter((entry) => entry.kind === 'gate.asked-again');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ branch: result.proof?.branch });
    expect(asked[0]?.old).not.toBe(asked[0]?.new);
    expect(result.proof?.sha).toBe(asked[0]?.new);
    expect(result.car?.sha).toBe(result.proof?.sha);
    expect(String(asked[0]?.old)).not.toBe(result.proof?.sha);
  });

  it('ends retryable with no blame or memory when SonarQube stays silent', async () => {
    const clash = await contentClash();
    const root = await tempDir();
    const runDir = join(root, 'run');
    await mkdir(runDir, { recursive: true });
    const ledgerFile = join(runDir, 'ledger.jsonl');
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    const { ctx } = await buildContext(clash, {
      mend: mender,
      runDir,
      ledgerFile,
      makeGateFetch: () =>
        (async (input: string | URL | Request) => {
          if (String(input).includes('/api/project_pull_requests/list')) {
            return new Response(JSON.stringify({ pullRequests: [] }), { status: 200 });
          }
          return new Response(JSON.stringify({ issues: [] }), { status: 200 });
        }) as typeof fetch,
    });
    const input = { baseSha: clash.baseSha, baseChecks: passedBaseChecks(clash.baseSha), a: clash.a, b: clash.b };
    const first = await repairPair(ctx, input);

    expect(first.outcome).toBe('failed');
    expect(first.retryable).toBe(true);
    expect(first.reason).toBe('SonarQube did not answer.');
    expect(first.attempts).toHaveLength(1);
    expect(mender.calls()).toBe(1);
    expect(ctx.ledger.entries().some((entry) => entry.kind === 'gate.blamed')).toBe(false);
    expect(ctx.ledger.entries().filter((entry) => entry.kind === 'gate.asked-again')).toHaveLength(1);
    const memory = openMemory(join(runDir, '..', 'memory.jsonl'));
    expect(memory.all()).toEqual([]);

    const facts = readFacts(ctx.ledger.entries(), { queue: 'owner/repo', repo: 'owner/repo' });
    const markdown = renderMarkdown(facts, { headline: 'headline', text: 'text' });
    expect(markdown).toContain('SonarQube did not answer for 1704 and 1756. The next round tries again.');
    expect(facts.decisions).toEqual([]);
    const wrongPart = markdown.slice(markdown.indexOf('## What went wrong'));
    expect(wrongPart).toContain('SonarQube did not answer for 1704 and 1756. The next round tries again.');

    const second = await repairPair(ctx, input);
    expect(second.outcome).toBe('failed');
    expect(second.retryable).toBe(true);
    expect(second.reason).toBe('SonarQube did not answer.');
    expect(second.proof?.sha).toBe(first.proof?.sha);
    expect(mender.calls()).toBe(1);
    expect(ctx.ledger.entries().filter((entry) => entry.kind === 'gate.asked-again')).toHaveLength(1);
  });

  it('keeps the second commit after a restart between the push and the answer', async () => {
    const clash = await contentClash();
    const runDir = await tempDir();
    const ledgerFile = join(runDir, 'ledger.jsonl');
    const mender = makeMender(() => ({ outcome: 'edited', write: goodWrite }));
    let answerSha = '';
    const makeGateFetch = (): typeof fetch =>
      (async (input: string | URL | Request) => {
        if (String(input).includes('/api/project_pull_requests/list')) {
          const pullRequests =
            answerSha === ''
              ? []
              : [{ key: '1', analysisDate: '2024-01-01T00:00:00+0000', commit: { sha: answerSha }, status: { qualityGateStatus: 'OK' } }];
          return new Response(JSON.stringify({ pullRequests }), { status: 200 });
        }
        return new Response(JSON.stringify({ issues: [] }), { status: 200 });
      }) as typeof fetch;
    const first = await buildContext(clash, { mend: mender, runDir, ledgerFile, makeGateFetch });
    const firstResult = await repairPair(first.ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(firstResult.outcome).toBe('failed');
    expect(firstResult.retryable).toBe(true);
    const secondSha = firstResult.proof?.sha ?? '';
    expect(secondSha).not.toBe('');
    first.ctx.close();

    answerSha = secondSha;
    const second = await buildContext(clash, { mend: mender, runDir, ledgerFile, makeGateFetch });
    const secondResult = await repairPair(second.ctx, {
      baseSha: clash.baseSha,
      baseChecks: passedBaseChecks(clash.baseSha),
      a: clash.a,
      b: clash.b,
    });
    expect(secondResult.outcome).toBe('repaired');
    expect(secondResult.proof?.sha).toBe(secondSha);
    expect(secondResult.car?.sha).toBe(secondSha);
    expect(mender.calls()).toBe(1);
    const asked = second.ctx.ledger.entries().filter((entry) => entry.kind === 'gate.asked-again');
    expect(asked).toHaveLength(1);
  });
});
