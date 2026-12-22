import type { Context } from '../context.js';
import { mapClashes } from '../queue/map.js';
import { overBudget, ensureBudgetLogged } from './budget.js';
import { dispatch } from './dispatcher.js';
import type { AskDeps, RunModel } from './ask.js';
import type { DispatcherCar, DispatcherClash, DispatcherPair } from './dispatcher.js';
import type { PairCandidate, PlanClash, PlanState, RoundCar, RoundState } from './round-model.js';
import { memoryOf } from './round-model.js';
import { carAgeDays, orderedForAgent, rankCandidates, scoreOrder, selectedRepairs } from './plan-rank.js';
import { applyRepairedPairs, existingSummaries, singleFromPull, staleOnBase, stringList } from './plan-cars.js';
import { hiddenCandidates, mergeCandidates, needsPersonFromMemory, textualCandidates } from './plan-candidates.js';
import { gaveUpIds, gateVerdict, memoryClashes, mergeClashes } from './decisions.js';

export interface PlanOptions {
  now?: () => Date;
  until?: Date;
  maxRepairsPerRound?: number;
  signal?: AbortSignal;
  run?: RunModel;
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
    if (a === undefined || b === undefined) continue;
    clashes.push({
      a: a.id,
      b: b.id,
      files: clash.files,
      ...(clash.soft === true ? { soft: true } : {}),
    });
  }
  const withBase = new Set(map.clashesWithBase.map((item) => item.number));
  return { cars: cars.filter((_, index) => !withBase.has(index + 1)), clashes };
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
  const hard = clashes.filter((clash) => clash.soft !== true);
  const dispatcherClashes: DispatcherClash[] = hard.map((clash) => ({ a: clash.a, b: clash.b, files: clash.files }));
  const dispatcherPairs: DispatcherPair[] = pairs.map((pair) => ({
    id: pair.id,
    a: String(pair.a),
    b: String(pair.b),
    files: pair.files,
  }));
  if (overBudget(ctx)) {
    ensureBudgetLogged(ctx);
    return Promise.resolve({
      order: scoreOrder(ordered, hard, ctx.config.maxCars),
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

export async function planStep(ctx: Context, options: PlanOptions, state: RoundState): Promise<RoundState> {
  const memory = memoryOf(ctx);
  const gaveUp = gaveUpIds(ctx);
  const baseSha = state.baseSha;
  const withBase = new Set(state.clashesWithBase);
  const eligible: RoundCar[] = [];
  const leftOut: PlanState['leftOut'] = [];
  for (const pull of state.ready) {
    if (withBase.has(pull.number) || staleOnBase(memory, baseSha, pull.headSha)) continue;
    const gate = gateVerdict(memory, pull.headSha);
    if (gate !== null) {
      const issues = stringList(gate.facts.issues);
      const reason = typeof gate.facts.reason === 'string' ? gate.facts.reason : '';
      leftOut.push({
        car: singleFromPull(pull),
        why: { kind: 'gate', issues, ...(reason === '' ? {} : { reason }) },
      });
      continue;
    }
    eligible.push(singleFromPull(pull));
  }
  const applied = applyRepairedPairs(memory, eligible);
  const worked = await clashCars(ctx, baseSha, applied.cars);
  const hiddenClashes = memoryClashes(memory, worked.cars);
  const clashes = mergeClashes(worked.clashes, hiddenClashes);
  const singles = eligible;
  const byId = new Map(singles.map((car) => [car.id, car]));
  const hidden = hiddenCandidates(memory, singles, applied.repairedNumbers, gaveUp);
  const textual = textualCandidates(memory, clashes, byId, applied.repairedNumbers, gaveUp);
  const candidates = rankCandidates(
    mergeCandidates(hidden, textual).filter((pair) => !gaveUp.has(pair.id)),
    clashes,
    singles,
  );
  const dispatched = await buildDispatch(ctx, options, worked.cars, clashes, candidates);
  const limit = options.maxRepairsPerRound ?? ctx.config.maxRepairsPerRound ?? 4;
  const selected = selectedRepairs(dispatched.repairs, candidates, limit);
  const existingNeedsPerson = needsPersonFromMemory(memory, singles, applied.repairedNumbers);
  const plan: PlanState = {
    singles,
    cars: worked.cars,
    repairedNumbers: [...applied.repairedNumbers],
    clashes,
    candidates,
    repairs: selected,
    order: dispatched.order,
    dispatchFrom: dispatched.from,
    dispatchWhy: dispatched.why,
    existingNeedsPerson,
    repairedSummaries: existingSummaries(worked.cars),
    leftOut,
  };
  return { ...state, plan };
}
