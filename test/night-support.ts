import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '../src/config.js';
import type { Context } from '../src/context.js';
import type { RunModel, AskRequest } from '../src/crew/ask.js';
import { openMirror, type Repo } from '../src/git/repo.js';
import { createFakeGitHub, type FakeGitHub } from '../src/github/fake.js';
import { openLedger, type Ledger } from '../src/ledger/ledger.js';
import type { MendInput, MendResult } from '../src/repair/mender.js';
import type { GateDeps } from '../src/sonar/gate.js';
import { commitOnBranch, type TestRepo } from './helpers/repo.js';
import { pull } from './helpers/pulls.js';

export const REPO = 'acme/app';

export interface HarnessOptions {
  config?: Partial<Config>;
  run?: RunModel;
  mend?: (input: MendInput) => Promise<MendResult>;
  scenario?: 'full' | 'code';
}

export interface NightHarness {
  ctx: Context;
  source: TestRepo;
  fake: FakeGitHub;
  mirror: Repo;
  runDir: string;
  memoryFile: string;
  ledgerFile: string;
  pushes: { branch: string; sha: string }[];
  runCalls: AskRequest[];
  mendCalls: MendInput[];
  restart(): void;
  close(): void;
  branchPushes(branch: string): number;
  pullCount(): number;
  failedGate: { value: boolean };
}

export function configOf(overrides: Partial<Config> = {}): Config {
  return {
    repo: REPO,
    queue: REPO,
    base: 'main',
    syncBase: false,
    node: '24',
    setup: [],
    checks: [{ name: 'unit', run: 'npm test' }],
    checkMinutes: 1,
    maxCars: 12,
    limit: 100,
    maxRepairsPerRound: 4,
    rescanMinutes: 20,
    models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek:v4' },
    budgetUsd: { night: 20, repair: 1 },
    ...overrides,
  };
}

function dataOf(input: string): Record<string, unknown> {
  const match = /DATA ([0-9a-f]+)\n([\s\S]*?)\nEND \1/.exec(input);
  if (match === null) return {};
  try {
    const value: unknown = JSON.parse(match[2]!);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function greedyOrder(cars: { id: string }[], clashes: { a: string; b: string }[], maxCars: number): string[] {
  const keys = new Set(clashes.map((clash) => (clash.a <= clash.b ? `${clash.a}\0${clash.b}` : `${clash.b}\0${clash.a}`)));
  const key = (a: string, b: string): string => (a <= b ? `${a}\0${b}` : `${b}\0${a}`);
  const order: string[] = [];
  for (const car of cars) {
    if (order.length >= maxCars) break;
    if (order.some((id) => keys.has(key(id, car.id)))) continue;
    order.push(car.id);
  }
  return order;
}

function dispatcherReply(request: AskRequest): string {
  const data = dataOf(request.input);
  const cars = Array.isArray(data.cars) ? (data.cars as { id: string }[]) : [];
  const clashes = Array.isArray(data.clashes) ? (data.clashes as { a: string; b: string; files: string[] }[]) : [];
  const pairs = Array.isArray(data.pairs) ? (data.pairs as { id: string }[]) : [];
  const maxCars = typeof data.maxCars === 'number' ? data.maxCars : 12;
  const maxRepairs = typeof data.maxRepairs === 'number' ? data.maxRepairs : 4;
  const order = greedyOrder(cars, clashes, maxCars);
  const repairs = pairs.slice(0, maxRepairs).map((pair) => pair.id);
  return JSON.stringify({ order, repairs, why: 'Chosen by the test dispatcher.' });
}

function defaultRun(calls: AskRequest[]): RunModel {
  return async (request) => {
    calls.push(request);
    if (request.role === 'dispatcher') {
      return { text: dispatcherReply(request), usage: { inputTokens: 100, outputTokens: 20 } };
    }
    if (request.role === 'detective') {
      return {
        text: JSON.stringify({ kind: 'neighbours', why: 'The edits touch the same lines.', proof: [] }),
        usage: { inputTokens: 100, outputTokens: 20 },
      };
    }
    return {
      text: JSON.stringify({ headline: 'A quiet night', text: 'The train is ready.' }),
      usage: { inputTokens: 10, outputTokens: 5 },
    };
  };
}

async function defaultMend(): Promise<MendResult> {
  return {
    outcome: 'edited',
    retryable: false,
    answer: 'Wrote the combined return.',
    usd: 0.05,
    seconds: 1,
    model: 'stub',
    exit: 0,
    tools: { calls: 1, successes: 1, errors: 0, denials: 0 },
  };
}

async function seeds(
  source: TestRepo,
  scenario: 'full' | 'code',
): Promise<{ base: string; pulls: ReturnType<typeof pull>[] }> {
  await source.write('src/clash.ts', 'export function value() {\n  return 1;\n}\n');
  if (scenario === 'full') {
    await source.write('src/a.ts', 'export const a = 1;\n');
    await source.write('src/b.ts', 'export const b = 1;\n');
    await source.write('CHANGELOG.md', '# Changelog\n- base\n');
  }
  const base = await source.commitAll('base');
  const specs: { number: number; name: string; files: Record<string, string>; title: string }[] = scenario === 'code' ? [
    { number: 1, name: 'one', files: { 'src/clash.ts': 'export function value() {\n  return 2;\n}\n' }, title: 'Value 2' },
    { number: 2, name: 'two', files: { 'src/clash.ts': 'export function value() {\n  return 3;\n}\n' }, title: 'Value 3' },
  ] : [
    { number: 1, name: 'one', files: { 'src/a.ts': 'export const a = 2;\n' }, title: 'Change A' },
    { number: 2, name: 'two', files: { 'src/b.ts': 'export const b = 2;\n' }, title: 'Change B' },
    { number: 3, name: 'three', files: { 'CHANGELOG.md': '# Changelog\n- base\n- Added A\n' }, title: 'Changelog A' },
    { number: 4, name: 'four', files: { 'CHANGELOG.md': '# Changelog\n- base\n- Added B\n' }, title: 'Changelog B' },
    { number: 5, name: 'five', files: { 'src/clash.ts': 'export function value() {\n  return 2;\n}\n' }, title: 'Value 2' },
    { number: 6, name: 'six', files: { 'src/clash.ts': 'export function value() {\n  return 3;\n}\n' }, title: 'Value 3' },
  ];
  const pulls = [];
  for (const spec of specs) {
    const sha = await commitOnBranch(source, base, spec.name, spec.files, null, spec.name);
    await source.repo.git(['update-ref', `refs/pull/${spec.number}/head`, sha]);
    pulls.push(pull(spec.number, { title: spec.title, headSha: sha, createdAt: `2024-01-0${spec.number}T00:00:00Z` }));
  }
  return { base, pulls };
}

function passingGate(fake: FakeGitHub, failed: { value: boolean }): GateDeps {
  const json = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200 });
  return {
    host: 'https://sonar.test',
    projectKey: 'acme_app',
    token: 'sonar-token',
    now: () => 0,
    sleep: async () => {},
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('project_pull_requests/list')) {
        if (failed.value) return json({ pullRequests: [] });
        return json({
          pullRequests: fake.state.owned.map((owned) => ({
            key: String(owned.pull.number),
            analysisDate: '2026-01-01T00:00:00Z',
            commit: { sha: owned.pull.headSha },
            status: { qualityGateStatus: 'OK' },
          })),
        });
      }
      if (url.includes('/api/issues/search')) return json({ issues: [] });
      return json({});
    }) as typeof fetch,
  };
}

