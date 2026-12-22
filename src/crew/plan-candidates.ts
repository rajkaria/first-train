import { canMergeLists } from '../repair/listmerge.js';
import { pairKey } from './memory.js';
import type { Memory } from './decisions.js';
import { stringList } from './plan-cars.js';
import type { NeedsPerson, PairCandidate, PlanClash, RoundCar } from './round-model.js';

function failureList(facts: Record<string, unknown>): string[] {
  return stringList(facts.failures);
}

export function hiddenCandidates(
  memory: Memory,
  singles: readonly RoundCar[],
  repairedNumbers: ReadonlySet<number>,
  gaveUp: ReadonlySet<string>,
): PairCandidate[] {
  const bySha = new Map<string, RoundCar>();
  for (const car of singles) {
    if (!repairedNumbers.has(car.numbers[0]!)) bySha.set(car.sha, car);
  }
  const out: PairCandidate[] = [];
  for (const verdict of memory.all()) {
    if (verdict.kind !== 'pair' || verdict.outcome !== 'hidden-pair') continue;
    const parts = verdict.key.split(':');
    if (parts.length !== 2) continue;
    const a = bySha.get(parts[0]!);
    const b = bySha.get(parts[1]!);
    if (a === undefined || b === undefined || a.id === b.id) continue;
    const low = Number(a.id) <= Number(b.id) ? a : b;
    const high = low === a ? b : a;
    const id = `${low.numbers[0]!}+${high.numbers[0]!}`;
    if (gaveUp.has(id)) continue;
    out.push({
      id,
      a: low.numbers[0]!,
      b: high.numbers[0]!,
      aTitle: low.title,
      bTitle: high.title,
      aSha: low.sha,
      bSha: high.sha,
      files: [],
      failures: failureList(verdict.facts),
      onlyLists: false,
      hidden: true,
    });
  }
  return out;
}

export function textualCandidates(
  memory: Memory,
  clashes: readonly PlanClash[],
  byId: ReadonlyMap<string, RoundCar>,
  repairedNumbers: ReadonlySet<number>,
  gaveUp: ReadonlySet<string>,
): PairCandidate[] {
  const out: PairCandidate[] = [];
  for (const clash of clashes) {
    if (clash.soft === true) continue;
    const ca = byId.get(clash.a);
    const cb = byId.get(clash.b);
    if (ca === undefined || cb === undefined) continue;
    const na = ca.numbers[0]!;
    const nb = cb.numbers[0]!;
    if (repairedNumbers.has(na) || repairedNumbers.has(nb)) continue;
    const verdict = memory.get(pairKey(ca.sha, cb.sha));
    const hidden = verdict !== null && verdict.kind === 'pair' && verdict.outcome === 'hidden-pair';
    if (verdict !== null && !hidden) continue;
    const low = na <= nb ? ca : cb;
    const high = low === ca ? cb : ca;
    const id = `${low.numbers[0]!}+${high.numbers[0]!}`;
    if (gaveUp.has(id)) continue;
    out.push({
      id,
      a: low.numbers[0]!,
      b: high.numbers[0]!,
      aTitle: low.title,
      bTitle: high.title,
      aSha: low.sha,
      bSha: high.sha,
      files: clash.files,
      failures: hidden ? failureList(verdict.facts) : [],
      onlyLists: clash.files.length > 0 && clash.files.every(canMergeLists),
      hidden,
    });
  }
  return out;
}

export function mergeCandidates(hidden: readonly PairCandidate[], textual: readonly PairCandidate[]): PairCandidate[] {
  const map = new Map<string, PairCandidate>();
  for (const item of [...hidden, ...textual]) {
    const existing = map.get(item.id);
    if (existing === undefined) {
      map.set(item.id, { ...item, files: [...item.files], failures: [...item.failures] });
      continue;
    }
    const files = item.files.length > 0 ? [...item.files] : existing.files;
    const failures = Array.from(new Set([...existing.failures, ...item.failures]));
    map.set(item.id, {
      ...existing,
      files,
      failures,
      onlyLists: files.length > 0 && files.every(canMergeLists),
      hidden: existing.hidden || item.hidden,
    });
  }
  return [...map.values()];
}

export function needsPersonFromMemory(
  memory: Memory,
  singles: readonly RoundCar[],
  repairedNumbers: ReadonlySet<number>,
): NeedsPerson[] {
  const bySha = new Map<string, RoundCar>();
  for (const car of singles) {
    if (!repairedNumbers.has(car.numbers[0]!)) bySha.set(car.sha, car);
  }
  const out: NeedsPerson[] = [];
  for (const verdict of memory.all()) {
    if (verdict.kind !== 'pair' || verdict.outcome !== 'needs-person') continue;
    const parts = verdict.key.split(':');
    if (parts.length !== 2) continue;
    const a = bySha.get(parts[0]!);
    const b = bySha.get(parts[1]!);
    if (a === undefined || b === undefined || a.id === b.id) continue;
    const low = Number(a.id) <= Number(b.id) ? a : b;
    const high = low === a ? b : a;
    const reason = typeof verdict.facts.reason === 'string' ? verdict.facts.reason : 'A person must decide on this pair.';
    const kind = typeof verdict.facts.kind === 'string' ? verdict.facts.kind : '';
    out.push({
      id: `${low.numbers[0]!}+${high.numbers[0]!}`,
      numbers: [low.numbers[0]!, high.numbers[0]!],
      title: `Repair the clash between ${low.numbers[0]} and ${high.numbers[0]}`,
      reason,
      verdict: kind,
      kind,
      crossSentence: typeof verdict.facts.crossTest === 'string' ? verdict.facts.crossTest : '',
      a: String(low.numbers[0]),
      b: String(high.numbers[0]),
      aTitle: low.title,
      bTitle: high.title,
      why: reason,
    });
  }
  return out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}
