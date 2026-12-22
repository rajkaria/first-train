import type { PairCandidate, PlanClash, RoundCar } from './round-model.js';
import { byText } from '../util/text.js';

interface CandidateScore {
  item: PairCandidate;
  onlyEachOther: boolean;
  approved: number;
  oldest: string;
}

function adjacency(clashes: readonly PlanClash[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const add = (a: string, b: string): void => {
    const set = map.get(a) ?? new Set<string>();
    set.add(b);
    map.set(a, set);
  };
  for (const clash of clashes) {
    if (clash.soft === true) continue;
    add(clash.a, clash.b);
    add(clash.b, clash.a);
  }
  return map;
}

function scoreCandidate(
  item: PairCandidate,
  graph: ReadonlyMap<string, Set<string>>,
  byNumber: ReadonlyMap<number, RoundCar>,
): CandidateScore {
  const a = String(item.a);
  const b = String(item.b);
  const na = graph.get(a);
  const nb = graph.get(b);
  const isolated = item.hidden
    ? (na?.size ?? 0) === 0 && (nb?.size ?? 0) === 0
    : na?.size === 1 && nb?.size === 1 && na.has(b) === true && nb.has(a) === true;
  const ca = byNumber.get(item.a);
  const cb = byNumber.get(item.b);
  const approved = (ca?.approved === true ? 1 : 0) + (cb?.approved === true ? 1 : 0);
  const dates = [ca?.createdAt ?? '9999', cb?.createdAt ?? '9999'].sort(byText);
  return { item, onlyEachOther: isolated, approved, oldest: dates[0] ?? '9999' };
}

function compareScores(a: CandidateScore, b: CandidateScore): number {
  if (a.onlyEachOther !== b.onlyEachOther) return a.onlyEachOther ? -1 : 1;
  if (a.item.onlyLists !== b.item.onlyLists) return a.item.onlyLists ? -1 : 1;
  if (a.item.files.length !== b.item.files.length) return a.item.files.length - b.item.files.length;
  if (a.approved !== b.approved) return b.approved - a.approved;
  if (a.oldest !== b.oldest) return a.oldest < b.oldest ? -1 : 1;
  return a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0;
}

export function rankCandidates(
  candidates: readonly PairCandidate[],
  clashes: readonly PlanClash[],
  singles: readonly RoundCar[],
): PairCandidate[] {
  const graph = adjacency(clashes);
  const byNumber = new Map<number, RoundCar>();
  for (const car of singles) byNumber.set(car.numbers[0]!, car);
  return candidates
    .map((item) => scoreCandidate(item, graph, byNumber))
    .sort(compareScores)
    .map((score) => score.item);
}

export function carAgeDays(car: RoundCar, now: Date): number {
  const created = Date.parse(car.createdAt);
  if (!Number.isFinite(created)) return 0;
  return Math.max(0, Math.floor((now.getTime() - created) / 86_400_000));
}

export function orderedForAgent(cars: readonly RoundCar[]): RoundCar[] {
  return [...cars].sort((a, b) => {
    if (a.approved !== b.approved) return a.approved ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    if (a.lines !== b.lines) return a.lines - b.lines;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function idPairKey(a: string, b: string): string {
  return a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

export function scoreOrder(cars: readonly RoundCar[], clashes: readonly PlanClash[], maxCars: number): string[] {
  const keys = new Set(
    clashes
      .filter((clash) => clash.soft !== true)
      .map((clash) => idPairKey(clash.a, clash.b)),
  );
  const order: string[] = [];
  for (const car of cars) {
    if (order.length >= Math.max(0, maxCars)) break;
    if (order.some((id) => keys.has(idPairKey(id, car.id)))) continue;
    order.push(car.id);
  }
  return order;
}

export function selectedRepairs(
  ids: readonly string[],
  candidates: readonly PairCandidate[],
  limit: number,
): PairCandidate[] {
  const byId = new Map(candidates.map((pair) => [pair.id, pair]));
  const validCount = new Set(ids.filter((id) => byId.has(id))).size;
  const maxSlots = Math.min(limit, validCount);
  const used = new Set<number>();
  const taken = new Set<string>();
  const out: PairCandidate[] = [];
  const tryAdd = (pair: PairCandidate): boolean => {
    if (out.length >= maxSlots || taken.has(pair.id)) return false;
    if (used.has(pair.a) || used.has(pair.b)) return false;
    out.push(pair);
    taken.add(pair.id);
    used.add(pair.a);
    used.add(pair.b);
    return true;
  };
  for (const id of ids) {
    const pair = byId.get(id);
    if (pair !== undefined) tryAdd(pair);
  }
  for (const pair of candidates) {
    if (out.length >= maxSlots) break;
    tryAdd(pair);
  }
  return out;
}
