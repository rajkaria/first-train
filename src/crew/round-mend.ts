import type { Context } from '../context.js';
import { crossSentence, crossTest } from '../train/crosstest.js';
import { compareChecks } from '../train/baseline.js';
import { waitForChecks } from '../train/checks.js';
import { publishBranch } from '../train/publish.js';
import { repairPair, type PairResult } from '../repair/repair-pair.js';
import { investigate, type ClashKind } from './detective.js';
import { pairKey } from './memory.js';
import { runEntries } from './decisions.js';
import type { AskDeps, RunModel } from './ask.js';
import { checksDoneKey, writeKeyed } from '../ledger/keys.js';
import { ensureBudgetLogged, overBudget } from './budget.js';
import { memoryOf, howSummary, type MendEntry, type MendState, type NeedsPerson, type PairCandidate, type RepairedDetail, type RoundCar, type RoundState } from './round-model.js';

export interface MendOptions {
  now?: () => Date;
  until?: Date;
  signal?: AbortSignal;
  run?: RunModel;
}

interface WorkOutcome {
  entry: MendEntry;
  detail: RepairedDetail | null;
  needsPerson: NeedsPerson | null;
}

function plainCar(car: RoundCar): RoundCar {
  return { ...car };
}

function askDeps(ctx: Context, options: MendOptions): AskDeps {
  return {
    model: ctx.config.models.crew,
    modelKeys: ctx.modelKeys,
    ledger: ctx.ledger,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.run !== undefined ? { run: options.run } : ctx.run !== undefined ? { run: ctx.run } : {}),
  };
}

async function diffFromBase(ctx: Context, baseSha: string, sha: string): Promise<string> {
  const { stdout: base } = await ctx.git.git(['merge-base', baseSha, sha]);
  const { stdout } = await ctx.git.git(['diff', '--no-ext-diff', '--no-textconv', base.trim(), sha]);
  return stdout;
}

function needsPersonEntry(
  pair: PairCandidate,
  kind: string,
  reason: string,
  cross: string,
): NeedsPerson {
  return {
    id: pair.id,
    numbers: [pair.a, pair.b],
    title: `Repair the clash between ${pair.a} and ${pair.b}`,
    reason,
    verdict: kind,
    kind,
    crossSentence: cross,
    a: String(pair.a),
    b: String(pair.b),
    aTitle: pair.aTitle,
    bTitle: pair.bTitle,
    why: reason,
  };
}

function summaryOf(result: PairResult): string {
  return howSummary(result.how ?? null);
}

function baseEntry(pair: PairCandidate, result: PairResult, kind: string): MendEntry {
  return {
    id: pair.id,
    numbers: [pair.a, pair.b],
    title: `Repair the clash between ${pair.a} and ${pair.b}`,
    outcome: result.outcome,
    retryable: result.retryable,
    kind,
    reason: result.reason,
    how: result.how,
    car: result.car === null ? null : plainCar({ ...result.car, approved: false, createdAt: '', lines: 0, files: result.files, how: result.how }),
    branch: result.proof?.branch ?? '',
    pull: result.proof?.pull ?? 0,
    pullUrl: result.proof?.pullUrl ?? '',
    usd: result.usd,
    files: result.files,
    crossSentence: '',
    needsPerson: false,
  };
}

