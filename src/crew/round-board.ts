import type { Context } from '../context.js';
import type { Entry } from '../ledger/ledger.js';
import { board } from '../train/board.js';
import type { RepairSummary } from '../train/body.js';
import { crowdGroups, memoryClashes, mergeClashes } from './decisions.js';
import { memoryOf, type BoardState, type NeedsPerson, type PlanClash, type RoundCar, type RoundState } from './round-model.js';
import { clashCars } from './round-plan.js';

function idKey(a: string, b: string): string {
  return a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

function absorbedNumbers(state: RoundState): Set<number> {
  const nums = new Set<number>();
  for (const detail of state.mend?.repaired ?? []) {
    for (const number of detail.car.numbers) nums.add(number);
  }
  return nums;
}

function currentCars(state: RoundState): RoundCar[] {
  const plan = state.plan;
  if (plan === null) return [];
  const absorbed = absorbedNumbers(state);
  const byId = new Map<string, RoundCar>();
  for (const car of plan.cars) {
    if (car.numbers.length === 1 && absorbed.has(car.numbers[0]!)) continue;
    byId.set(car.id, car);
  }
  for (const detail of state.mend?.repaired ?? []) {
    byId.set(detail.car.id, detail.car);
  }
  return [...byId.values()];
}

function preferredOrder(state: RoundState, cars: readonly RoundCar[]): Record<string, number> {
  const rank: Record<string, number> = {};
  const plan = state.plan;
  if (plan === null) return rank;
  const byNumber = new Map<number, string>();
  for (const car of cars) for (const number of car.numbers) byNumber.set(number, car.id);
  let index = 0;
  for (const id of plan.order) {
    let chosen = cars.some((car) => car.id === id) ? id : '';
    if (chosen === '') {
      const single = plan.singles.find((car) => car.id === id);
      if (single !== undefined) chosen = byNumber.get(single.numbers[0]!) ?? '';
    }
    if (chosen === '' || rank[chosen] !== undefined) continue;
    rank[chosen] = index;
    index += 1;
  }
  return rank;
}

function compareCars(a: RoundCar, b: RoundCar, rank: Record<string, number>): number {
  const ar = rank[a.id];
  const br = rank[b.id];
  if (ar !== undefined || br !== undefined) {
    if (ar === undefined) return 1;
    if (br === undefined) return -1;
    return ar - br;
  }
  if (a.approved !== b.approved) return a.approved ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.lines !== b.lines) return a.lines - b.lines;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function completesCrowd(chosen: ReadonlySet<string>, id: string, crowds: readonly (readonly string[])[]): boolean {
  return crowds.some((group) => {
    if (!group.includes(id)) return false;
    return group.every((member) => member === id || chosen.has(member));
  });
}

export function chooseTrain(
  cars: readonly RoundCar[],
  clashes: readonly PlanClash[],
  rank: Record<string, number>,
  maxCars: number,
  crowds: readonly (readonly string[])[] = [],
): RoundCar[] {
  const keys = new Set(
    clashes
      .filter((clash) => clash.soft !== true)
      .map((clash) => idKey(clash.a, clash.b)),
  );
  const chosen: RoundCar[] = [];
  const chosenIds = new Set<string>();
  for (const car of [...cars].sort((a, b) => compareCars(a, b, rank))) {
    if (chosen.length >= maxCars) break;
    if (chosen.some((item) => keys.has(idKey(item.id, car.id)))) continue;
    if (completesCrowd(chosenIds, car.id, crowds)) continue;
    chosen.push(car);
    chosenIds.add(car.id);
  }
  return chosen;
}

function repairSummaries(state: RoundState, selected: readonly RoundCar[]): RepairSummary[] {
  const wanted = new Set(selected.filter((car) => car.numbers.length > 1).map((car) => car.id));
  const out: RepairSummary[] = [];
  const seen = new Set<string>();
  for (const item of state.plan?.repairedSummaries ?? []) {
    if (!wanted.has(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  for (const detail of state.mend?.repaired ?? []) {
    if (!wanted.has(detail.id) || seen.has(detail.id)) continue;
    seen.add(detail.id);
    out.push({ id: detail.id, files: detail.files, summary: detail.summary });
  }
  return out;
}

function mergeNeedsPerson(state: RoundState): NeedsPerson[] {
  const byId = new Map<string, NeedsPerson>();
  for (const item of state.plan?.existingNeedsPerson ?? []) byId.set(item.id, item);
  for (const item of state.mend?.needsPerson ?? []) byId.set(item.id, item);
  return [...byId.values()];
}

function latestTrainDone(ctx: Context): Entry | null {
  const entries = ctx.ledger.entries();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind === 'train.done') return entry;
  }
  return null;
}

function asRoundCar(car: { id: string; numbers: number[]; title: string; sha: string }, lookup: Map<string, RoundCar>): RoundCar {
  const known = lookup.get(car.id);
  if (known !== undefined) return known;
  return { ...car, approved: false, createdAt: '', lines: 0, files: [], how: null };
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export async function boardStep(ctx: Context, state: RoundState): Promise<RoundState> {
  const plan = state.plan;
  if (plan === null || state.baseChecks === null) return state;
  const candidates = currentCars(state);
  const worked = await clashCars(ctx, state.baseSha, candidates);
  const memory = memoryOf(ctx);
  const clashes = mergeClashes(worked.clashes, memoryClashes(memory, worked.cars));
  const crowds = crowdGroups(memory, worked.cars);
  const lookup = new Map(worked.cars.map((car) => [car.id, car]));
  const rank = preferredOrder(state, worked.cars);
  const selected = chooseTrain(worked.cars, clashes, rank, ctx.config.maxCars, crowds);
  const before = ctx.ledger.entries().length;
  const boarded = await board(
    ctx,
    {
      baseSha: state.baseSha,
      baseChecks: state.baseChecks,
      cars: selected,
      repairs: repairSummaries(state, selected),
      needsPerson: mergeNeedsPerson(state),
    },
    memoryOf(ctx),
  );
  const newest = ctx.ledger.entries().slice(before).reverse().find((entry) => entry.kind === 'train.done') ?? latestTrainDone(ctx);
  const boardState: BoardState = {
    outcome: boarded.outcome,
    reason: boarded.reason,
    retryable: boarded.retryable,
    cars: boarded.cars.map((car) => asRoundCar(car, lookup)),
    dropped: boarded.dropped,
    tries: boarded.tries,
    flaky: boarded.flaky,
    branch: str(newest?.branch),
    sha: str(newest?.sha),
    pull: num(newest?.pull),
    pullUrl: str(newest?.pullUrl),
  };
  return { ...state, board: boardState };
}
