import { parseArgs } from 'node:util';
import { openContext, type Context, type ContextOptions } from '../context.js';
import { fetchBase, fetchPull } from '../queue/fetch.js';
import { repairPair } from '../repair/repair-pair.js';
import { baseline } from '../train/verify.js';
import { UsageError } from './scan.js';
import { reapOrphans, stopChildren } from '../repair/orphans.js';
import { installStopGuard, parked, writeFinalReport } from './stop.js';

export interface RepairCommandIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env?: NodeJS.ProcessEnv;
  readToken?: () => Promise<string | null>;
  open?: (options: ContextOptions) => Promise<Context>;
}

interface ParsedRepairArgs {
  a: number;
  b: number;
  configFile?: string;
  runsDir?: string;
  runId?: string;
}

function parseNumber(value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value)) {
    throw new UsageError('repair needs two pull request numbers.');
  }
  return Number(value);
}

export function parseRepairArgs(args: readonly string[]): ParsedRepairArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        config: { type: 'string' },
        runs: { type: 'string' },
        run: { type: 'string' },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'could not read the options.');
  }
  if (parsed.positionals.length !== 2) {
    throw new UsageError('repair needs two pull request numbers.');
  }
  const a = parseNumber(parsed.positionals[0]);
  const b = parseNumber(parsed.positionals[1]);
  if (a === b) {
    throw new UsageError('repair needs two different pull request numbers.');
  }
  return {
    a,
    b,
    configFile: parsed.values.config as string | undefined,
    runsDir: parsed.values.runs as string | undefined,
    runId: parsed.values.run as string | undefined,
  };
}

async function repairWork(ctx: Context, parsed: ParsedRepairArgs, io: RepairCommandIo): Promise<number> {
  await reapOrphans(ctx.ledger, ctx.runDir);
  const [aPull, bPull] = await Promise.all([
    ctx.github.pullRequest(ctx.config.queue, parsed.a),
    ctx.github.pullRequest(ctx.config.queue, parsed.b),
  ]);
  if (!aPull || !bPull) {
    io.stderr(`Could not find both pull requests ${parsed.a} and ${parsed.b} in ${ctx.config.queue}.\n`);
    return 1;
  }

  io.stderr('Fetching the base branch and the two heads.\n');
  if (ctx.config.syncBase && ctx.config.repo !== ctx.config.queue) {
    await ctx.github.syncFork(ctx.config.repo, ctx.config.base);
  }
  const baseSha = await fetchBase(ctx.git, {
    repo: ctx.config.queue,
    base: ctx.config.base,
    baseRepo: ctx.config.repo,
  });
  const [aSha, bSha] = await Promise.all([fetchPull(ctx.git, parsed.a), fetchPull(ctx.git, parsed.b)]);

  const baseChecks = await baseline(ctx, baseSha);

  const outcome = await repairPair(ctx, {
    baseSha,
    baseChecks,
    a: { number: parsed.a, title: aPull.title, sha: aSha },
    b: { number: parsed.b, title: bPull.title, sha: bSha },
  });

  if (outcome.outcome === 'repaired' && outcome.proof !== null) {
    io.stdout(
      `Repaired ${parsed.a} and ${parsed.b} as ${outcome.id}. Branch ${outcome.proof.branch}. Pull request ${outcome.proof.pullUrl}\n`,
    );
    return 0;
  }
  if (outcome.outcome === 'needs-person') {
    io.stdout(`A person must decide on ${parsed.a} and ${parsed.b}: ${outcome.reason}\n`);
    return 3;
  }
  io.stderr(`Could not repair ${parsed.a} and ${parsed.b}: ${outcome.reason}\n`);
  return 1;
}

export async function runRepairCommand(args: readonly string[], io: RepairCommandIo): Promise<number> {
  const parsed = parseRepairArgs(args);
  const ctx = await (io.open ?? openContext)({
    configFile: parsed.configFile,
    runsDir: parsed.runsDir,
    runId: parsed.runId,
  });
  const guard = installStopGuard({
    abort: () => ctx.ledger.close(),
    cleanup: async () => {
      await stopChildren(ctx.runDir);
      await writeFinalReport(ctx);
      await ctx.close();
    },
  });
  try {
    const code = await repairWork(ctx, parsed, io);
    if (guard.interrupted()) return await parked();
    return code;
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
