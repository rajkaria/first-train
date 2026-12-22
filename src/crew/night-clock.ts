import type { Context } from '../context.js';
import { defaultSleep } from './sleep.js';
import type { NightOptions } from './night-types.js';

export const ALIVE_MS = 5 * 60_000;
export const ALIVE_TICK_MS = 60_000;
export const GAP_MS = 3 * 60_000;

export interface Tracker {
  step: string;
  startMs: number;
  lastAliveMs: number;
  lastTickMs: number;
}

export function makeTracker(startMs: number): Tracker {
  return { step: 'start', startMs, lastAliveMs: startMs, lastTickMs: startMs };
}

function stoppedBy(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

async function raceSleep(
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  ms: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (signal === undefined) {
    await sleep(ms).catch(() => undefined);
    return;
  }
  if (signal.aborted) return;
  let onAbort: (() => void) | undefined;
  const stopped = new Promise<void>((resolve) => {
    onAbort = () => resolve();
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([sleep(ms, signal).catch(() => undefined), stopped]);
  } finally {
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort);
  }
}

function writeAlive(ctx: Context, tracker: Tracker, nowMs: number): void {
  const memory = process.memoryUsage();
  const uptimeSeconds = Math.max(0, (nowMs - tracker.startMs) / 1000);
  tracker.lastAliveMs = nowMs;
  ctx.ledger.write('night.alive', {
    uptimeSeconds,
    uptime: uptimeSeconds,
    memoryMb: Math.round(memory.rss / 1_048_576),
    memoryBytes: memory.rss,
    step: tracker.step,
  });
}

export function maybeAlive(ctx: Context, tracker: Tracker, now: () => Date): void {
  const nowMs = now().getTime();
  if (nowMs - tracker.lastAliveMs >= ALIVE_MS) writeAlive(ctx, tracker, nowMs);
}

export function recordGap(ctx: Context, tracker: Tracker, expectedMs: number, nowMs: number): boolean {
  if (nowMs - expectedMs <= GAP_MS) return false;
  if (nowMs <= tracker.lastTickMs && tracker.lastTickMs > expectedMs) return false;
  ctx.ledger.write('night.gap', {
    from: new Date(expectedMs).toISOString(),
    to: new Date(nowMs).toISOString(),
    seconds: Math.round((nowMs - expectedMs) / 1000),
  });
  return true;
}

export function timerTick(ctx: Context, tracker: Tracker, now: () => Date): void {
  const nowMs = now().getTime();
  const expected = tracker.lastTickMs + ALIVE_TICK_MS;
  recordGap(ctx, tracker, expected, nowMs);
  tracker.lastTickMs = nowMs;
  maybeAlive(ctx, tracker, now);
}

export async function sleepWithAlive(
  ctx: Context,
  options: NightOptions,
  tracker: Tracker,
  ms: number,
): Promise<boolean> {
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? defaultSleep;
  let remaining = ms;
  while (remaining > 0) {
    if (stoppedBy(options.signal)) return false;
    const chunk = Math.min(remaining, ALIVE_MS);
    const before = now().getTime();
    await raceSleep(sleep, chunk, options.signal);
    const after = now().getTime();
    if (tracker.lastTickMs <= before) recordGap(ctx, tracker, before + chunk, after);
    tracker.lastTickMs = Math.max(tracker.lastTickMs, after);
    remaining -= chunk;
    if (stoppedBy(options.signal)) return false;
    maybeAlive(ctx, tracker, now);
  }
  return true;
}
