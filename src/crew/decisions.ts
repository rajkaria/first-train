import type { Context } from '../context.js';
import { gateKey, openMemory, pairKey, type Verdict } from './memory.js';
import type { PlanClash, RoundCar } from './round-model.js';

export type Memory = ReturnType<typeof openMemory>;

function clashKey(a: string, b: string): string {
  return a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

export function runEntries(ctx: Context): readonly import('../ledger/ledger.js').Entry[] {
  const entries = ctx.ledger.entries();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index]!.kind === 'night.start') return entries.slice(index + 1);
  }
  return entries;
}

export function gaveUpIds(ctx: Context): Set<string> {
  const ids = new Set<string>();
  for (const entry of runEntries(ctx)) {
    if (entry.kind === 'repair.gave-up' && typeof entry.id === 'string') ids.add(entry.id);
  }
  return ids;
}

function hiddenPairVerdict(verdict: Verdict): boolean {
  if (verdict.kind !== 'pair') return false;
  if (verdict.outcome === 'hidden-pair') return true;
  return verdict.outcome === 'needs-person' && verdict.facts.hidden === true;
}

export function memoryClashes(memory: Memory, cars: readonly RoundCar[]): PlanClash[] {
  const bySha = new Map<string, RoundCar>();
  for (const car of cars) bySha.set(car.sha, car);
  const out: PlanClash[] = [];
  const seen = new Set<string>();
  for (const verdict of memory.all()) {
    if (!hiddenPairVerdict(verdict)) continue;
    const parts = verdict.key.split(':');
    if (parts.length !== 2) continue;
    const a = bySha.get(parts[0]!);
    const b = bySha.get(parts[1]!);
    if (a === undefined || b === undefined || a.id === b.id) continue;
    const key = clashKey(a.id, b.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ a: a.id, b: b.id, files: [] });
  }
  return out;
}

export function mergeClashes(base: readonly PlanClash[], extra: readonly PlanClash[]): PlanClash[] {
  const map = new Map<string, PlanClash>();
  for (const clash of base) {
    const key = clashKey(clash.a, clash.b);
    if (map.has(key)) continue;
    map.set(key, { a: clash.a, b: clash.b, files: [...clash.files], ...(clash.soft === true ? { soft: true } : {}) });
  }
  for (const clash of extra) {
    const key = clashKey(clash.a, clash.b);
    const existing = map.get(key);
    if (existing === undefined) {
      map.set(key, { a: clash.a, b: clash.b, files: [...clash.files] });
    } else if (existing.soft === true) {
      delete existing.soft;
    }
  }
  return [...map.values()];
}

export function crowdGroups(memory: Memory, cars: readonly RoundCar[]): string[][] {
  const bySha = new Map<string, RoundCar>();
  for (const car of cars) bySha.set(car.sha, car);
  const groups: string[][] = [];
  for (const verdict of memory.all()) {
    if (verdict.kind !== 'crowd') continue;
    const shas = Array.isArray(verdict.facts.shas)
      ? verdict.facts.shas.filter((item): item is string => typeof item === 'string')
      : [];
    if (shas.length < 2) continue;
    const ids: string[] = [];
    let complete = true;
    for (const sha of shas) {
      const car = bySha.get(sha);
      if (car === undefined) {
        complete = false;
        break;
      }
      ids.push(car.id);
    }
    const unique = [...new Set(ids)];
    if (complete && unique.length >= 2) groups.push(unique);
  }
  return groups;
}

export function gateVerdict(memory: Memory, sha: string): Verdict | null {
  const verdict = memory.get(gateKey(sha));
  return verdict !== null && verdict.kind === 'gate' ? verdict : null;
}

export function hiddenVerdictKey(shaA: string, shaB: string): string {
  return pairKey(shaA, shaB);
}