async function crossRun(
  ctx: Context,
  baseSha: string,
  baseChecks: NonNullable<RoundState['baseChecks']>,
): Promise<(sha: string, name: string) => Promise<{ light: 'green' | 'red' | 'unknown'; url: string; newFailures: string[] }>> {
  return async (sha, name) => {
    await publishBranch(
      { ledger: ctx.ledger, github: ctx.github, git: ctx.git, repo: ctx.config.repo, token: ctx.token },
      { branch: name, sha, baseSha },
    );
    const checks = await waitForChecks(
      { github: ctx.github, repo: ctx.config.repo, config: ctx.config },
      sha,
      { timeoutMs: (ctx.config.checkMinutes + 15) * 60_000 },
    );
    const facts = {
      sha,
      role: 'cross',
      branch: name,
      startedAt: checks.startedAt ?? null,
      finished: checks.finished,
      runUrl: checks.runUrl,
      checks,
    };
    writeKeyed(ctx.ledger, 'checks.done', checksDoneKey(facts), facts);
    if (!checks.finished) return { light: 'unknown', url: checks.runUrl ?? '', newFailures: [] };
    const verdict = compareChecks(baseChecks, checks);
    if (verdict.unfinished.length > 0) return { light: 'unknown', url: checks.runUrl ?? '', newFailures: [] };
    if (verdict.newFailures.length === 0) return { light: 'green', url: checks.runUrl ?? '', newFailures: [] };
    return {
      light: 'red',
      url: checks.runUrl ?? '',
      newFailures: verdict.newFailures.map((failure) => failure.test ?? failure.check),
    };
  };
}

