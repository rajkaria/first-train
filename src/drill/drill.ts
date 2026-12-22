import { existsSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChildProcess } from 'node:child_process';
import { readLedger } from '../ledger/ledger.js';
import { runChild } from './child-runner.js';
import { compareDrill, type ComparisonLine } from './compare.js';
import { OFFLINE_LINE, renderLines, verdictText, type KillRow } from './output.js';
import { openSession, runDrillRound } from './session.js';
import { setupDrill, type DrillSetup } from './setup.js';
import { openDrillRepo } from './world-git.js';
import { effectTotal, readWorld, type Hook } from './world.js';

export interface DrillOptions {
  brokenEffects?: boolean;
  keep?: boolean;
  childEntry?: string;
}

export interface DrillResult {
  ok: boolean;
  exitCode: number;
  offline: string;
  lines: string[];
  output: string;
  kills: KillRow[];
  comparisons: ComparisonLine[];
  verdict: string;
  root?: string;
}

function selectKillPoints(points: readonly string[]): string[] {
  const unique = [...new Set(points)];
  const checkpoints = unique.filter((point) => point.startsWith('checkpoint:after_superstep:'));
  const effects = unique.filter((point) => !point.startsWith('checkpoint:'));
  const chosen = new Set(checkpoints);
  const firstPush = effects.find((point) => point.startsWith('effect:push:'));
  const model =
    effects.find((point) => point.includes(':model:detective:')) ??
    effects.find((point) => point.includes(':model:'));
  const lastPull = [...effects].reverse().find((point) => point.startsWith('effect:pull:'));
  for (const extra of [firstPush, model, lastPull]) {
    if (extra !== undefined) chosen.add(extra);
  }
  for (const effect of effects) {
    if (chosen.size >= 8) break;
    chosen.add(effect);
  }
  return unique.filter((point) => chosen.has(point));
}

function resolveChildEntry(override?: string): string {
  if (override !== undefined) return override;
  const here = dirname(fileURLToPath(import.meta.url));
  const same = join(here, 'child.js');
  if (existsSync(same)) return same;
  return join(here, '..', '..', 'dist', 'drill', 'child.js');
}

function latestTrainSha(ledgerFile: string): string | null {
  try {
    const entries = readLedger(ledgerFile);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index]!;
      if (entry.kind !== 'train.done' || entry.outcome !== 'ready') continue;
      if (typeof entry.sha === 'string' && entry.sha !== '') return entry.sha;
    }
  } catch {
    return null;
  }
  return null;
}

async function treeOf(mirrorDir: string, sha: string): Promise<string | null> {
  try {
    const repo = openDrillRepo(mirrorDir);
    const { stdout } = await repo.git(['rev-parse', '--verify', `${sha}^{tree}`]);
    const tree = stdout.trim();
    return tree === '' ? null : tree;
  } catch {
    return null;
  }
}

async function runControl(setup: DrillSetup): Promise<{
  points: string[];
  tree: string | null;
  counts: import('./world.js').WorldCounts;
}> {
  const points: string[] = [];
  const hook: Hook = async (point) => {
    points.push(point);
  };
  const session = await openSession({ sideDir: setup.control.dir, hook });
  let outcome = '';
  let reason = '';
  try {
    const result = await runDrillRound(session, hook);
    outcome = result.outcome;
    reason = result.reason;
  } finally {
    await session.close();
  }
  if (outcome !== 'ready') {
    throw new Error(
      `The control round did not finish ready: ${outcome}${reason === '' ? '' : ` (${reason})`}.`,
    );
  }
  const sha = latestTrainSha(join(setup.control.runDir, 'ledger.jsonl'));
  const tree = sha === null ? null : await treeOf(setup.control.mirror, sha);
  const world = await readWorld(setup.control.worldFile);
  return { points, tree, counts: world.counts };
}

async function runKills(
  setup: DrillSetup,
  points: readonly string[],
  options: DrillOptions,
  setChild: (child: ChildProcess | null) => void,
): Promise<{ rows: KillRow[]; setup: DrillSetup }> {
  const childEntry = resolveChildEntry(options.childEntry);
  const rows: KillRow[] = [];
  for (const point of points) {
    const child = await runChild({
      childEntry,
      sideDir: setup.drill.dir,
      stopPoint: point,
      broken: options.brokenEffects === true,
      onSpawn: setChild,
    });
    if (child.timedOut) throw new Error(`The child timed out at ${point}.`);
    if (!child.stopped) {
      throw new Error(
        `The child did not stop at ${point} (exit ${String(child.exitCode)}): ${child.stderr.trim()}`,
      );
    }
    const previous = rows[rows.length - 1];
    if (previous !== undefined) previous.resumedAt = child.firstStep ?? 'finished';
    const world = await readWorld(setup.drill.worldFile);
    rows.push({
      point,
      killed: true,
      resumedAt: '',
      effects: { ...world.counts },
      effectTotal: effectTotal(world.counts),
    });
  }
  const finalChild = await runChild({
    childEntry,
    sideDir: setup.drill.dir,
    stopPoint: '',
    broken: options.brokenEffects === true,
    onSpawn: setChild,
  });
  if (finalChild.timedOut) throw new Error('The final run timed out.');
  if (finalChild.exitCode !== 0) {
    throw new Error(
      `The final run failed with code ${String(finalChild.exitCode)}: ${finalChild.stderr.trim()}`,
    );
  }
  const last = rows[rows.length - 1];
  if (last !== undefined) last.resumedAt = finalChild.firstStep ?? 'finished';
  return { rows, setup };
}

export async function runDrill(options: DrillOptions = {}): Promise<DrillResult> {
  const root = await mkdtemp(join(tmpdir(), 'first-train-drill-'));
  let activeChild: ChildProcess | null = null;
  const setChild = (child: ChildProcess | null): void => {
    activeChild = child;
  };
  const keep = options.keep === true;
  const onSigint = (): void => {
    activeChild?.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
    process.exit(130);
  };
  process.on('SIGINT', onSigint);
  try {
    const setup = await setupDrill(root);
    const control = await runControl(setup);
    const killPoints = selectKillPoints(control.points);
    if (killPoints.length < 8) {
      throw new Error(`The drill found only ${killPoints.length} kill points; it needs at least 8.`);
    }
    const { rows } = await runKills(setup, killPoints, options, setChild);
    const world = await readWorld(setup.drill.worldFile);
    const ledgerFile = join(setup.drill.runDir, 'ledger.jsonl');
    const controlLedgerFile = join(setup.control.runDir, 'ledger.jsonl');
    const sha = latestTrainSha(ledgerFile);
    const drillTree = sha === null ? null : await treeOf(setup.drill.mirror, sha);
    const comparisons = compareDrill({
      controlTree: control.tree,
      drillTree,
      controlCounts: control.counts,
      world,
      ledgerFile,
      controlLedgerFile,
    });
    const ok = comparisons.every((item) => item.ok);
    const keptRoot = keep ? root : null;
    const lines = renderLines(rows, comparisons, ok, keptRoot);
    const result: DrillResult = {
      ok,
      exitCode: ok ? 0 : 1,
      offline: OFFLINE_LINE,
      lines,
      output: `${lines.join('\n')}\n`,
      kills: rows,
      comparisons,
      verdict: verdictText(ok),
    };
    if (keep) result.root = root;
    return result;
  } finally {
    process.removeListener('SIGINT', onSigint);
    if (!keep) await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}
