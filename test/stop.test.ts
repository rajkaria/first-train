import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readLedger } from '../src/ledger/ledger.js';
import { compareDrill } from '../src/drill/compare.js';
import { openSession, runDrillRound } from '../src/drill/session.js';
import { setupDrill, type DrillSetup } from '../src/drill/setup.js';
import { openDrillRepo } from '../src/drill/world-git.js';
import { readWorld } from '../src/drill/world.js';
import type { WorldCounts } from '../src/drill/world.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const childFile = join(projectRoot, 'test', 'helpers', 'stop-child.mjs');
const tsc = join(projectRoot, 'node_modules', 'typescript', 'lib', 'tsc.js');
const cleanups: Array<() => Promise<void>> = [];
let outDir = '';
let buildRoot = '';

beforeAll(async () => {
  buildRoot = await mkdtemp(join(tmpdir(), 'first-train-stop-build-'));
  await writeFile(join(buildRoot, 'package.json'), JSON.stringify({ type: 'module' }));
  await symlink(join(projectRoot, 'node_modules'), join(buildRoot, 'node_modules'));
  outDir = join(buildRoot, 'dist');
  await new Promise<void>((resolve, reject) => {
    execFile(
      process.execPath,
      [tsc, '-p', join(projectRoot, 'tsconfig.build.json'), '--outDir', outDir],
      { cwd: projectRoot },
      (error, _stdout, stderr) => {
        if (error) reject(new Error(stderr || String(error)));
        else resolve();
      },
    );
  });
}, 120_000);

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

afterAll(async () => {
  if (buildRoot !== '') await rm(buildRoot, { recursive: true, force: true });
});

interface RunOutcome {
  code: number | null;
  elapsed: number;
  stdout: string;
  stderr: string;
}

interface StartedChild {
  child: ChildProcess;
  stop: Promise<boolean>;
  done: Promise<RunOutcome>;
}

function startChild(input: {
  sideDir: string;
  stopPrefix: string;
  args: readonly string[];
}): StartedChild {
  const started = Date.now();
  const child = spawn(
    process.execPath,
    [childFile, outDir, input.sideDir, input.stopPrefix, ...input.args],
    { cwd: input.sideDir, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stdout = '';
  let stderr = '';
  let resolveStop: (seen: boolean) => void = () => undefined;
  const stop = new Promise<boolean>((resolve) => {
    resolveStop = resolve;
  });
  let stopSeen = false;
  child.stdout!.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    stdout += text;
    if (!stopSeen && stdout.includes('STOP ')) {
      stopSeen = true;
      resolveStop(true);
    }
  });
  child.stderr!.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const done = new Promise<RunOutcome>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      if (!stopSeen) resolveStop(false);
      resolve({ code, elapsed: Date.now() - started, stdout, stderr });
    });
  });
  return { child, stop, done };
}

async function runChild(input: {
  sideDir: string;
  stopPrefix?: string;
  args: readonly string[];
}): Promise<RunOutcome> {
  return startChild({
    sideDir: input.sideDir,
    stopPrefix: input.stopPrefix ?? '-',
    args: input.args,
  }).done;
}

async function treeOf(mirrorDir: string, sha: string | null): Promise<string | null> {
  if (sha === null) return null;
  const { stdout } = await openDrillRepo(mirrorDir).git(['rev-parse', '--verify', `${sha}^{tree}`]);
  const tree = stdout.trim();
  return tree === '' ? null : tree;
}

function latestTrainSha(ledgerFile: string): string | null {
  const entries = readLedger(ledgerFile);
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind !== 'train.done' || entry.outcome !== 'ready') continue;
    if (typeof entry.sha === 'string' && entry.sha !== '') return entry.sha;
  }
  return null;
}

async function runControl(setup: DrillSetup): Promise<{
  tree: string | null;
  counts: WorldCounts;
}> {
  const session = await openSession({ sideDir: setup.control.dir, hook: async () => undefined });
  try {
    return await controlFromSession(setup, session);
  } finally {
    await session.close();
  }
}

