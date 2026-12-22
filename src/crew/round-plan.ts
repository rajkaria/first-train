import type { Context } from '../context.js';
import { mapClashes } from '../queue/map.js';
import { canMergeLists } from '../repair/listmerge.js';
import { pairKey } from './memory.js';
import { overBudget, ensureBudgetLogged } from './budget.js';
import { dispatch } from './dispatcher.js';
import type { AskDeps, RunModel } from './ask.js';
import type { DispatcherCar, DispatcherClash, DispatcherPair } from './dispatcher.js';
import { memoryOf, howSummary, type NeedsPerson, type PairCandidate, type PlanClash, type PlanState, type RoundCar, type RoundState } from './round-model.js';
import type { RepairSummary } from '../train/body.js';

export interface PlanOptions {
  now?: () => Date;
  until?: Date;
  maxRepairsPerRound?: number;
  signal?: AbortSignal;
  run?: RunModel;
}

type Memory = ReturnType<typeof memoryOf>;

function singleFromPull(pull: RoundState['ready'][number]): RoundCar {
  return {
    id: String(pull.number),
    numbers: [pull.number],
    title: pull.title,
    sha: pull.headSha,
    approved: pull.approved,
    createdAt: pull.createdAt,
    lines: pull.additions + pull.deletions,
    files: [],
    how: null,
  };
}

function staleOnBase(memory: Memory, baseSha: string, sha: string): boolean {
  const verdict = memory.get(`solo:${baseSha}:${sha}`);
  return verdict !== null && verdict.kind === 'solo';
}

function numberList(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) return fallback;
  const nums = value.filter((item): item is number => typeof item === 'number' && Number.isInteger(item));
  return nums.length > 0 ? nums : fallback;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function pairCarFromMemory(
  facts: Record<string, unknown>,
  fallback: { a: RoundCar; b: RoundCar },
): RoundCar | null {
  const raw = facts.car;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const car = raw as Record<string, unknown>;
  const sha = typeof car.sha === 'string' ? car.sha : '';
  if (sha === '') return null;
  const numbers = numberList(car.numbers, [fallback.a.numbers[0]!, fallback.b.numbers[0]!]).sort((x, y) => x - y);
  const sources = [fallback.a, fallback.b];
  const approved = sources.every((item) => item.approved);
  const createdAt = sources.map((item) => item.createdAt).sort()[0] ?? '';
  const lines = sources.reduce((sum, item) => sum + item.lines, 0);
  const id = typeof car.id === 'string' && car.id !== '' ? car.id : numbers.join('+');
  return {
    id,
    numbers,
    title: typeof car.title === 'string' && car.title !== '' ? car.title : `Repair the clash between ${numbers.join(' and ')}`,
    sha,
    approved,
    createdAt,
    lines,
    files: stringList(facts.files),
    how: typeof facts.how === 'string' ? facts.how : null,
  };
}

function applyRepairedPairs(
  memory: Memory,
  singles: readonly RoundCar[],
): { cars: RoundCar[]; repairedNumbers: Set<number> } {
  const used = new Set<number>();
  const pairCars: RoundCar[] = [];
  for (let i = 0; i < singles.length; i += 1) {
    for (let j = i + 1; j < singles.length; j += 1) {
      const a = singles[i]!;
      const b = singles[j]!;
      const verdict = memory.get(pairKey(a.sha, b.sha));
      if (verdict === null || verdict.kind !== 'pair' || verdict.outcome !== 'repaired') continue;
      const na = a.numbers[0]!;
      const nb = b.numbers[0]!;
      if (used.has(na) || used.has(nb)) continue;
      const car = pairCarFromMemory(verdict.facts, { a, b });
      if (car === null) continue;
      for (const number of car.numbers) used.add(number);
      used.add(na);
      used.add(nb);
      pairCars.push(car);
    }
  }
  const kept = singles.filter((car) => !used.has(car.numbers[0]!));
  return { cars: [...kept, ...pairCars], repairedNumbers: used };
}

export async function clashCars(
  ctx: Context,
  baseSha: string,
  cars: readonly RoundCar[],
): Promise<{ cars: RoundCar[]; clashes: PlanClash[] }> {
  if (cars.length === 0) return { cars: [], clashes: [] };
  const map = await mapClashes({
    repo: ctx.git,
    baseSha,
    cars: cars.map((car, index) => ({ number: index + 1, sha: car.sha })),
    concurrency: 4,
  });
  const clashes: PlanClash[] = [];
  for (const clash of map.clashes) {
    const a = cars[clash.a - 1];
    const b = cars[clash.b - 1];
    if (a !== undefined && b !== undefined) clashes.push({ a: a.id, b: b.id, files: clash.files });
  }
  const withBase = new Set(map.clashesWithBase.map((item) => item.number));
  return { cars: cars.filter((_, index) => !withBase.has(index + 1)), clashes };
}

function failureList(facts: Record<string, unknown>): string[] {
  return stringList(facts.failures);
}

