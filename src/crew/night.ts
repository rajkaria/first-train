import type { Context } from '../context.js';
import { ensureBudgetLogged, overBudget } from './budget.js';
import { acquireNightLock } from './night-lock.js';
import { reapOrphans, stopChildren } from '../repair/orphans.js';
import { ALIVE_TICK_MS, makeTracker, sleepWithAlive, timerTick } from './night-clock.js';
import type { NightOptions, NightResult } from './night-types.js';
import type { RoundResult } from './round-model.js';
import {
  firstTrainCommit,
  firstTrainVersion,
  hideKeys,
  messageOf,
  noteProgress,
  progressSeen,
  runTimedRound,
  stackOf,
  stoppedBy,
  stripKeys,
  writeNightDone,
  writeNightStopped,
  type NightCounts,
  type SeenProgress,
  type TimedRoundOutcome,
} from './night-runtime.js';

export type { NightOptions, NightResult } from './night-types.js';
export { defaultSleep } from './sleep.js';

const BACKOFF_MAX_MS = 15 * 60_000;
const BACKOFF_START_MS = 60_000;

interface RunState {
  rounds: number;
  errors: number;
  repaired: number;
  needsPerson: number;
  left: number;
  backoff: number;
  inRound: boolean;
  stopped: NightResult['stopped'];
  unfinished: boolean;
  finished: boolean;
}

type Tracker = ReturnType<typeof makeTracker>;

function countsOf(state: RunState): NightCounts {
  return {
    rounds: state.rounds,
    errors: state.errors,
    repaired: state.repaired,
    needsPerson: state.needsPerson,
    left: state.left,
  };
}

function finishNight(
  ctx: Context,
  state: RunState,
  stopped: NightResult['stopped'],
  unfinished: boolean,
): void {
  if (state.finished) return;
  state.finished = true;
  state.stopped = stopped;
  state.unfinished = unfinished;
  if (stopped === 'signal') writeNightStopped(ctx, countsOf(state), unfinished);
  else writeNightDone(ctx, stopped, countsOf(state), unfinished);
  ctx.ledger.close();
}

