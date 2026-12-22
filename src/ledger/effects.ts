import { LEDGER_CLOSED_MESSAGE, type Entry, type Ledger } from './ledger.js';

export interface Effect<T> {
  key: string;
  what: string;
  facts?: Record<string, unknown>;
  find: () => Promise<T | null>;
  act: () => Promise<T>;
}

const inFlight = new Map<string, Promise<unknown>>();

function isRetryable(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { retryable?: unknown }).retryable === true;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function findDone(ledger: Ledger, key: string): Entry | undefined {
  return ledger.entries().find((entry) => entry.kind === 'effect.done' && entry.key === key);
}

function ensureOpen(ledger: Ledger): void {
  if (ledger.closed === true) throw new Error(LEDGER_CLOSED_MESSAGE);
}

async function runEffect<T>(ledger: Ledger, e: Effect<T>): Promise<T> {
  ensureOpen(ledger);
  const done = findDone(ledger, e.key);
  if (done !== undefined) return done.result as T;

  ledger.write('effect.intent', { ...(e.facts ?? {}), key: e.key, what: e.what });

  const found = await e.find();
  ensureOpen(ledger);
  if (found !== null) {
    ledger.write('effect.done', { key: e.key, what: e.what, found: true, result: found });
    return found;
  }

  try {
    const result = await e.act();
    ledger.write('effect.done', { key: e.key, what: e.what, found: false, result });
    return result;
  } catch (err) {
    if (isRetryable(err)) {
      const after = await e.find();
      if (after !== null) {
        ledger.write('effect.done', { key: e.key, what: e.what, found: true, result: after });
        return after;
      }
    }
    ledger.write('effect.failed', { key: e.key, what: e.what, error: errorMessage(err) });
    throw err;
  }
}

export function effect<T>(ledger: Ledger, e: Effect<T>): Promise<T> {
  const key = `${ledger.file}\u0000${e.key}`;
  const existing = inFlight.get(key);
  if (existing !== undefined) return existing as Promise<T>;

  const run = runEffect(ledger, e);
  inFlight.set(key, run);
  const cleanup = () => {
    if (inFlight.get(key) === run) inFlight.delete(key);
  };
  run.then(cleanup, cleanup);
  return run;
}