async function controlFromSession(
  setup: DrillSetup,
  session: Awaited<ReturnType<typeof openSession>>,
): Promise<{ tree: string | null; counts: WorldCounts }> {
  const result = await runDrillRound(session, async () => undefined);
  expect(result.outcome).toBe('ready');
  const sha = latestTrainSha(join(setup.control.runDir, 'ledger.jsonl'));
  const tree = await treeOf(setup.control.mirror, sha);
  const world = await readWorld(setup.control.worldFile);
  return { tree, counts: world.counts };
}

async function drillSetup(): Promise<DrillSetup> {
  const root = await mkdtemp(join(tmpdir(), 'first-train-stop-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  return setupDrill(root);
}

async function assertFinishedWithoutDuplicates(
  setup: DrillSetup,
  control: { tree: string | null; counts: WorldCounts },
): Promise<void> {
  const ledgerFile = join(setup.drill.runDir, 'ledger.jsonl');
  const entries = readLedger(ledgerFile);
  const done = entries.filter((entry) => entry.kind === 'round.done').at(-1);
  expect(done).toMatchObject({ outcome: 'ready' });
  const sha = latestTrainSha(ledgerFile);
  const drillTree = await treeOf(setup.drill.mirror, sha);
  const world = await readWorld(setup.drill.worldFile);
  const comparisons = compareDrill({
    controlTree: control.tree,
    drillTree,
    controlCounts: control.counts,
    world,
    ledgerFile,
    controlLedgerFile: join(setup.control.runDir, 'ledger.jsonl'),
  });
  for (const item of comparisons) expect(item, item.detail ?? item.name).toMatchObject({ ok: true });
}

async function assertReportCutOff(runDir: string): Promise<void> {
  for (const name of ['report.md', 'report.html']) {
    const file = join(runDir, name);
    expect(existsSync(file)).toBe(true);
    expect(await readFile(file, 'utf8')).toContain('A round was cut off before it finished.');
  }
}

describe('stopping a real night process', () => {
  it('stops on SIGTERM in the middle of a round and resumes without doing anything twice', async () => {
    const setup = await drillSetup();
    const control = await runControl(setup);
    const started = startChild({
      sideDir: setup.drill.dir,
      stopPrefix: 'effect:push:',
      args: ['--run', 'drill', '--hours', '1'],
    });
    expect(await started.stop).toBe(true);
    const began = Date.now();
    started.child.kill('SIGTERM');
    const result = await started.done;
    expect(result.code).toBe(143);
    expect(Date.now() - began).toBeLessThan(10_000);
    const ledgerFile = join(setup.drill.runDir, 'ledger.jsonl');
    const entries = readLedger(ledgerFile);
    expect(entries.at(-1)?.kind).toBe('night.stopped');
    await assertReportCutOff(setup.drill.runDir);

    const again = await runChild({
      sideDir: setup.drill.dir,
      args: ['--run', 'drill', '--hours', '1', '--stop-when-done'],
    });
    expect(again.code, again.stderr).toBe(0);
    await assertFinishedWithoutDuplicates(setup, control);
  }, 120_000);

  it('cuts a round off at the end time and resumes without doing anything twice', async () => {
    const setup = await drillSetup();
    const control = await runControl(setup);
    const started = startChild({
      sideDir: setup.drill.dir,
      stopPrefix: 'effect:model:',
      args: ['--run', 'drill', '--hours', '0.0017'],
    });
    const result = await started.done;
    expect(result.code, result.stderr).toBe(0);
    expect(result.elapsed).toBeLessThan(20_000);
    const ledgerFile = join(setup.drill.runDir, 'ledger.jsonl');
    const entries = readLedger(ledgerFile);
    const last = entries.at(-1);
    expect(last).toMatchObject({ kind: 'night.done', stopped: 'time', unfinished: true });
    await assertReportCutOff(setup.drill.runDir);

    const again = await runChild({
      sideDir: setup.drill.dir,
      args: ['--run', 'drill', '--hours', '1', '--stop-when-done'],
    });
    expect(again.code, again.stderr).toBe(0);
    await assertFinishedWithoutDuplicates(setup, control);
  }, 120_000);
});
