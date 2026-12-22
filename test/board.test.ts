import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { readFacts } from '../src/report/facts.js';
import { renderMarkdown } from '../src/report/markdown.js';
import type { Context } from '../src/context.js';
import type { GitHub } from '../src/github/client.js';
import { createFakeGitHub, type FakeGitHub } from '../src/github/fake.js';
import { openRepo, type Repo } from '../src/git/repo.js';
import { openLedger, type Ledger } from '../src/ledger/ledger.js';
import type { GateDeps } from '../src/sonar/gate.js';
import { board, lastReady, type BoardInput } from '../src/train/board.js';
import type { Car } from '../src/train/couple.js';
import type { CommitChecks } from '../src/train/checks.js';
import { crowdKey, gateKey, openMemory } from '../src/crew/memory.js';
import { commitOnBranch, mirrorSetup, type TestRepo } from './helpers/repo.js';

const { repo, tempDir, track } = mirrorSetup();
const REPO = 'acme/app';
const TOKEN = 'tok_board_secret_123456';
const ROOT = '/home/runner/work/app/app/';

interface ZipEntry {
  name: string;
  data: Uint8Array | string;
}

function makeZip(entries: ZipEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : Buffer.from(entry.data);
    const compressed = deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, compressed);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(compressed.length, 20);
    header.writeUInt32LE(raw.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += 30 + name.length + compressed.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, centralBytes, end]));
}

function reportZip(failures: string[]): Uint8Array {
  const report = {
    testResults: [
      {
        name: `${ROOT}test/suite.test.ts`,
        status: 'failed',
        assertionResults: failures.map((fullName) => ({ fullName, status: 'failed' })),
      },
    ],
  };
  return makeZip([{ name: 'report.json', data: JSON.stringify(report) }]);
}

function config(overrides: Partial<Config> = {}): Config {
  return {
    repo: REPO,
    queue: REPO,
    base: 'main',
    syncBase: false,
    node: '24',
    setup: [],
    checks: [{ name: 'unit', run: 'npm test', report: 'report.json' }],
    checkMinutes: 20,
    maxCars: 12,
    limit: 100,
    models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek-v4-pro' },
    budgetUsd: { night: 20, repair: 1 },
    ...overrides,
  };
}

function passedChecks(sha: string): CommitChecks {
  return {
    sha,
    finished: true,
    results: [{ name: 'unit', state: 'passed', failures: null, url: '' }],
    runUrl: null,
  };
}

function car(id: string, sha: string): Car {
  return { id, numbers: [Number(id)], title: `Pull request ${id}`, sha };
}

async function fileAt(t: TestRepo, sha: string, path: string): Promise<string | null> {
  const result = await t.repo.git(['show', `${sha}:${path}`], { okCodes: [0, 128] });
  return result.code === 0 ? result.stdout : null;
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200 });
}

function gateDeps(handler: (url: string) => Response | Promise<Response>): GateDeps {
  let time = 0;
  return {
    fetch: (async (input: string | URL | Request) => handler(String(input))) as typeof fetch,
    token: 'sonar_secret_token_12345',
    host: 'https://sonar.test',
    projectKey: 'acme_app',
    sleep: async (ms) => {
      time += ms;
    },
    now: () => time,
  };
}

interface HarnessOptions {
  failures?: (sha: string, runIndex: number) => Promise<string[]>;
  pending?: boolean;
  config?: Partial<Config>;
  gate?: (fake: FakeGitHub) => GateDeps | null;
  onPush?: (sha: string, branch: string) => void;
}

interface Harness {
  t: TestRepo;
  ctx: Context;
  fake: FakeGitHub;
  bareRepo: Repo;
  pushes: { branch: string; sha: string }[];
  ledgerFile: string;
  memoryFile: string;
  runDir: string;
  crashAfterPush: boolean;
  branchExists(branch: string): Promise<string | null>;
  close(): Promise<void>;
  restart(): void;
}