async function waitFor(
  ctx: Context,
  options: NightOptions,
  tracker: Tracker,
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

async function waitBetweenRounds(input: {
  ctx: Context;
  options: NightOptions;
  tracker: Tracker;
  now: () => Date;
  cutoffMs: number;
  rescanMinutes: number;
  roundStartMs: number;
  result: RoundResult;
  seen: SeenProgress;
}): Promise<boolean> {
  const { ctx, options, tracker, now, cutoffMs, rescanMinutes, roundStartMs, result, seen } = input;
  const progressed = noteProgress(ctx, result, seen);
  if (result.left > 0 && progressed && !overBudget(ctx)) return false;
  const noProgress = result.left > 0 && !progressed;
  tracker.step = 'waiting';
  const nextMs = roundStartMs + rescanMinutes * 60_000;
  const nextAt = new Date(nextMs).toISOString();
  const reason = noProgress
    ? 'The last round changed nothing'
    : result.reason || (result.same ? 'The queue did not change.' : 'Nothing is left to repair.');
  ctx.ledger.write('night.waiting', { reason, next: nextAt, nextAt, rescanMinutes });
  const wakeMs = Math.min(nextMs, Math.max(now().getTime(), cutoffMs));
  return (await waitFor(ctx, options, tracker, wakeMs - now().getTime())) === 'signal';
}

async function handleRoundError(input: {
  ctx: Context;
  options: NightOptions;
  tracker: Tracker;
  now: () => Date;
  cutoffMs: number;
  error: unknown;
  state: RunState;
}): Promise<boolean> {
  const { ctx, options, tracker, now, cutoffMs, error, state } = input;
  state.errors += 1;
  ctx.ledger.write('round.failed', {
    message: hideKeys(ctx, messageOf(error)),
    stack: hideKeys(ctx, stackOf(error)),
  });
  tracker.step = 'backoff';
  const wait = Math.min(state.backoff, Math.max(0, cutoffMs - now().getTime()));
  if ((await waitFor(ctx, options, tracker, wait)) !== 'signal') {
    state.backoff = Math.min(state.backoff * 2, BACKOFF_MAX_MS);
    return false;
  }
  finishNight(ctx, state, 'signal', false);
  return true;
}

async function applyResult(input: {
  ctx: Context;
  options: NightOptions;
  tracker: Tracker;
  now: () => Date;
  cutoffMs: number;
  rescanMinutes: number;
  roundStartMs: number;
  result: RoundResult;
  seen: SeenProgress;
  state: RunState;
}): Promise<boolean> {
  const { ctx, options, state, result } = input;
  state.backoff = BACKOFF_START_MS;
  state.left = result.left;
  state.repaired += result.repaired.length;
  state.needsPerson += result.needsPerson.length;
  if (options.stopWhenDone && result.left === 0 && result.outcome !== 'waiting') {
    finishNight(ctx, state, 'done', false);
    return true;
  }
  const signal = await waitBetweenRounds(input);
  if (signal) {
    finishNight(ctx, state, 'signal', false);
    return true;
  }
  return false;
}

async function handleOutcome(input: {
  ctx: Context;
  options: NightOptions;
  tracker: Tracker;
  now: () => Date;
  cutoffMs: number;
  rescanMinutes: number;
  roundStartMs: number;
  seen: SeenProgress;
  state: RunState;
  raced: TimedRoundOutcome;
}): Promise<boolean> {
  const { ctx, state, raced } = input;
  if (state.finished) return true;
  if (raced.kind === 'deadline') {
    finishNight(ctx, state, 'time', true);
    return true;
  }
  if (raced.kind === 'signal') {
    finishNight(ctx, state, 'signal', false);
    return true;
  }
  if (raced.kind === 'error') {
    return handleRoundError({
      ctx,
      options: input.options,
      tracker: input.tracker,
      now: input.now,
      cutoffMs: input.cutoffMs,
      error: raced.error,
      state,
    });
  }
  return applyResult({ ...input, result: raced.value });
}

function stopsBeforeRound(
  ctx: Context,
  options: NightOptions,
  now: () => Date,
  untilMs: number,
  cutoffMs: number,
  state: RunState,
): boolean {
  if (stoppedBy(options.signal)) {
    finishNight(ctx, state, 'signal', state.inRound);
    return true;
  }
  if (now().getTime() >= untilMs) {
    finishNight(ctx, state, 'time', false);
    return true;
  }
  if (state.rounds > 0 && now().getTime() >= cutoffMs) {
    finishNight(ctx, state, 'time', false);
    return true;
  }
  return false;
}

async function runOneRound(input: {
  ctx: Context;
  options: NightOptions;
  tracker: Tracker;
  now: () => Date;
  untilMs: number;
  state: RunState;
}): Promise<TimedRoundOutcome> {
  const { ctx, options, tracker, now, untilMs, state } = input;
  state.rounds += 1;
  tracker.step = 'round';
  state.inRound = true;
  const raced = await runTimedRound({
    ctx,
    options,
    now,
    untilMs,
    onStep: (step) => {
      tracker.step = step;
    },
    onDeadline: () => finishNight(ctx, state, 'time', true),
  });
  state.inRound = false;
  return raced;
}

async function runLoop(input: {
  ctx: Context;
  options: NightOptions;
  tracker: Tracker;
  now: () => Date;
  untilMs: number;
  cutoffMs: number;
  rescanMinutes: number;
  seen: SeenProgress;
  state: RunState;
}): Promise<void> {
  const { ctx, options, tracker, now, untilMs, cutoffMs, rescanMinutes, seen, state } = input;
  while (!state.finished) {
    if (stopsBeforeRound(ctx, options, now, untilMs, cutoffMs, state)) break;
    ensureBudgetLogged(ctx);
    const roundStartMs = now().getTime();
    const raced = await runOneRound({ ctx, options, tracker, now, untilMs, state });
    const stop = await handleOutcome({
      ctx,
      options,
      tracker,
      now,
      cutoffMs,
      rescanMinutes,
      roundStartMs,
      seen,
      state,
      raced,
    });
    if (stop) break;
  }
}

export async function night(ctx: Context, options: NightOptions): Promise<NightResult> {
  const now = options.now ?? (() => new Date());
  const startMs = now().getTime();
  const tracker = makeTracker(startMs);
  const release = await acquireNightLock(ctx.runDir);
  await reapOrphans(ctx.ledger, ctx.runDir);
  const timer = setInterval(() => timerTick(ctx, tracker, now), ALIVE_TICK_MS);
  const state: RunState = {
    rounds: 0,
    errors: 0,
    repaired: 0,
    needsPerson: 0,
    left: 0,
    backoff: BACKOFF_START_MS,
    inRound: false,
    stopped: 'time',
    unfinished: false,
    finished: false,
  };
  const untilMs = options.until.getTime();
  const cutoffMs = untilMs - 15 * 60_000;
  const rescanMinutes = options.rescanMinutes > 0 ? options.rescanMinutes : ctx.config.rescanMinutes ?? 20;
  const seen = progressSeen(ctx);
  const onSignal = (): void => finishNight(ctx, state, 'signal', state.inRound);
  if (options.signal !== undefined && !options.signal.aborted) {
    options.signal.addEventListener('abort', onSignal, { once: true });
  }
  try {
    await writeStart(ctx, options);
    ensureBudgetLogged(ctx);
    await runLoop({ ctx, options, tracker, now, untilMs, cutoffMs, rescanMinutes, seen, state });
    if (!state.finished) finishNight(ctx, state, 'time', false);
    return { rounds: state.rounds, stopped: state.stopped, unfinished: state.unfinished };
  } finally {
    options.signal?.removeEventListener('abort', onSignal);
    clearInterval(timer);
    await release();
    await stopChildren(ctx.runDir);
  }
}
