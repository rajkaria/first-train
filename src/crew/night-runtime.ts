import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '../context.js';
import { spendUsd } from './budget.js';
import { memoryOf } from './round-model.js';
import type { RoundResult } from './round-model.js';
import { run } from '../util/run.js';

export function stoppedBy(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export function stripKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripKeys);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/token|secret|apikey|api_key|^key$/i.test(key)) continue;
    out[key] = stripKeys(item);
  }
  return out;
}

export async function firstTrainVersion(): Promise<string> {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const text = await readFile(join(root, 'package.json'), 'utf8');
    const value = JSON.parse(text) as { version?: unknown };
    return typeof value.version === 'string' ? value.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export async function firstTrainCommit(): Promise<string | null> {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const result = await run('git', ['rev-parse', 'HEAD'], { cwd: root, timeoutMs: 5000 });
    const commit = result.stdout.trim();
    return commit === '' ? null : commit;
  } catch {
    return null;
  }
}

export async function awaitRound(
  roundPromise: Promise<RoundResult>,
  signal: AbortSignal | undefined,
): Promise<
  | { kind: 'ok'; value: RoundResult }
  | { kind: 'error'; error: unknown }
  | { kind: 'signal' }
> {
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
    const finish = (
      value:
        | { kind: 'ok'; value: RoundResult }
        | { kind: 'error'; error: unknown }
        | { kind: 'signal' },
    ): void => {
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

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function stackOf(error: unknown): string {
  return error instanceof Error && typeof error.stack === 'string' ? error.stack : '';
}

export function hideKeys(ctx: Context, text: string): string {
  const secrets = [ctx.token, ...Object.values(ctx.modelKeys), ctx.gate?.token ?? ''];
  let out = text;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 8) out = out.split(secret).join('[hidden]');
  }
  return out;
}

export function totals(ctx: Context): { usd: number; roundsTotal: number } {
  const entries = ctx.ledger.entries();
  const roundsTotal = entries.filter((entry) => entry.kind === 'round.done' || entry.kind === 'round.same').length;
  return { usd: spendUsd(ctx.ledger), roundsTotal };
}

export interface SeenProgress {
  verdicts: Set<string>;
  drops: Set<string>;
  trains: Set<string>;
}

function verdictKeys(ctx: Context): string[] {
  return memoryOf(ctx).all().map((verdict) => `${verdict.key}:${verdict.outcome}`);
}

export function progressSeen(ctx: Context): SeenProgress {
  return { verdicts: new Set(verdictKeys(ctx)), drops: new Set(), trains: new Set() };
}

function droppedIds(result: RoundResult): string[] {
  const ids: string[] = [];
  for (const item of result.dropped) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id === 'string') ids.push(record.id);
    const car = record.car;
    if (typeof car === 'object' && car !== null) {
      const id = (car as Record<string, unknown>).id;
      if (typeof id === 'string') ids.push(id);
    }
  }
  return ids;
}

export function noteProgress(ctx: Context, result: RoundResult, seen: SeenProgress): boolean {
  let progress = false;
  for (const key of verdictKeys(ctx)) {
    if (seen.verdicts.has(key)) continue;
    seen.verdicts.add(key);
    progress = true;
  }
  for (const id of droppedIds(result)) {
    if (seen.drops.has(id)) continue;
    seen.drops.add(id);
    progress = true;
  }
  if (result.outcome === 'ready' && (result.branch !== '' || result.sha !== '')) {
    const key = `${result.branch}:${result.sha}`;
    if (!seen.trains.has(key)) {
      seen.trains.add(key);
      progress = true;
    }
  }
  return progress;
}