async function makeHarness(t: TestRepo, options: HarnessOptions = {}): Promise<Harness> {
  const root = await tempDir('first-train-board-');
  const runDir = join(root, 'run');
  await mkdir(runDir, { recursive: true });
  const ledgerFile = join(runDir, 'ledger.jsonl');
  const memoryFile = join(root, 'memory.jsonl');
  const bareDir = await tempDir('first-train-board-bare-');
  const bareRepo = openRepo(bareDir);
  await bareRepo.git(['init', '--bare', '--quiet']);

  const fake = createFakeGitHub({ writable: [REPO] });
  let currentLedger: Ledger = openLedger(ledgerFile, 'run-1');
  const treeRuns = new Map<string, number>();
  const pushes: { branch: string; sha: string }[] = [];
  const harness: Harness = {
    t,
    ctx: undefined as unknown as Context,
    fake,
    bareRepo,
    pushes,
    ledgerFile,
    memoryFile,
    runDir,
    crashAfterPush: false,
    branchExists: async (branch) => {
      const result = await bareRepo.git(['rev-parse', '--verify', `refs/heads/${branch}`], {
        okCodes: [0, 128],
      });
      return result.code === 0 ? result.stdout.trim() : null;
    },
    close: async () => {
      currentLedger.close();
    },
    restart: () => {
      currentLedger.close();
      currentLedger = openLedger(ledgerFile, 'run-1');
      harness.ctx = { ...harness.ctx, ledger: currentLedger };
    },
  };
  track(() => harness.close());

  const github: GitHub = {
    ...fake.github,
    branchSha: async (_repo, branch) => harness.branchExists(branch),
  };

  async function recordRun(sha: string): Promise<void> {
    if (options.pending === true) {
      fake.state.addRun(sha);
      return;
    }
    const tree = (await t.repo.git(['rev-parse', `${sha}^{tree}`])).stdout.trim();
    const index = (treeRuns.get(tree) ?? 0) + 1;
    treeRuns.set(tree, index);
    const failures = options.failures ? await options.failures(sha, index) : [];
    const run = fake.state.addRun(sha);
    if (failures.length === 0) {
      fake.state.finishRun(run.id, {
        conclusion: 'success',
        jobs: [{ id: 1, name: 'unit', status: 'completed', conclusion: 'success', url: 'https://example.test/job' }],
      });
      return;
    }
    fake.state.finishRun(run.id, {
      conclusion: 'failure',
      jobs: [{ id: 1, name: 'unit', status: 'completed', conclusion: 'failure', url: 'https://example.test/job' }],
      artifacts: [{ name: 'report-unit', data: reportZip(failures) }],
    });
  }

  const git: Repo = {
    dir: t.repo.dir,
    async git(args, runOptions) {
      if (args[0] !== 'push') return t.repo.git(args, runOptions);
      const spec = args[2]!;
      const sha = spec.slice(0, spec.indexOf(':'));
      const branch = spec.slice(spec.indexOf('refs/heads/') + 'refs/heads/'.length);
      await t.repo.git(['push', bareDir, spec]);
      fake.state.shas[`${REPO}:${branch}`] = sha;
      pushes.push({ branch, sha });
      await recordRun(sha);
      options.onPush?.(sha, branch);
      if (harness.crashAfterPush) {
        harness.crashAfterPush = false;
        throw new Error('simulated crash after push');
      }
      return { code: 0, stdout: '', stderr: '', timedOut: false };
    },
  };

  const gate = options.gate ? options.gate(fake) : null;
  harness.ctx = {
    config: config(options.config),
    github,
    git,
    ledger: currentLedger,
    token: TOKEN,
    runDir,
    gate,
    modelKeys: {},
    mend: (async () => {
      throw new Error('mend is not used by board tests');
    }) as unknown as Context['mend'],
    close: async () => {},
  };
  return harness;
}

async function baseRepo(): Promise<{ t: TestRepo; base: string }> {
  const t = await repo();
  await t.write('src.ts', 'export function oldName() {\n  return 1;\n}\n');
  const base = await t.commitAll('base');
  return { t, base };
}

