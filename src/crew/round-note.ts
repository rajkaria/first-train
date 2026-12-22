import type { Context } from '../context.js';
import { pairKey } from './memory.js';
import { ensureBudgetLogged, overBudget, spendUsd } from './budget.js';
import { gaveUpIds, gateVerdict } from './decisions.js';
import { memoryOf, type NeedsPerson, type RoundState } from './round-model.js';

function pendingCount(ctx: Context, state: RoundState): number {
  const plan = state.plan;
  if (plan === null) return 0;
  const memory = memoryOf(ctx);
  const gaveUp = gaveUpIds(ctx);
  const repaired = new Set<number>(plan.repairedNumbers);
  for (const detail of state.mend?.repaired ?? []) {
    for (const number of detail.car.numbers) repaired.add(number);
  }
  const eligible = plan.singles.filter((car) => {
    if (repaired.has(car.numbers[0]!)) return false;
    const stale = memory.get(`solo:${state.baseSha}:${car.sha}`);
    if (stale !== null && stale.kind === 'solo') return false;
    return gateVerdict(memory, car.sha) === null;
  });
  const byNumber = new Map<number, (typeof eligible)[number]>();
  const bySha = new Map<string, (typeof eligible)[number]>();
  for (const car of eligible) {
    byNumber.set(car.numbers[0]!, car);
    bySha.set(car.sha, car);
  }
  const pending = new Set<string>();
  for (const candidate of plan.candidates) {
    if (gaveUp.has(candidate.id)) continue;
    if (!byNumber.has(candidate.a) || !byNumber.has(candidate.b)) continue;
    const verdict = memory.get(pairKey(candidate.aSha, candidate.bSha));
    if (verdict === null || (verdict.kind === 'pair' && verdict.outcome === 'hidden-pair')) {
      pending.add(candidate.id);
    }
  }
  for (const verdict of memory.all()) {
    if (verdict.kind !== 'pair' || verdict.outcome !== 'hidden-pair') continue;
    const parts = verdict.key.split(':');
    if (parts.length !== 2) continue;
    const a = bySha.get(parts[0]!);
    const b = bySha.get(parts[1]!);
    if (a === undefined || b === undefined || a.id === b.id) continue;
    const low = a.numbers[0]! <= b.numbers[0]! ? a : b;
    const high = low === a ? b : a;
    const id = `${low.numbers[0]!}+${high.numbers[0]!}`;
    if (!gaveUp.has(id)) pending.add(id);
  }
  return pending.size;
}

function mergedNeedsPerson(state: RoundState): NeedsPerson[] {
  const byId = new Map<string, NeedsPerson>();
  for (const item of state.plan?.existingNeedsPerson ?? []) byId.set(item.id, item);
  for (const item of state.mend?.needsPerson ?? []) byId.set(item.id, item);
  return [...byId.values()];
}

function finishState(ctx: Context, state: RoundState): RoundState {
  const waiting = state.waiting;
  const board = state.board;
  const needsPerson = waiting ? [] : mergedNeedsPerson(state);
  return {
    ...state,
    outcome: waiting ? 'waiting' : board?.outcome ?? state.outcome,
    reason: waiting ? state.reason : board?.reason ?? state.reason,
    retryable: waiting ? false : board?.retryable ?? false,
    branch: waiting ? '' : board?.branch ?? '',
    sha: waiting ? '' : board?.sha ?? '',
    pull: waiting ? 0 : board?.pull ?? 0,
    pullUrl: waiting ? '' : board?.pullUrl ?? '',
    ids: waiting ? [] : (board?.cars ?? []).map((car) => car.id),
    cars: waiting ? [] : board?.cars ?? [],
    dropped: waiting ? [] : [...(state.plan?.leftOut ?? []), ...(board?.dropped ?? [])],
    repaired: (state.mend?.repaired ?? []).map((detail) => detail.id),
    repairedDetails: state.mend?.repaired ?? [],
    needsPerson,
    usd: spendUsd(ctx.ledger),
    left: waiting ? 0 : pendingCount(ctx, state),
  };
}

async function writeReportSafely(ctx: Context): Promise<void> {
  try {
    const mod = await import('../report/write.js');
    const writer = (mod as { writeReport?: (context: Context, options?: { allowModel?: boolean }) => Promise<unknown> }).writeReport;
    if (typeof writer === 'function') {
      await writer(ctx, { allowModel: !overBudget(ctx) });
    }
  } catch {
    // A missing or failing report must never stop a round.
  }
}

function recordDone(ctx: Context, state: RoundState): void {
  const entries = ctx.ledger.entries();
  if (entries.some((entry) => entry.kind === 'round.done' && entry.lookSeq === state.lookSeq)) return;
  ctx.ledger.write('round.done', {
    outcome: state.outcome,
    reason: state.reason,
    retryable: state.retryable,
    baseSha: state.baseSha,
    heads: state.heads,
    branch: state.branch,
    sha: state.sha,
    pull: state.pull,
    pullUrl: state.pullUrl,
    ids: state.ids,
    cars: state.cars.map((car) => ({ id: car.id, numbers: car.numbers, title: car.title })),
    dropped: state.dropped,
    repaired: state.repaired,
    needsPerson: state.needsPerson,
    usd: state.usd,
    left: state.left,
    lookSeq: state.lookSeq,
    same: false,
  });
}

export async function noteStep(ctx: Context, state: RoundState): Promise<RoundState> {
  if (overBudget(ctx)) ensureBudgetLogged(ctx);
  const finished = finishState(ctx, state);
  recordDone(ctx, finished);
  await writeReportSafely(ctx);
  return finished;
}

export { pendingCount };
