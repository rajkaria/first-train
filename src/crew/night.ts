import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '../context.js';
import { ensureBudgetLogged, overBudget, spendUsd } from './budget.js';
import { acquireNightLock } from './night-lock.js';
import { runRound } from './round.js';
import type { RoundResult } from './round-model.js';
import { run } from '../util/run.js';

export interface NightOptions {
  until: Date;
  rescanMinutes: number;
  stopWhenDone?: boolean;
  signal?: AbortSignal;
  now?: () => Date;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface NightResult {
  rounds: number;
  stopped: 'time' | 'signal' | 'done';
}

const ALIVE_MS = 5 * 60_000;
const BACKOFF_MAX_MS = 15 * 60_000;
const BACKOFF_START_MS = 60_000;

interface Tracker {
  step: string;
  startMs: number;
  lastAliveMs: number;
}

function stoppedBy(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      reject(new Error('The night was stopped.'));
    };
    if (signal?.aborted === true) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
  });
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

function maybeAlive(ctx: Context, tracker: Tracker, now: () => Date): void {
  const nowMs = now().getTime();
  if (nowMs - tracker.lastAliveMs >= ALIVE_MS) writeAlive(ctx, tracker, nowMs);
}

async function sleepWithAlive(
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
    await raceSleep(sleep, chunk, options.signal);
    remaining -= chunk;
    if (stoppedBy(options.signal)) return false;
    maybeAlive(ctx, tracker, now);
  }
  return true;
}

function stripKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripKeys);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/token|secret|apikey|api_key|^key$/i.test(key)) continue;
    out[key] = stripKeys(item);
  }
  return out;
}

async function firstTrainVersion(): Promise<string> {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const text = await readFile(join(root, 'package.json'), 'utf8');
    const value = JSON.parse(text) as { version?: unknown };
    return typeof value.version === 'string' ? value.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

async function firstTrainCommit(): Promise<string | null> {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const result = await run('git', ['rev-parse', 'HEAD'], { cwd: root, timeoutMs: 5000 });
    const commit = result.stdout.trim();
    return commit === '' ? null : commit;
  } catch {
    return null;
  }
}

async function awaitRound(
  roundPromise: Promise<RoundResult>,
  signal: AbortSignal | undefined,
): Promise<{ kind: 'ok'; value: RoundResult } | { kind: 'error'; error: unknown } | { kind: 'signal' }> {
  if (signal === undefined) {
    try {
      return { kind: 'ok', value: await roundPromise };
    } catch (error) {
      return { kind: 'error', error };
    }
  }
  if (signal.aborted) return { kind: 'signal' };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { kind: 'ok'; value: RoundResult } | { kind: 'error'; error: unknown } | { kind: 'signal' }): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = (): void => finish({ kind: 'signal' });
    signal.addEventListener('abort', onAbort, { once: true });
    roundPromise.then(
      (value) => finish({ kind: 'ok', value }),
      (error) => finish({ kind: 'error', error }),
    );
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stackOf(error: unknown): string {
  return error instanceof Error && typeof error.stack === 'string' ? error.stack : '';
}

function hideKeys(ctx: Context, text: string): string {
  const secrets = [ctx.token, ...Object.values(ctx.modelKeys), ctx.gate?.token ?? ''];
  let out = text;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 8) out = out.split(secret).join('[hidden]');
  }
  return out;
}

function totals(ctx: Context): { usd: number; roundsTotal: number } {
  const entries = ctx.ledger.entries();
  const roundsTotal = entries.filter((entry) => entry.kind === 'round.done' || entry.kind === 'round.same').length;
  return { usd: spendUsd(ctx.ledger), roundsTotal };
}

export async function night(ctx: Context, options: NightOptions): Promise<NightResult> {
  const now = options.now ?? (() => new Date());
  const startMs = now().getTime();
  const tracker: Tracker = { step: 'start', startMs, lastAliveMs: startMs };
  const release = await acquireNightLock(ctx.runDir);
  const timer = setInterval(() => maybeAlive(ctx, tracker, now), 60_000);
  timer.unref?.();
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
  try {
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
        const wait = Math.min(backoffMs, Math.max(0, cutoffMs - now().getTime()));
        if (wait > 0) {
          const ok = await sleepWithAlive(ctx, options, tracker, wait);
          if (!ok) {
            stopped = 'signal';
            break;
          }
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
      if (result.left > 0 && !overBudget(ctx)) continue;
      tracker.step = 'waiting';
      const nextMs = roundStartMs + rescanMinutes * 60_000;
      const nextAt = new Date(nextMs).toISOString();
      const reason = result.reason || (result.same ? 'The queue did not change.' : 'Nothing is left to repair.');
      ctx.ledger.write('night.waiting', {
        reason,
        next: nextAt,
        nextAt,
        rescanMinutes,
      });
      const wakeMs = Math.min(nextMs, cutoffMs);
      const waitMs = wakeMs - now().getTime();
      if (waitMs > 0) {
        const ok = await sleepWithAlive(ctx, options, tracker, waitMs);
        if (!ok) {
          stopped = 'signal';
          break;
        }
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
    await release();
  }
}

