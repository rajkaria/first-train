import type { Context } from '../context.js';
import { commitMerge } from '../git/merge.js';
import { compareChecks } from './baseline.js';
import { waitForChecks, type CheckDeps, type CommitChecks } from './checks.js';
import { couple, type Car } from './couple.js';
import type { Light, Probe } from './locate.js';
import { checksDoneKey, writeKeyed } from '../ledger/keys.js';
import { publishBranch, type PublishDeps } from './publish.js';
import { shortHash } from '../util/text.js';

export const AGAIN_DATE = '2000-01-01T00:00:00Z';
const CHECKS_SLACK_MINUTES = 15;

export function tryHash(baseSha: string, cars: readonly Car[], runId?: string): string {
  const parts = [baseSha, ...cars.map((car) => car.sha)];
  if (runId !== undefined && runId !== '') parts.push(runId);
  return shortHash(...parts);
}

export function tryBranchName(baseSha: string, cars: readonly Car[], again?: number, runId?: string): string {
  const hash = tryHash(baseSha, cars, runId);
  return again === undefined ? `first-train/try-${hash}` : `first-train/again-${again}-${hash}`;
}

export function againBranchName(baseSha: string, cars: readonly Car[], again: number, runId?: string): string {
  return `first-train/again-${again}-${tryHash(baseSha, cars, runId)}`;
}

export async function emptyOnTop(ctx: Context, sha: string, message: string): Promise<string> {
  const { stdout } = await ctx.git.git(['rev-parse', `${sha}^{tree}`]);
  const tree = stdout.trim();
  return commitMerge(ctx.git, tree, [sha], message, AGAIN_DATE, ctx.ledger.run);
}

function publishDeps(ctx: Context): PublishDeps {
  return {
    ledger: ctx.ledger,
    github: ctx.github,
    git: ctx.git,
    repo: ctx.config.repo,
    token: ctx.token,
  };
}

function checkDeps(ctx: Context): CheckDeps {
  return {
    github: ctx.github,
    repo: ctx.config.repo,
    config: ctx.config,
  };
}

function finishedFromLedger(ctx: Context, sha: string): CommitChecks | null {
  const entries = ctx.ledger.entries();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind !== 'checks.done' || entry.sha !== sha) continue;
    const checks = entry.checks as CommitChecks | undefined;
    if (checks !== undefined && checks.finished) return checks;
  }
  return null;
}

function resultFromChecks(
  baseChecks: CommitChecks,
  checks: CommitChecks,
): { light: Light; url: string; newFailures: string[] } {
  const url = checks.runUrl ?? '';
  if (!checks.finished) return { light: 'unknown', url, newFailures: [] };
  const verdict = compareChecks(baseChecks, checks);
  if (verdict.unfinished.length > 0) return { light: 'unknown', url, newFailures: [] };
  if (verdict.newFailures.length === 0) return { light: 'green', url, newFailures: [] };
  const failures = verdict.newFailures.map((failure) => failure.test ?? failure.check);
  return { light: 'red', url, newFailures: failures };
}

export function makeProbe(
  ctx: Context,
  input: { baseSha: string; baseChecks: CommitChecks; againOffset?: number },
): Probe {
  const offset = input.againOffset ?? 0;
  return async (cars, again) => {
    const runId = ctx.ledger.run;
    const coupled = await couple(ctx.git, { baseSha: input.baseSha, cars, run: runId });
    if (coupled.bumped.length > 0) {
      return { light: 'unknown', url: '', newFailures: [] };
    }
    const number = again === undefined ? undefined : again + offset;
    let sha = coupled.sha;
    if (number !== undefined) {
      sha = await emptyOnTop(ctx, coupled.sha, `First Train: probe again ${number}`);
    }
    const cached = finishedFromLedger(ctx, sha);
    if (cached !== null) return resultFromChecks(input.baseChecks, cached);

    const branch = tryBranchName(input.baseSha, cars, number, runId);
    await publishBranch(publishDeps(ctx), { branch, sha, baseSha: input.baseSha });
    const checks = await waitForChecks(checkDeps(ctx), sha, {
      timeoutMs: (ctx.config.checkMinutes + CHECKS_SLACK_MINUTES) * 60_000,
    });
    const facts = {
      sha,
      role: 'probe',
      branch,
      startedAt: checks.startedAt ?? null,
      finished: checks.finished,
      runUrl: checks.runUrl,
      checks,
    };
    writeKeyed(ctx.ledger, 'checks.done', checksDoneKey(facts), facts);
    return resultFromChecks(input.baseChecks, checks);
  };
}
