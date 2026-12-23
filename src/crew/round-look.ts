import type { Context } from '../context.js';
import { shortHash } from '../util/text.js';
import { fetchBase, fetchPull } from '../queue/fetch.js';
import { mapClashes } from '../queue/map.js';
import { sortQueue } from '../queue/scout.js';
import { selectTrain } from '../queue/select.js';
import { filterWorkflowChanges } from '../queue/workflows.js';
import type { PullRequest } from '../types.js';
import { emptyState, type RoundSnapshot, type RoundState } from './round-model.js';

export interface LookOptions {
  now?: () => Date;
  previous?: RoundSnapshot | null;
}

function sameHeads(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => b[key] === a[key]);
}

function headsOf(pulls: readonly PullRequest[]): Record<string, string> {
  const heads: Record<string, string> = {};
  for (const pull of pulls) heads[String(pull.number)] = pull.headSha;
  return heads;
}

async function fetchReady(ctx: Context, pulls: readonly PullRequest[]): Promise<{
  fetched: PullRequest[];
  failed: { number: number; reason: string }[];
}> {
  const fetched: PullRequest[] = [];
  const failed: { number: number; reason: string }[] = [];
  for (const pull of pulls) {
    try {
      const sha = await fetchPull(ctx.git, pull.number);
      fetched.push({ ...pull, headSha: sha });
    } catch {
      failed.push({ number: pull.number, reason: 'could not be fetched' });
    }
  }
  fetched.sort((a, b) => a.number - b.number);
  failed.sort((a, b) => a.number - b.number);
  return { fetched, failed };
}

async function holdShas(ctx: Context, baseSha: string, pulls: readonly PullRequest[]): Promise<void> {
  const hash = shortHash(baseSha, ...pulls.map((pull) => `${pull.number}:${pull.headSha}`));
  const baseRef = `refs/first-train/hold/${hash}/base`;
  await ctx.git.git(['update-ref', baseRef, baseSha]);
  for (const pull of pulls) {
    const ref = `refs/first-train/hold/${hash}/pr/${pull.number}`;
    await ctx.git.git(['update-ref', ref, pull.headSha]);
  }
}

function lookNumbers(
  open: number,
  read: number,
  ready: readonly PullRequest[],
  notReady: readonly { number: number; reason: string }[],
  clashesWithBase: readonly number[],
  pairsTested: number,
  clashes: number,
  train: number,
): Record<string, number> {
  return {
    open,
    read,
    ready: ready.length,
    notReady: notReady.length,
    clashesWithBase: clashesWithBase.length,
    pairsTested,
    clashes,
    train,
  };
}

export async function lookStep(
  ctx: Context,
  options: LookOptions,
): Promise<RoundState> {
  const now = options.now ?? (() => new Date());
  const base = ctx.config.base;
  if (ctx.config.syncBase === true && ctx.config.repo !== ctx.config.queue) {
    await ctx.github.syncFork(ctx.config.repo, base);
  }
  const { total, pulls } = await ctx.github.openPullRequests(ctx.config.queue, {
    base,
    limit: ctx.config.limit,
  });
  const split = sortQueue(pulls, base);
  const baseSha = await fetchBase(ctx.git, {
    repo: ctx.config.queue,
    base,
    baseRepo: ctx.config.repo,
  });
  const { fetched, failed } = await fetchReady(ctx, split.ready);
  const checked = await filterWorkflowChanges(ctx.git, baseSha, fetched);
  const ready = checked.ready;
  await holdShas(ctx, baseSha, ready);
  const titles = new Map(pulls.map((pull) => [pull.number, pull.title]));
  const notReady = [...split.notReady, ...failed, ...checked.blocked]
    .map((item) => ({ ...item, title: titles.get(item.number) ?? '' }))
    .sort((a, b) => a.number - b.number);
  const map = await mapClashes({
    repo: ctx.git,
    baseSha,
    cars: ready.map((pull) => ({ number: pull.number, sha: pull.headSha })),
    concurrency: 4,
    runId: ctx.ledger.run,
  });
  const withBase = new Set(map.clashesWithBase.map((item) => item.number));
  const candidates = ready.filter((pull) => !withBase.has(pull.number));
  const train = selectTrain(candidates, map.clashes, ctx.config.maxCars);
  const heads = headsOf(ready);
  const clashesWithBase = map.clashesWithBase.map((item) => item.number);
  const numbers = lookNumbers(
    total,
    pulls.length,
    ready,
    notReady,
    clashesWithBase,
    map.pairsTested,
    map.clashes.length,
    train.length,
  );
  const scannedAt = now().toISOString();
  const entry = ctx.ledger.write('round.looked', {
    repo: ctx.config.queue,
    base,
    baseSha,
    scannedAt,
    heads,
    open: total,
    read: pulls.length,
    ready: ready.length,
    pulls: ready.map((pull) => ({
      number: pull.number,
      title: pull.title,
      author: pull.author,
      headSha: pull.headSha,
    })),
    notReady,
    clashesWithBase,
    pairsTested: map.pairsTested,
    clashes: map.clashes,
    train,
    numbers,
  });
  const same =
    options.previous != null &&
    options.previous.outcome !== 'waiting' &&
    options.previous.left === 0 &&
    options.previous.baseSha === baseSha &&
    sameHeads(options.previous.heads, heads);
  if (same) {
    ctx.ledger.write('round.same', { baseSha, heads, numbers });
  }
  return {
    ...emptyState(),
    baseSha,
    base,
    scannedAt,
    heads,
    open: total,
    read: pulls.length,
    ready,
    notReady,
    clashesWithBase,
    pairsTested: map.pairsTested,
    clashes: map.clashes,
    train,
    same,
    outcome: same ? 'same' : '',
    reason: same ? 'The queue did not change.' : '',
    lookSeq: entry.seq,
  };
}
