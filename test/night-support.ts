import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '../src/config.js';
import type { Context } from '../src/context.js';
import type { RunModel, AskRequest } from '../src/crew/ask.js';
import { configOf, REPO, seedScenario } from '../src/drill/scenario.js';
import { scriptedMend, scriptedRun, sonarGate } from '../src/drill/stubs.js';
import { openMirror, type Repo } from '../src/git/repo.js';
import { createFakeGitHub, type FakeGitHub } from '../src/github/fake.js';
import { openLedger, type Ledger } from '../src/ledger/ledger.js';
import type { MendInput, MendResult } from '../src/repair/mender.js';
import type { GateDeps } from '../src/sonar/gate.js';
import type { TestRepo } from './helpers/repo.js';

export { REPO, configOf };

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

function passingGate(fake: FakeGitHub, failed: { value: boolean }): GateDeps {
  return sonarGate({
    failed,
    analyses: () =>
      fake.state.owned.map((owned) => ({
        number: owned.pull.number,
        sha: owned.pull.headSha,
      })),
  });
}

function header(name: string): number {
  return name.length * 31;
}

export async function makeNightHarness(
  source: TestRepo,
  root: string,
  options: HarnessOptions = {},
): Promise<NightHarness> {
  const { pulls } = await seedScenario(source, options.scenario ?? 'full');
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
  const runStub =
    options.run ??
    scriptedRun((request) => {
      runCalls.push(request);
    });
  const mendStub = async (input: MendInput): Promise<MendResult> => {
    mendCalls.push(input);
    if (options.mend !== undefined) return options.mend(input);
    return scriptedMend(input);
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
  return harness;
}