function header(name: string): number {
  return name.length * 31;
}

export async function makeNightHarness(
  source: TestRepo,
  root: string,
  options: HarnessOptions = {},
): Promise<NightHarness> {
  const { base, pulls } = await seeds(source, options.scenario ?? 'full');
  const runDir = join(root, 'run');
  await mkdir(runDir, { recursive: true });
  const mirror = await openMirror(source.dir, join(root, 'mirror.git'));
  const fake = createFakeGitHub({ writable: [REPO] });
  fake.state.pulls = pulls;
  const ledgerFile = join(runDir, 'ledger.jsonl');
  let ledger: Ledger = openLedger(ledgerFile, 'run-1');
  const runCalls: AskRequest[] = [];
  const mendCalls: MendInput[] = [];
  const pushes: { branch: string; sha: string }[] = [];
  const failedGate = { value: false };
  const runStub = options.run ?? defaultRun(runCalls);
  const mendStub = async (input: MendInput): Promise<MendResult> => {
    mendCalls.push(input);
    if (options.mend !== undefined) return options.mend(input);
    await writeFile(join(input.dir, 'src', 'clash.ts'), 'export function value() {\n  return 2;\n  return 3;\n}\n');
    return defaultMend();
  };

  async function recordRun(sha: string): Promise<void> {
    const run = fake.state.addRun(sha);
    fake.state.finishRun(run.id, {
      conclusion: 'success',
      jobs: [{ id: header(sha), name: 'unit', status: 'completed', conclusion: 'success', url: 'https://example.test/job' }],
    });
  }

  const git: Repo = {
    dir: mirror.dir,
    async git(args, runOptions) {
      if (args[0] !== 'push') return mirror.git(args, runOptions);
      const spec = args[2]!;
      const sha = spec.slice(0, spec.indexOf(':'));
      const branch = spec.slice(spec.indexOf('refs/heads/') + 'refs/heads/'.length);
      fake.state.shas[`${REPO}:${branch}`] = sha;
      pushes.push({ branch, sha });
      await recordRun(sha);
      return { code: 0, stdout: '', stderr: '', timedOut: false };
    },
  };

  const harness: NightHarness = {
    ctx: undefined as unknown as Context,
    source,
    fake,
    mirror,
    runDir,
    memoryFile: join(root, 'memory.jsonl'),
    ledgerFile,
    pushes,
    runCalls,
    mendCalls,
    failedGate,
    restart() {
      ledger.close();
      ledger = openLedger(ledgerFile, 'run-1');
      harness.ctx = { ...harness.ctx, ledger };
    },
    close() {
      ledger.close();
    },
    branchPushes(branch: string) {
      return pushes.filter((push) => push.branch === branch).length;
    },
    pullCount() {
      return fake.state.owned.length;
    },
  };

  harness.ctx = {
    config: configOf(options.config),
    github: fake.github,
    git,
    ledger,
    token: 'tok_secret_value_123456',
    runDir,
    gate: passingGate(fake, failedGate),
    modelKeys: {},
    mend: (input) => mendStub(input),
    run: runStub,
    close: async () => ledger.close(),
  };
  void base;
  return harness;
}