async function detectiveNoRepair(
  ctx: Context,
  state: RoundState,
  pair: PairCandidate,
  kind: ClashKind,
  why: string,
): Promise<MendEntry> {
  let cross = '';
  if (kind === 'same-fix' && state.baseChecks !== null) {
    try {
      const results = await crossTest({
        repo: ctx.git,
        baseSha: state.baseSha,
        a: { number: pair.a, title: pair.aTitle, sha: pair.aSha },
        b: { number: pair.b, title: pair.bTitle, sha: pair.bSha },
        runId: ctx.ledger.run,
        run: await crossRun(ctx, state.baseSha, state.baseChecks),
      });
      cross = crossSentence(results);
    } catch (error) {
      cross = '';
      ctx.ledger.write('cross.failed', {
        id: pair.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const reason = kind === 'same-fix' ? `Both make the same fix: ${why}` : `They make opposite changes: ${why}`;
  return {
    id: pair.id,
    numbers: [pair.a, pair.b],
    title: `Repair the clash between ${pair.a} and ${pair.b}`,
    outcome: 'needs-person',
    retryable: false,
    kind,
    reason,
    how: null,
    car: null,
    branch: '',
    pull: 0,
    pullUrl: '',
    usd: 0,
    files: pair.files,
    crossSentence: cross,
    needsPerson: true,
  };
}

function storeVerdict(ctx: Context, entry: MendEntry, pair: PairCandidate): void {
  if (entry.outcome === 'failed' && entry.retryable) return;
  const memory = memoryOf(ctx);
  memory.put({
    key: pairKey(pair.aSha, pair.bSha),
    run: ctx.ledger.run,
    kind: 'pair',
    outcome: entry.outcome,
    facts: {
      outcome: entry.outcome,
      reason: entry.reason,
      kind: entry.kind,
      how: entry.how,
      car: entry.car === null ? null : { id: entry.car.id, numbers: entry.car.numbers, title: entry.car.title, sha: entry.car.sha },
      branch: entry.branch,
      pull: entry.pull,
      pullUrl: entry.pullUrl,
      usd: entry.usd,
      files: entry.files,
      crossTest: entry.crossSentence,
      hidden: pair.hidden,
    },
  });
}

function interruptionCount(ctx: Context, id: string): number {
  return runEntries(ctx).filter((entry) => entry.kind === 'repair.interrupted' && entry.id === id).length;
}

function logGaveUp(ctx: Context, id: string): void {
  if (runEntries(ctx).some((entry) => entry.kind === 'repair.gave-up' && entry.id === id)) return;
  ctx.ledger.write('repair.gave-up', { id, attempts: interruptionCount(ctx, id) });
}

async function repairOne(
  ctx: Context,
  options: MendOptions,
  state: RoundState,
  pair: PairCandidate,
): Promise<WorkOutcome | null> {
  if (options.signal?.aborted === true) return null;
  if (interruptionCount(ctx, pair.id) >= 3) {
    logGaveUp(ctx, pair.id);
    return null;
  }
  const now = options.now ?? (() => new Date());
  if (overBudget(ctx)) {
    ensureBudgetLogged(ctx);
    return null;
  }
  if (options.until !== undefined && options.until.getTime() - now().getTime() < 15 * 60_000) return null;
  let kind = pair.onlyLists ? 'lists' : '';
  if (!pair.onlyLists) {
    const deps = askDeps(ctx, options);
    const [diffA, diffB] = await Promise.all([
      diffFromBase(ctx, state.baseSha, pair.aSha),
      diffFromBase(ctx, state.baseSha, pair.bSha),
    ]);
    const investigated = await investigate(deps, {
      a: { id: String(pair.a), title: pair.aTitle, diff: diffA },
      b: { id: String(pair.b), title: pair.bTitle, diff: diffB },
      files: pair.files,
      failures: pair.failures,
    });
    kind = investigated.kind;
    if (investigated.kind === 'same-fix' || investigated.kind === 'opposite') {
      const entry = await detectiveNoRepair(ctx, state, pair, investigated.kind, investigated.why);
      storeVerdict(ctx, entry, pair);
      return {
        entry,
        detail: null,
        needsPerson: needsPersonEntry(pair, investigated.kind, entry.reason, entry.crossSentence),
      };
    }
  }
  const result = await repairPair(ctx, {
    baseSha: state.baseSha,
    baseChecks: state.baseChecks!,
    a: { number: pair.a, title: pair.aTitle, sha: pair.aSha },
    b: { number: pair.b, title: pair.bTitle, sha: pair.bSha },
    ...(pair.failures.length > 0 ? { failures: pair.failures } : {}),
  });
  const resultKind = result.kind ?? (kind || 'unclear');
  const entry = baseEntry(pair, result, resultKind);
  if (result.outcome === 'repaired' && result.car !== null) {
    entry.kind = result.kind ?? (kind || 'lists');
    storeVerdict(ctx, entry, pair);
    const detail: RepairedDetail = {
      id: pair.id,
      car: entry.car!,
      summary: summaryOf(result),
      files: result.files,
      how: result.how,
    };
    return { entry, detail, needsPerson: null };
  }
  if (result.outcome === 'failed' && result.retryable && interruptionCount(ctx, pair.id) >= 3) {
    logGaveUp(ctx, pair.id);
  }
  storeVerdict(ctx, entry, pair);
  if (result.outcome === 'needs-person') {
    entry.needsPerson = true;
    const person = needsPersonEntry(pair, resultKind, result.reason, '');
    return { entry, detail: null, needsPerson: person };
  }
  return { entry, detail: null, needsPerson: null };
}

function combine(
  results: (WorkOutcome | null)[],
): MendState {
  const entries: MendEntry[] = [];
  const repaired: RepairedDetail[] = [];
  const needsPerson: NeedsPerson[] = [];
  for (const item of results) {
    if (item === null) continue;
    entries.push(item.entry);
    if (item.detail !== null) repaired.push(item.detail);
    if (item.needsPerson !== null) needsPerson.push(item.needsPerson);
  }
  return { results: entries, repaired, needsPerson };
}

export async function mendStep(
  ctx: Context,
  options: MendOptions,
  state: RoundState,
): Promise<RoundState> {
  const plan = state.plan;
  if (plan === null || state.baseChecks === null) return state;
  const limit = ctx.config.maxRepairsPerRound ?? 4;
  const pairs = plan.repairs.slice(0, limit);
  const results = new Array<WorkOutcome | null>(pairs.length).fill(null);
  let next = 0;
  let failure: unknown;
  async function worker(): Promise<void> {
    while (failure === undefined && next < pairs.length) {
      const index = next;
      next += 1;
      try {
        results[index] = await repairOne(ctx, options, state, pairs[index]!);
      } catch (error) {
        failure = error;
        throw error;
      }
    }
  }
  const workers = Array.from({ length: Math.min(2, pairs.length) }, () => worker());
  await Promise.all(workers);
  const mend = combine(results);
  return { ...state, mend };
}

export { detectiveNoRepair };
