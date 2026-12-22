import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openContext, type Context, type ContextOptions } from '../context.js';
import { runRound } from '../crew/round.js';
import type { RoundResult } from '../crew/round-model.js';
import { startCaffeinate, type NightCommandIo } from './night.js';
import { stopChildren } from '../repair/orphans.js';
import { UsageError } from './scan.js';
import { installStopGuard, parked, writeFinalReport } from './stop.js';

export interface RideCommandIo extends NightCommandIo {
  open?: (options: ContextOptions) => Promise<Context>;
}

export interface ParsedRideArgs {
  config?: string;
  run?: string;
  runs?: string;
}

export function parseRideArgs(args: readonly string[]): ParsedRideArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        config: { type: 'string' },
        run: { type: 'string' },
        runs: { type: 'string' },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'could not read the options.');
  }
  const run = parsed.values.run as string | undefined;
  if (run !== undefined && (run.trim() === '' || run.includes('/') || run.includes('\\') || run === '..')) {
    throw new UsageError('--run needs a simple run id, without slashes.');
  }
  return {
    ...(parsed.values.config === undefined ? {} : { config: parsed.values.config as string }),
    ...(run === undefined ? {} : { run }),
    ...(parsed.values.runs === undefined ? {} : { runs: parsed.values.runs as string }),
  };
}

function short(sha: string): string {
  return sha.slice(0, 12);
}

function summaryLines(result: RoundResult): string[] {
  const lines: string[] = [];
  if (result.same) {
    lines.push('Nothing changed on the queue this round.');
  } else if (result.waiting) {
    lines.push(`The round is waiting: ${result.reason || 'the base checks did not finish.'}`);
  } else if (result.outcome === 'ready') {
    const count = result.ids.length;
    lines.push(`One train is ready with ${count} ${count === 1 ? 'car' : 'cars'}: ${result.ids.join(', ')}.`);
    if (result.branch !== '') lines.push(`Branch ${result.branch} at ${short(result.sha)}.`);
    if (result.pull > 0) lines.push(`Pull request ${result.pull} is open.`);
  } else if (result.outcome === 'not-ready') {
    lines.push(`The train is not ready: ${result.reason || 'the checks did not finish.'}`);
  } else if (result.outcome === 'empty') {
    lines.push(`The train is empty: ${result.reason || 'no car is left to board.'}`);
  } else {
    lines.push(`Round done: ${result.outcome || 'done'}.`);
  }
  if (result.repaired.length > 0) lines.push(`Repaired pairs: ${result.repaired.join(', ')}.`);
  if (result.needsPerson.length > 0) {
    lines.push(`Pairs for a person: ${result.needsPerson.map((item) => item.id).join(', ')}.`);
  }
  if (result.left > 0) lines.push(`Pairs left for later: ${result.left}.`);
  return lines;
}

export async function runRideCommand(args: readonly string[], io: RideCommandIo): Promise<number> {
  const parsed = parseRideArgs(args);
  const cwd = io.cwd ?? process.cwd();
  const configFile = parsed.config === undefined ? resolve(cwd, 'first-train.config.json') : resolve(cwd, parsed.config);
  const runsDir = parsed.runs === undefined ? resolve(cwd, 'runs') : resolve(cwd, parsed.runs);
  const ctx = await (io.open ?? openContext)({
    configFile,
    runsDir,
    ...(parsed.run === undefined ? {} : { runId: parsed.run }),
  });
  const controller = new AbortController();
  const guard = installStopGuard({
    abort: () => {
      controller.abort();
      ctx.ledger.close();
    },
    cleanup: async () => {
      await stopChildren(ctx.runDir);
      await writeFinalReport(ctx);
      await ctx.close();
    },
  });
  try {
    startCaffeinate(io);
    let result: RoundResult;
    try {
      result = await runRound(ctx, { signal: controller.signal });
    } catch (error) {
      if (guard.interrupted()) return await parked();
      throw error;
    }
    if (guard.interrupted()) return await parked();
    for (const line of summaryLines(result)) io.stdout(`${line}\n`);
    return 0;
  } catch (error) {
    if (guard.interrupted()) return await parked();
    throw error;
  } finally {
    guard.dispose();
    if (!guard.interrupted()) {
      await writeFinalReport(ctx);
      await stopChildren(ctx.runDir);
      await ctx.close();
    }
  }
}