function boardInput(baseSha: string, baseChecks: CommitChecks, cars: Car[]): BoardInput {
  return { baseSha, baseChecks, cars, repairs: [], needsPerson: [] };
}

describe('board', () => {
  it('boards a good train on the first try', async () => {
    const { t, base } = await baseRepo();
    const a = await commitOnBranch(t, base, 'a', { 'a.txt': 'a\n' }, null, 'a');
    const b = await commitOnBranch(t, base, 'b', { 'b.txt': 'b\n' }, null, 'b');
    const h = await makeHarness(t);
    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', a), car('2', b)]));

    expect(result.outcome).toBe('ready');
    expect(result.tries).toBe(1);
    expect(result.dropped).toEqual([]);
    expect(result.train?.branch).toMatch(/^first-train\/[0-9a-f]{12}$/);
    expect(h.fake.state.owned).toHaveLength(1);
    const done = h.ctx.ledger.entries().find((entry) => entry.kind === 'train.done');
    expect(done).toMatchObject({ outcome: 'ready', tries: 1, ids: ['1', '2'] });
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'train.built')).toBe(true);
  });

  it('drops a stale car and boards the rest', async () => {
    const { t, base } = await baseRepo();
    const bad = await commitOnBranch(t, base, 'bad', { 'bad.txt': 'bad\n' }, null, 'bad');
    const good = await commitOnBranch(t, base, 'good', { 'good.txt': 'good\n' }, null, 'good');
    const h = await makeHarness(t, {
      failures: async (sha) => ((await fileAt(t, sha, 'bad.txt')) !== null ? ['bad test'] : []),
    });
    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', bad), car('2', good)]));

    expect(result.outcome).toBe('ready');
    expect(result.tries).toBe(2);
    expect(result.cars.map((item) => item.id)).toEqual(['2']);
    expect(result.dropped).toHaveLength(1);
    expect(result.dropped[0]?.car.id).toBe('1');
    expect(result.dropped[0]?.why.kind).toBe('stale');
    if (result.dropped[0]?.why.kind === 'stale') {
      expect(result.dropped[0].why.failures.join(' ')).toContain('bad test');
    }
    const memory = openMemory(h.memoryFile);
    expect(memory.get(`solo:${base}:${bad}`)?.kind).toBe('solo');
  });

  it('drops the later car of a hidden pair', async () => {
    const { t, base } = await baseRepo();
    const rename = await commitOnBranch(
      t,
      base,
      'rename',
      { 'src.ts': 'export function newName() {\n  return 1;\n}\n' },
      null,
      'rename the function',
    );
    const caller = await commitOnBranch(
      t,
      base,
      'caller',
      { 'caller.ts': "import { oldName } from './src.js';\nexport const value = oldName();\n" },
      null,
      'call the old name',
    );
    const h = await makeHarness(t, {
      failures: async (sha) => {
        const src = (await fileAt(t, sha, 'src.ts')) ?? '';
        const calls = (await fileAt(t, sha, 'caller.ts')) ?? '';
        return calls.includes('oldName') && !src.includes('oldName') ? ['calls the old function'] : [];
      },
    });
    const result = await board(
      h.ctx,
      boardInput(base, passedChecks(base), [car('1', rename), car('2', caller)]),
    );

    expect(result.outcome).toBe('ready');
    expect(result.cars.map((item) => item.id)).toEqual(['1']);
    expect(result.dropped).toHaveLength(1);
    expect(result.dropped[0]?.car.id).toBe('2');
    expect(result.dropped[0]?.why.kind).toBe('hidden-pair');
    if (result.dropped[0]?.why.kind === 'hidden-pair') {
      expect(result.dropped[0].why.with).toBe('1');
      expect(result.dropped[0].why.failures.join(' ')).toContain('calls the old function');
      expect(result.dropped[0].why.runs.length).toBeGreaterThan(0);
    }
    const memory = openMemory(h.memoryFile);
    expect(memory.all().some((verdict) => verdict.kind === 'pair')).toBe(true);
  });

  it('proves again when the first run was flaky', async () => {
    const { t, base } = await baseRepo();
    const a = await commitOnBranch(t, base, 'a', { 'a.txt': 'a\n' }, null, 'a');
    const h = await makeHarness(t, {
      failures: async (_sha, runIndex) => (runIndex === 1 ? ['flaky test'] : []),
    });
    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', a)]));

    expect(result.outcome).toBe('ready');
    expect(result.flaky.join(' ')).toContain('flaky test');
    expect(h.fake.state.owned).toHaveLength(1);
    expect(h.pushes.some((push) => push.branch.startsWith('first-train/again-'))).toBe(true);
  });

  it('drops the car blamed by the quality gate', async () => {
    const { t, base } = await baseRepo();
    const bad = await commitOnBranch(t, base, 'bad', { 'src/bad.ts': 'export const bad = 1;\n' }, null, 'bad');
    const good = await commitOnBranch(t, base, 'good', { 'src/good.ts': 'export const good = 1;\n' }, null, 'good');
    const failingShas = new Set<string>();
    const h = await makeHarness(t, {
      onPush: (sha, branch) => {
        if (failingShas.size === 0 && /^first-train\/[0-9a-f]{12}$/.test(branch)) failingShas.add(sha);
      },
      gate: () =>
        gateDeps((url) => {
          if (url.includes('project_pull_requests/list')) {
            const pullRequests = h.fake.state.owned.map((owned) => ({
              key: String(owned.pull.number),
              analysisDate: '2026-01-01T00:00:00Z',
              commit: { sha: owned.pull.headSha },
              status: failingShas.has(owned.pull.headSha)
                ? { qualityGateStatus: 'ERROR', bugs: 1, vulnerabilities: 0, codeSmells: 0 }
                : { qualityGateStatus: 'OK' },
            }));
            return json({ pullRequests });
          }
          if (url.includes('project_status')) {
            return json({ projectStatus: { status: 'ERROR', conditions: [{ metricKey: 'new_bugs', status: 'ERROR' }] } });
          }
          if (url.includes('/api/issues/search')) {
            return json({
              issues: [
                {
                  rule: 'typescript:S1',
                  severity: 'MAJOR',
                  message: 'Fix the bug',
                  component: 'acme_app:src/bad.ts',
                  line: 1,
                  type: 'BUG',
                },
              ],
            });
          }
          if (url.includes('hotspots/search')) return json({ hotspots: [] });
          if (url.includes('component_tree')) return json({ components: [] });
          return new Response('not found', { status: 404 });
        }),
    });
    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', bad), car('2', good)]));

    expect(result.outcome).toBe('ready');
    expect(result.tries).toBe(2);
    expect(result.cars.map((item) => item.id)).toEqual(['2']);
    expect(result.dropped).toHaveLength(1);
    expect(result.dropped[0]?.car.id).toBe('1');
    expect(result.dropped[0]?.why.kind).toBe('gate');
    const body = h.fake.state.owned[0]?.pull.body ?? '';
    expect(body).toContain('### Left out');
    expect(body).toContain('- 1: Pull request 1. The quality gate failed');
    const facts = readFacts(h.ctx.ledger.entries(), { queue: REPO, repo: REPO });
    const markdown = renderMarkdown(facts, { headline: 'headline', text: 'text' });
    expect(markdown).toContain('## Left out');
    expect(markdown).toContain('- 1: New bugs');
    expect(markdown).toContain('Quality gate: 1');
    if (result.dropped[0]?.why.kind === 'gate') {
      expect(result.dropped[0].why.issues.join('\n')).toContain('src/bad.ts:1 MAJOR: Fix the bug');
      expect(result.dropped[0].why.reason).toContain('The quality gate failed');
    }
    const memory = openMemory(h.memoryFile);
    const verdict = memory.get(gateKey(bad));
    expect(verdict?.kind).toBe('gate');
    expect(String(verdict?.facts.reason)).toContain('The quality gate failed');
    expect(verdict?.facts.issues).toEqual(expect.arrayContaining([expect.stringContaining('Fix the bug')]));

    const second = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', bad), car('2', good)]));
    expect(second.outcome).toBe('ready');
    expect(second.cars.map((item) => item.id)).toEqual(['2']);
    expect(second.dropped[0]?.car.id).toBe('1');
    expect(second.dropped[0]?.why.kind).toBe('gate');
    if (second.dropped[0]?.why.kind === 'gate') {
      expect(second.dropped[0].why.reason).toContain('The quality gate failed');
    }
  });

  it('drops every car with copies in one step and remembers only cars that fail alone', async () => {
    const { t, base } = await baseRepo();
    const one = await commitOnBranch(t, base, 'one', { 'src/one.ts': 'export const one = 1;\n' }, null, 'one');
    const two = await commitOnBranch(t, base, 'two', { 'src/two.ts': 'export const two = 1;\n' }, null, 'two');
    const good = await commitOnBranch(t, base, 'good', { 'src/good.ts': 'export const good = 1;\n' }, null, 'good');
    const failingShas = new Set<string>();
    const h = await makeHarness(t, {
      onPush: (sha, branch) => {
        if (failingShas.size === 0 && /^first-train\/[0-9a-f]{12}$/.test(branch)) failingShas.add(sha);
      },
      gate: () =>
        gateDeps((url) => {
          if (url.includes('project_pull_requests/list')) {
            return json({
              pullRequests: h.fake.state.owned.map((owned) => ({
                key: String(owned.pull.number),
                analysisDate: '2026-01-01T00:00:00Z',
                commit: { sha: owned.pull.headSha },
                status: failingShas.has(owned.pull.headSha)
                  ? { qualityGateStatus: 'ERROR', bugs: 0, vulnerabilities: 0, codeSmells: 0 }
                  : { qualityGateStatus: 'OK' },
              })),
            });
          }
          if (url.includes('project_status')) {
            return json({
              projectStatus: {
                status: 'ERROR',
                conditions: [
                  {
                    metricKey: 'new_duplicated_lines_density',
                    status: 'ERROR',
                    actualValue: '3.48',
                    errorThreshold: '3.4',
                  },
                ],
              },
            });
          }
          if (url.includes('component_tree')) {
            const files = [
              { path: 'src/one.ts', duplicated: 600, newLines: 20000 },
              { path: 'src/two.ts', duplicated: 100, newLines: 100 },
              { path: 'src/good.ts', duplicated: 0, newLines: 50 },
            ];
            return json({
              components: files.map((file) => ({
                key: `acme_app:${file.path}`,
                path: file.path,
                measures: [
                  { metric: 'new_duplicated_lines', periods: [{ index: 1, value: String(file.duplicated) }] },
                  { metric: 'new_lines', periods: [{ index: 1, value: String(file.newLines) }] },
                ],
              })),
            });
          }
          if (url.includes('/api/issues/search')) return json({ issues: [] });
          if (url.includes('hotspots/search')) return json({ hotspots: [] });
          return new Response('not found', { status: 404 });
        }),
    });
    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', one), car('2', two), car('3', good)]));

    expect(result.outcome).toBe('ready');
    expect(result.tries).toBe(2);
    expect(result.cars.map((item) => item.id)).toEqual(['3']);
    expect(result.dropped.map((item) => item.car.id)).toEqual(['1', '2']);
    const firstWhy = result.dropped[0]?.why;
    expect(firstWhy?.kind).toBe('gate');
    if (firstWhy?.kind === 'gate') {
      expect(firstWhy.issues.join(' ')).toContain('600 of its 20000 new lines are copies');
    }
    const secondWhy = result.dropped[1]?.why;
    expect(secondWhy?.kind).toBe('gate');
    if (secondWhy?.kind === 'gate') {
      expect(secondWhy.issues.join(' ')).toContain('100 of its 100 new lines are copies');
    }
    const memory = openMemory(h.memoryFile);
    expect(memory.get(gateKey(one))).toBeNull();
    expect(memory.get(gateKey(two))?.kind).toBe('gate');
  });

  it('remembers a crowd so the same cars do not board and fail again', async () => {
    const { t, base } = await baseRepo();
    const one = await commitOnBranch(t, base, 'one', { 'one.txt': 'one\n' }, null, 'one');
    const two = await commitOnBranch(t, base, 'two', { 'two.txt': 'two\n' }, null, 'two');
    const three = await commitOnBranch(t, base, 'three', { 'three.txt': 'three\n' }, null, 'three');
    const h = await makeHarness(t, {
      failures: async (sha) => {
        const files = [
          await fileAt(t, sha, 'one.txt'),
          await fileAt(t, sha, 'two.txt'),
          await fileAt(t, sha, 'three.txt'),
        ];
        return files.every((text) => text !== null) ? ['all three together fail'] : [];
      },
    });

    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', one), car('2', two), car('3', three)]));

    expect(result.outcome).toBe('ready');
    expect(result.dropped).toHaveLength(1);
    expect(result.dropped[0]?.why.kind).toBe('crowd');
    const memory = openMemory(h.memoryFile);
    const verdict = memory.get(crowdKey([one, two, three]));
    expect(verdict?.kind).toBe('crowd');
    expect(verdict?.facts.cars).toEqual(expect.arrayContaining(['1', '2', '3']));
  });

  it('returns not-ready when the gate is pending', async () => {
    const { t, base } = await baseRepo();
    const a = await commitOnBranch(t, base, 'a', { 'a.txt': 'a\n' }, null, 'a');
    const h = await makeHarness(t, {
      gate: () => gateDeps(() => json({ pullRequests: [] })),
    });
    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', a)]));

    expect(result.outcome).toBe('not-ready');
    expect(result.dropped).toEqual([]);
    expect(result.reason.toLowerCase()).toMatch(/sonar|timeout|time/);
  });

  it('returns not-ready when the checks never finish', async () => {
    const { t, base } = await baseRepo();
    const a = await commitOnBranch(t, base, 'a', { 'a.txt': 'a\n' }, null, 'a');
    const h = await makeHarness(t, { pending: true, config: { checkMinutes: -15 } });
    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', a)]));

    expect(result.outcome).toBe('not-ready');
    expect(result.reason.toLowerCase()).toContain('did not finish');
    expect(result.train).toBeNull();
    expect(result.tries).toBe(1);
  });

  it('uses the plain title until the train is ready and then updates it', async () => {
    const { t, base } = await baseRepo();
    const a = await commitOnBranch(t, base, 'a', { 'a.txt': 'a\n' }, null, 'a');
    const h = await makeHarness(t);
    const result = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', a)]));

    expect(result.outcome).toBe('ready');
    const created = h.fake.calls.find((call) => call.method === 'createPull');
    expect((created?.args[1] as { title: string }).title).toBe('First Train: 1 pull request');
    const updates = h.fake.calls.filter((call) => call.method === 'updatePull');
    expect(updates).toHaveLength(1);
    expect((updates[0]?.args[2] as { title: string }).title).toBe(
      'First Train: 1 pull request, ready to merge',
    );
    expect(h.fake.state.owned[0]?.pull.title).toBe('First Train: 1 pull request, ready to merge');
  });

  it('keeps the last ready train open when a newer train is not ready', async () => {
    const { t, base } = await baseRepo();
    const a = await commitOnBranch(t, base, 'a', { 'a.txt': 'a\n' }, null, 'a');
    const b = await commitOnBranch(t, base, 'b', { 'b.txt': 'b\n' }, null, 'b');
    let gateOk = true;
    const h = await makeHarness(t, {
      gate: () =>
        gateDeps((url) => {
          if (url.includes('project_pull_requests/list')) {
            if (!gateOk) return json({ pullRequests: [] });
            return json({
              pullRequests: h.fake.state.owned.map((owned) => ({
                key: String(owned.pull.number),
                analysisDate: '2026-01-01T00:00:00Z',
                commit: { sha: owned.pull.headSha },
                status: { qualityGateStatus: 'OK' },
              })),
            });
          }
          return json({});
        }),
    });
    const first = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', a)]));
    expect(first.outcome).toBe('ready');
    const firstPull = h.fake.state.owned[0]!.pull;
    const firstBranch = first.train!.branch;

    gateOk = false;
    const second = await board(h.ctx, boardInput(base, passedChecks(base), [car('2', b)]));
    expect(second.outcome).toBe('not-ready');
    expect(h.fake.state.owned.map((owned) => owned.pull.number)).toEqual([firstPull.number]);
    expect(lastReady(h.ctx)?.branch).toBe(firstBranch);
    const closed = h.fake.calls.filter((call) => call.method === 'closePull').map((call) => call.args[1]);
    expect(closed).not.toContain(firstPull.number);
  });

  it('closes the last ready train when the base moved since', async () => {
    const { t, base } = await baseRepo();
    const a = await commitOnBranch(t, base, 'a', { 'a.txt': 'a\n' }, null, 'a');
    let gateOk = true;
    const h = await makeHarness(t, {
      gate: () =>
        gateDeps((url) => {
          if (url.includes('project_pull_requests/list')) {
            if (!gateOk) return json({ pullRequests: [] });
            return json({
              pullRequests: h.fake.state.owned.map((owned) => ({
                key: String(owned.pull.number),
                analysisDate: '2026-01-01T00:00:00Z',
                commit: { sha: owned.pull.headSha },
                status: { qualityGateStatus: 'OK' },
              })),
            });
          }
          return json({});
        }),
    });
    const first = await board(h.ctx, boardInput(base, passedChecks(base), [car('1', a)]));
    expect(first.outcome).toBe('ready');
    const firstPullNumber = h.fake.state.owned[0]!.pull.number;

    await t.checkout('main');
    await t.write('newbase.txt', 'new\n');
    const newBase = await t.commitAll('new base');
    const c = await commitOnBranch(t, newBase, 'c', { 'c.txt': 'c\n' }, null, 'c');
    gateOk = false;
    const second = await board(h.ctx, boardInput(newBase, passedChecks(newBase), [car('3', c)]));
    expect(second.outcome).toBe('not-ready');
    expect(h.fake.state.owned).toHaveLength(0);
    const closed = h.fake.calls.filter((call) => call.method === 'closePull').map((call) => call.args[1]);
    expect(closed).toContain(firstPullNumber);
  });

  it('creates no second branch or pull request when stopped after an outside action', async () => {
    for (const action of ['push', 'createPull', 'closePull'] as const) {
      const { t, base } = await baseRepo();
      const bad = await commitOnBranch(t, base, 'bad', { 'bad.txt': 'bad\n' }, null, 'bad');
      const good = await commitOnBranch(t, base, 'good', { 'good.txt': 'good\n' }, null, 'good');
      const h = await makeHarness(t, {
        failures: async (sha) => ((await fileAt(t, sha, 'bad.txt')) !== null ? ['bad test'] : []),
      });
      const input = boardInput(base, passedChecks(base), [car('1', bad), car('2', good)]);
      if (action === 'push') h.crashAfterPush = true;
      if (action === 'createPull') h.fake.failNext('createPull', new Error('crash after createPull'), 'after');
      if (action === 'closePull') h.fake.failNext('closePull', new Error('crash after closePull'), 'after');

      await expect(board(h.ctx, input)).rejects.toThrow();
      h.restart();
      const result = await board(h.ctx, input);
      expect(result.outcome).toBe('ready');

      const branches = h.pushes.map((push) => push.branch);
      expect(new Set(branches).size).toBe(branches.length);
      for (const branch of branches) {
        expect(await h.branchExists(branch)).not.toBeNull();
      }
      const created = h.fake.calls
        .filter((call) => call.method === 'createPull')
        .map((call) => (call.args[1] as { head: string }).head);
      expect(new Set(created).size).toBe(created.length);
      await h.close();
    }
  });
});
