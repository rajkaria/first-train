import { closeSync, existsSync, ftruncateSync, fsyncSync, openSync, readFileSync, writeSync } from 'node:fs';
import { byText, shortHash } from '../util/text.js';

export interface Verdict {
  key: string;
  at: string;
  run: string;
  kind: 'pair' | 'solo' | 'cross' | 'train' | 'gate' | 'crowd';
  outcome: string;
  facts: Record<string, unknown>;
}

export function pairKey(shaA: string, shaB: string): string {
  return shaA <= shaB ? `${shaA}:${shaB}` : `${shaB}:${shaA}`;
}

export function gateKey(sha: string): string {
  return `gate:${sha}`;
}

export function crowdKey(shas: readonly string[]): string {
  return `crowd:${shortHash(...[...shas].sort(byText))}`;
}

function isVerdict(value: unknown): value is Verdict {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.key !== 'string' || typeof record.at !== 'string') return false;
  if (typeof record.run !== 'string' || typeof record.outcome !== 'string') return false;
  if (
    record.kind !== 'pair' &&
    record.kind !== 'solo' &&
    record.kind !== 'cross' &&
    record.kind !== 'train' &&
    record.kind !== 'gate' &&
    record.kind !== 'crowd'
  ) {
    return false;
  }
  return typeof record.facts === 'object' && record.facts !== null && !Array.isArray(record.facts);
}

export function openMemory(file: string): {
  get(key: string): Verdict | null;
  put(v: Omit<Verdict, 'at'>): void;
  all(): Verdict[];
} {
  const verdicts = new Map<string, Verdict>();
  let validLength = 0;
  let needsTrim = false;

  if (existsSync(file)) {
    const data = readFileSync(file);
    let pos = 0;
    while (pos < data.length) {
      const next = data.indexOf(0x0a, pos);
      if (next === -1) break;
      const line = data.subarray(pos, next).toString('utf8');
      pos = next + 1;
      validLength = pos;
      if (line.trim() === '') continue;
      try {
        const parsed: unknown = JSON.parse(line);
        if (isVerdict(parsed)) verdicts.set(parsed.key, parsed);
      } catch {
        // Ignore a broken line instead of losing the rest of the file.
      }
    }
    if (pos < data.length) needsTrim = true;
  }

  function put(v: Omit<Verdict, 'at'>): void {
    if (needsTrim) {
      const fd = openSync(file, 'r+');
      try {
        ftruncateSync(fd, validLength);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      needsTrim = false;
    }
    const full: Verdict = { ...v, at: new Date().toISOString() };
    const line = `${JSON.stringify(full)}\n`;
    const fd = openSync(file, 'a');
    try {
      writeSync(fd, line);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    verdicts.set(full.key, full);
  }

  return {
    get: (key) => verdicts.get(key) ?? null,
    put,
    all: () => [...verdicts.values()],
  };
}
