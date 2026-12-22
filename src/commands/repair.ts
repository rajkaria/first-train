import { parseArgs } from 'node:util';
import { openContext } from '../context.js';
import { fetchRefs, resolveSha } from '../git/repo.js';
import { repairPair } from '../repair/repair-pair.js';
import { baseline } from '../train/verify.js';
import { UsageError } from './scan.js';

export interface RepairCommandIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env?: NodeJS.ProcessEnv;
  readToken?: () => Promise<string | null>;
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

export async function runRepairCommand(args: readonly string[], io: RepairCommandIo): Promise<number> {
  const parsed = parseRepairArgs(args);
  const ctx = await openContext({
    configFile: parsed.configFile,
    runsDir: parsed.runsDir,
    runId: parsed.runId,
  });
  try {
    const { pulls } = await ctx.github.openPullRequests(ctx.config.queue, {
      base: ctx.config.base,
      limit: ctx.config.limit,
    });
    const aPull = pulls.find((pull) => pull.number === parsed.a);
    const bPull = pulls.find((pull) => pull.number === parsed.b);
    if (!aPull || !bPull) {
      io.stderr(`Could not find both pull requests ${parsed.a} and ${parsed.b} in ${ctx.config.queue}.\n`);
      return 1;
    }

    io.stderr('Fetching the base branch and the two heads.\n');
    await fetchRefs(ctx.git, [
      `refs/heads/${ctx.config.base}:refs/first-train/base`,
      `refs/pull/${parsed.a}/head:refs/first-train/pr/${parsed.a}`,
      `refs/pull/${parsed.b}/head:refs/first-train/pr/${parsed.b}`,
    ]);
    const baseSha = await resolveSha(ctx.git, 'refs/first-train/base');
    const aSha = await resolveSha(ctx.git, `refs/first-train/pr/${parsed.a}`);
    const bSha = await resolveSha(ctx.git, `refs/first-train/pr/${parsed.b}`);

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
  } finally {
    await ctx.close();
  }
}