function hiddenCandidates(
  memory: Memory,
  singles: readonly RoundCar[],
  repairedNumbers: ReadonlySet<number>,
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
    out.push({
      id: `${low.numbers[0]!}+${high.numbers[0]!}`,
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

function textualCandidates(
  memory: Memory,
  clashes: readonly PlanClash[],
  byId: ReadonlyMap<string, RoundCar>,
  repairedNumbers: ReadonlySet<number>,
): PairCandidate[] {
  const out: PairCandidate[] = [];
  for (const clash of clashes) {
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
    out.push({
      id: `${low.numbers[0]!}+${high.numbers[0]!}`,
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

function mergeCandidates(hidden: readonly PairCandidate[], textual: readonly PairCandidate[]): PairCandidate[] {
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
  const dates = [ca?.createdAt ?? '9999', cb?.createdAt ?? '9999'].sort();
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

function rankCandidates(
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

function needsPersonFromMemory(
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

function carAgeDays(car: RoundCar, now: Date): number {
  const created = Date.parse(car.createdAt);
  if (!Number.isFinite(created)) return 0;
  return Math.max(0, Math.floor((now.getTime() - created) / 86_400_000));
}

function orderedForAgent(cars: readonly RoundCar[]): RoundCar[] {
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

function scoreOrder(cars: readonly RoundCar[], clashes: readonly PlanClash[], maxCars: number): string[] {
  const keys = new Set(clashes.map((clash) => idPairKey(clash.a, clash.b)));
  const order: string[] = [];
  for (const car of cars) {
    if (order.length >= Math.max(0, maxCars)) break;
    if (order.some((id) => keys.has(idPairKey(id, car.id)))) continue;
    order.push(car.id);
  }
  return order;
}

function buildDispatch(
  ctx: Context,
  options: PlanOptions,
  cars: readonly RoundCar[],
  clashes: readonly PlanClash[],
  pairs: readonly PairCandidate[],
): Promise<{ order: string[]; repairs: string[]; why: string; from: string }> {
  const now = options.now ?? (() => new Date());
  const nearUntil = options.until !== undefined && options.until.getTime() - now().getTime() < 15 * 60_000;
  const allowed = overBudget(ctx) || nearUntil ? 0 : (options.maxRepairsPerRound ?? ctx.config.maxRepairsPerRound ?? 4);
  const ordered = orderedForAgent(cars);
  const dispatcherCars: DispatcherCar[] = ordered.map((car) => ({
    id: car.id,
    title: car.title,
    ageDays: carAgeDays(car, now()),
    lines: car.lines,
    approved: car.approved,
  }));
  const dispatcherClashes: DispatcherClash[] = clashes.map((clash) => ({ a: clash.a, b: clash.b, files: clash.files }));
  const dispatcherPairs: DispatcherPair[] = pairs.map((pair) => ({
    id: pair.id,
    a: String(pair.a),
    b: String(pair.b),
    files: pair.files,
  }));
  if (overBudget(ctx)) {
    ensureBudgetLogged(ctx);
    return Promise.resolve({
      order: scoreOrder(ordered, clashes, ctx.config.maxCars),
      repairs: [],
      why: 'The model budget for the night is used up.',
      from: 'score',
    });
  }
  const deps: AskDeps = {
    model: ctx.config.models.crew,
    modelKeys: ctx.modelKeys,
    ledger: ctx.ledger,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.run !== undefined ? { run: options.run } : ctx.run !== undefined ? { run: ctx.run } : {}),
  };
  return dispatch(deps, {
    cars: dispatcherCars,
    clashes: dispatcherClashes,
    pairs: dispatcherPairs,
    maxCars: ctx.config.maxCars,
    maxRepairs: allowed,
  }).then((result) => ({ ...result }));
}

function selectedRepairs(
  ids: readonly string[],
  candidates: readonly PairCandidate[],
  limit: number,
): PairCandidate[] {
  const byId = new Map(candidates.map((pair) => [pair.id, pair]));
  const out: PairCandidate[] = [];
  for (const id of ids) {
    const pair = byId.get(id);
    if (pair === undefined || out.length >= limit) continue;
    out.push(pair);
  }
  return out;
}

function existingSummaries(cars: readonly RoundCar[]): RepairSummary[] {
  return cars
    .filter((car) => car.numbers.length > 1)
    .map((car) => ({ id: car.id, files: car.files, summary: howSummary(car.how) }));
}

export async function planStep(
  ctx: Context,
  options: PlanOptions,
  state: RoundState,
): Promise<RoundState> {
  const memory = memoryOf(ctx);
  const baseSha = state.baseSha;
  const withBase = new Set(state.clashesWithBase);
  const eligible = state.ready
    .filter((pull) => !withBase.has(pull.number) && !staleOnBase(memory, baseSha, pull.headSha))
    .map(singleFromPull);
  const applied = applyRepairedPairs(memory, eligible);
  const worked = await clashCars(ctx, baseSha, applied.cars);
  const singles = eligible;
  const byId = new Map(singles.map((car) => [car.id, car]));
  const hidden = hiddenCandidates(memory, singles, applied.repairedNumbers);
  const textual = textualCandidates(memory, worked.clashes, byId, applied.repairedNumbers);
  const candidates = rankCandidates(mergeCandidates(hidden, textual), worked.clashes, singles);
  const dispatched = await buildDispatch(ctx, options, worked.cars, worked.clashes, candidates);
  const limit = options.maxRepairsPerRound ?? ctx.config.maxRepairsPerRound ?? 4;
  const selected = selectedRepairs(dispatched.repairs, candidates, limit);
  const existingNeedsPerson = needsPersonFromMemory(memory, singles, applied.repairedNumbers);
  const plan: PlanState = {
    singles,
    cars: worked.cars,
    repairedNumbers: [...applied.repairedNumbers],
    clashes: worked.clashes,
    candidates,
    repairs: selected,
    order: dispatched.order,
    dispatchFrom: dispatched.from,
    dispatchWhy: dispatched.why,
    existingNeedsPerson,
    repairedSummaries: existingSummaries(worked.cars),
  };
  return { ...state, plan };
}
