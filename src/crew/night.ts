import type { Context } from '../context.js';
import { ensureBudgetLogged, overBudget } from './budget.js';
import { acquireNightLock } from './night-lock.js';
import { reapOrphans, stopChildren } from '../repair/orphans.js';
import { runRound } from './round.js';
import { ALIVE_TICK_MS, makeTracker, sleepWithAlive, timerTick } from './night-clock.js';
import type { NightOptions, NightResult } from './night-types.js';
import {
  awaitRound,
  firstTrainCommit,
  firstTrainVersion,
  hideKeys,
  messageOf,
  noteProgress,
  progressSeen,
  stackOf,
  stoppedBy,
  stripKeys,
  totals,
} from './night-runtime.js';

export type { NightOptions, NightResult } from './night-types.js';
export { defaultSleep } from './sleep.js';

const BACKOFF_MAX_MS = 15 * 60_000;
const BACKOFF_START_MS = 60_000;

async function waitFor(
  ctx: Context,
  options: NightOptions,
  tracker: ReturnType<typeof makeTracker>,
  wait: number,
): Promise<'ok' | 'signal'> {
  if (wait <= 0) return 'ok';
  const ok = await sleepWithAlive(ctx, options, tracker, wait);
  return ok ? 'ok' : 'signal';
}

async function writeStart(ctx: Context, options: NightOptions): Promise<void> {
  const previousStarts = ctx.ledger.entries().filter((entry) => entry.kind === 'night.start').length;
  ctx.ledger.write('night.start', {
    until: options.until.toISOString(),
    config: stripKeys(ctx.config),
    version: await firstTrainVersion(),
    commit: await firstTrainCommit(),
    platform: process.platform,
    arch: process.arch,
    restart: previousStarts > 0,
    restarts: previousStarts,
  });
}

async function backoff(
  ctx: Context,
  options: NightOptions,
  tracker: ReturnType<typeof makeTracker>,
  backoffMs: number,
  cutoffMs: number,
  now: () => Date,
): Promise<'ok' | 'signal'> {
  const wait = Math.min(backoffMs, Math.max(0, cutoffMs - now().getTime()));
  return waitFor(ctx, options, tracker, wait);
}

export async function night(ctx: Context, options: NightOptions): Promise<NightResult> {
  const now = options.now ?? (() => new Date());
  const startMs = now().getTime();
  const tracker = makeTracker(startMs);
  const release = await acquireNightLock(ctx.runDir);
  await reapOrphans(ctx.ledger, ctx.runDir);
  const timer = setInterval(() => timerTick(ctx, tracker, now), ALIVE_TICK_MS);
  let rounds = 0;
  let failedRounds = 0;
  let stopped: NightResult['stopped'] = 'time';
  let backoffMs = BACKOFF_START_MS;
  let lastLeft = 0;
  let repairedTotal = 0;
  let needsPersonTotal = 0;
  const untilMs = options.until.getTime();
  const cutoffMs = untilMs - 15 * 60_000;
  const rescanMinutes = options.rescanMinutes > 0 ? options.rescanMinutes : ctx.config.rescanMinutes ?? 20;
  const seen = progressSeen(ctx);
  try {
    await writeStart(ctx, options);
    ensureBudgetLogged(ctx);
    while (true) {
      if (stoppedBy(options.signal)) {
        stopped = 'signal';
        break;
      }
      if (now().getTime() >= cutoffMs) {
        stopped = 'time';
        break;
      }
      ensureBudgetLogged(ctx);
      const roundStartMs = now().getTime();
      rounds += 1;
      tracker.step = 'round';
      const raced = await awaitRound(
        runRound(ctx, {
          now,
          until: options.until,
          maxRepairsPerRound: ctx.config.maxRepairsPerRound ?? 4,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
          onStep: (step) => {
            tracker.step = step;
          },
        }),
        options.signal,
      );
      if (raced.kind === 'signal') {
        stopped = 'signal';
        break;
      }
      if (raced.kind === 'error') {
        if (stoppedBy(options.signal)) {
          stopped = 'signal';
          break;
        }
        failedRounds += 1;
        ctx.ledger.write('round.failed', {
          message: hideKeys(ctx, messageOf(raced.error)),
          stack: hideKeys(ctx, stackOf(raced.error)),
        });
        tracker.step = 'backoff';
        if ((await backoff(ctx, options, tracker, backoffMs, cutoffMs, now)) === 'signal') {
          stopped = 'signal';
          break;
        }
        backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
        continue;
      }
      const result = raced.value;
      backoffMs = BACKOFF_START_MS;
      lastLeft = result.left;
      repairedTotal += result.repaired.length;
      needsPersonTotal += result.needsPerson.length;
      if (options.stopWhenDone && result.left === 0 && result.outcome !== 'waiting') {
        stopped = 'done';
        break;
      }
      const progressed = noteProgress(ctx, result, seen);
      if (result.left > 0 && progressed && !overBudget(ctx)) continue;
      const noProgress = result.left > 0 && !progressed;
      tracker.step = 'waiting';
      const nextMs = roundStartMs + rescanMinutes * 60_000;
      const nextAt = new Date(nextMs).toISOString();
      const reason = noProgress
        ? 'The last round changed nothing'
        : result.reason || (result.same ? 'The queue did not change.' : 'Nothing is left to repair.');
      ctx.ledger.write('night.waiting', {
        reason,
        next: nextAt,
        nextAt,
        rescanMinutes,
      });
      const wakeMs = Math.min(nextMs, cutoffMs);
      if ((await waitFor(ctx, options, tracker, wakeMs - now().getTime())) === 'signal') {
        stopped = 'signal';
        break;
      }
    }
    const sums = totals(ctx);
    if (stopped === 'signal') {
      ctx.ledger.write('night.stopped', {
        reason: 'signal',
        rounds,
        roundsTotal: sums.roundsTotal,
        usd: sums.usd,
        repaired: repairedTotal,
        needsPerson: needsPersonTotal,
        errors: failedRounds,
        left: lastLeft,
      });
    } else {
      ctx.ledger.write('night.done', {
        stopped,
        rounds,
        roundsTotal: sums.roundsTotal,
        usd: sums.usd,
        repaired: repairedTotal,
        needsPerson: needsPersonTotal,
        errors: failedRounds,
        left: lastLeft,
      });
    }
    return { rounds, stopped };
  } finally {
    clearInterval(timer);
    await stopChildren(ctx.runDir);
    await release();
  }
}
