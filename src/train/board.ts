import { join } from 'node:path';
import type { Context } from '../context.js';
import type { Entry } from '../ledger/ledger.js';
import { trainBuiltKey, writeKeyed } from '../ledger/keys.js';
import { crowdKey, gateKey, openMemory, pairKey } from '../crew/memory.js';
import { resolveSha } from '../git/repo.js';
import { duplicationLimit, gateBlameIssues, type GateIssue } from '../sonar/gate.js';
import { blameCars } from './blame.js';
import { trainBody, type DroppedSummary, type RepairSummary } from './body.js';
import type { CommitChecks } from './checks.js';
import { couple, trainBranch, type Car, type Coupled } from './couple.js';
import { locate, type Evidence, type Located } from './locate.js';
import { againBranchName, emptyOnTop, makeProbe } from './probe.js';
import { closePublished, updatePublished, type PublishDeps } from './publish.js';
import { prove, gateNoAnswer, type Proof } from './verify.js';
import { SONAR_NO_ANSWER } from './ask-again.js';
import { byText } from '../util/text.js';

export interface BoardInput {
  baseSha: string;
  baseChecks: CommitChecks;
  cars: Car[];
  repairs: RepairSummary[];
  needsPerson: { id: string; reason: string }[];
  maxTries?: number;
  again?: boolean;
}

export type DroppedWhy =
  | { kind: 'text'; files: string[] }
  | { kind: 'stale'; failures: string[]; url: string }
  | { kind: 'hidden-pair'; with: string; failures: string[]; runs: Evidence[] }
  | { kind: 'crowd'; with: string[]; failures: string[] }
  | { kind: 'gate'; issues: string[]; reason: string };

export interface Boarded {
  outcome: 'ready' | 'not-ready' | 'empty';
  reason: string;
  retryable: boolean;
  train: Proof | null;
  cars: Car[];
  dropped: { car: Car; why: DroppedWhy }[];
  flaky: string[];
  tries: number;
}

type Memory = ReturnType<typeof openMemory>;

interface State {
  ctx: Context;
  memory: Memory;
  input: BoardInput;
  baseSha: string;
  dropped: { car: Car; why: DroppedWhy }[];
  flaky: string[];
  bumped: Coupled['bumped'];
  joined: Coupled['joined'];
  tries: number;
  lastProof: Proof | null;
}

type Action = { kind: 'retry'; cars: Car[] } | { kind: 'done'; result: Boarded };

const TRAIN_BRANCH = /^first-train\/(?:[0-9a-f]{12}|again-\d+-[0-9a-f]{12})$/;

function publishDeps(ctx: Context): PublishDeps {
  return {
    ledger: ctx.ledger,
    github: ctx.github,
    git: ctx.git,
    repo: ctx.config.repo,
    token: ctx.token,
  };
}

function recordDrop(state: State, car: Car, why: DroppedWhy): void {
  state.dropped.push({ car, why });
  state.ctx.ledger.write('train.dropped', { id: car.id, why });
}

function finish(
  state: State,
  outcome: Boarded['outcome'],
  reason: string,
  train: Proof | null,
  cars: Car[],
  retryable = false,
): Boarded {
  const ref = train ?? state.lastProof;
  const ids = cars.map((car) => car.id);
  state.ctx.ledger.write('train.done', {
    outcome,
    reason,
    retryable,
    baseSha: state.baseSha,
    branch: ref?.branch ?? '',
    sha: ref?.sha ?? '',
    pull: ref?.pull ?? 0,
    pullUrl: ref?.pullUrl ?? '',
    ids,
    tries: state.tries,
  });
  return {
    outcome,
    reason,
    retryable,
    train,
    cars,
    dropped: state.dropped,
    flaky: state.flaky,
    tries: state.tries,
  };
}

export function lastReady(ctx: Context): Entry | null {
  const entries = ctx.ledger.entries();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind === 'train.done' && entry.outcome === 'ready') return entry;
  }
  return null;
}

async function finishNotReady(state: State, reason: string, cars: Car[], retryable = false): Promise<Boarded> {
  const failed = state.lastProof;
  if (failed !== null && !failed.ok && failed.pull > 0) {
    await closePublished(publishDeps(state.ctx), {
      number: failed.pull,
      branch: failed.branch,
      why: 'This train is not ready.',
      base: state.ctx.config.base,
    });
  }
  const ready = lastReady(state.ctx);
  const readyPull = typeof ready?.pull === 'number' ? ready.pull : 0;
  const readyBranch = typeof ready?.branch === 'string' ? ready.branch : '';
  const readyBase = typeof ready?.baseSha === 'string' ? ready.baseSha : '';
  if (readyPull > 0 && readyBase !== '' && readyBase !== state.baseSha) {
    await closePublished(publishDeps(state.ctx), {
      number: readyPull,
      branch: readyBranch,
      why: 'The base moved since this train was ready.',
      base: state.ctx.config.base,
    });
  }
  return finish(state, 'not-ready', reason, null, cars, retryable);
}

async function notReady(state: State, reason: string, cars: Car[], retryable = false): Promise<Action> {
  return { kind: 'done', result: await finishNotReady(state, reason, cars, retryable) };
}

function knownStale(memory: Memory, baseSha: string, car: Car): DroppedWhy | null {
  const verdict = memory.get(`solo:${baseSha}:${car.sha}`);
  if (verdict === null || verdict.kind !== 'solo') return null;
  const facts = verdict.facts;
  const failures = Array.isArray(facts.failures)
    ? facts.failures.filter((item): item is string => typeof item === 'string')
    : [];
  const url = typeof facts.url === 'string' ? facts.url : '';
  return { kind: 'stale', failures, url };
}

function knownGate(memory: Memory, car: Car): DroppedWhy | null {
  const verdict = memory.get(gateKey(car.sha));
  if (verdict === null || verdict.kind !== 'gate') return null;
  const issues = Array.isArray(verdict.facts.issues)
    ? verdict.facts.issues.filter((item): item is string => typeof item === 'string')
    : [];
  const reason = typeof verdict.facts.reason === 'string' ? verdict.facts.reason : '';
  return { kind: 'gate', issues, reason };
}

function preDrop(state: State, cars: Car[]): Car[] {
  const kept: Car[] = [];
  for (const car of cars) {
    const why = knownStale(state.memory, state.baseSha, car) ?? knownGate(state.memory, car);
    if (why === null) {
      kept.push(car);
      continue;
    }
    recordDrop(state, car, why);
  }
  return kept;
}

function trainTitle(cars: readonly Car[], ready = false): string {
  const count = cars.reduce((sum, car) => sum + car.numbers.length, 0);
  const word = count === 1 ? 'pull request' : 'pull requests';
  const title = `First Train: ${count} ${word}`;
  return ready ? `${title}, ready to merge` : title;
}

async function markReady(state: State, proof: Proof, cars: readonly Car[]): Promise<void> {
  if (proof.pull <= 0) return;
  await updatePublished(publishDeps(state.ctx), {
    number: proof.pull,
    branch: proof.branch,
    base: state.ctx.config.base,
    title: trainTitle(cars, true),
  });
}

function droppedReason(why: DroppedWhy): string {
  if (why.kind === 'gate') return why.reason;
  if (why.kind === 'stale') {
    const which = why.failures.length > 0 ? `: ${why.failures.join(', ')}` : '';
    return `It fails on its own on this base${which}.`;
  }
  if (why.kind === 'hidden-pair') {
    const which = why.failures.length > 0 ? `: ${why.failures.join(', ')}` : '';
    return `It clashes with ${why.with} when the checks run${which}.`;
  }
  if (why.kind === 'crowd') {
    const which = why.failures.length > 0 ? `: ${why.failures.join(', ')}` : '';
    return `It fails with ${why.with.join(', ')} when the checks run${which}.`;
  }
  return why.files.length > 0 ? `It clashes with the train in ${why.files.join(', ')}.` : 'It clashes with the train.';
}

function droppedSummaries(state: State): DroppedSummary[] {
  return state.dropped.map((item) => ({
    id: item.car.id,
    title: item.car.title,
    reason: droppedReason(item.why),
  }));
}

function bodyFor(state: State, cars: readonly Car[]): string {
  return trainBody({
    cars: [...cars],
    bumped: state.bumped,
    joined: state.joined,
    dropped: droppedSummaries(state),
    baseSha: state.baseSha,
    repairs: state.input.repairs,
    needsPerson: state.input.needsPerson,
  });
}

function bumpAll(state: State, bumped: Coupled['bumped']): void {
  for (const item of bumped) {
    state.bumped.push(item);
    recordDrop(state, item.car, { kind: 'text', files: item.files });
  }
}

function joinAll(state: State, joined: Coupled['joined']): void {
  for (const item of joined) {
    if (state.joined.some((known) => known.car === item.car && known.files.join(',') === item.files.join(','))) continue;
    state.joined.push(item);
    state.ctx.ledger.write('train.joined', { try: state.tries, car: item.car, files: item.files });
  }
}

async function trainRefs(
  state: State,
  coupledSha: string,
  cars: readonly Car[],
): Promise<{ sha: string; branch: string }> {
  if (state.input.again !== true) {
    return { sha: coupledSha, branch: trainBranch(state.baseSha, cars, state.ctx.ledger.run) };
  }
  const sha = await emptyOnTop(state.ctx, coupledSha, 'First Train: train again 2');
  return { sha, branch: againBranchName(state.baseSha, cars, 2, state.ctx.ledger.run) };
}

function redFailures(runs: readonly Evidence[]): string[] {
  const failures: string[] = [];
  for (const run of runs) {
    if (run.light !== 'red') continue;
    for (const failure of run.failures) {
      if (!failures.includes(failure)) failures.push(failure);
    }
  }
  return failures;
}

function redUrl(runs: readonly Evidence[]): string {
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index]!;
    if (run.light === 'red') return run.url;
  }
  return runs[runs.length - 1]?.url ?? '';
}

async function reproveFlaky(
  state: State,
  cars: Car[],
  proof: Proof,
  located: Extract<Located, { kind: 'flaky' }>,
): Promise<Action> {
  for (const failure of redFailures(located.runs)) {
    if (!state.flaky.includes(failure)) state.flaky.push(failure);
  }
  const again = state.input.again === true ? 5 : 3;
  const sha = await emptyOnTop(state.ctx, proof.sha, `First Train: prove again ${again}`);
  const branch = againBranchName(state.baseSha, cars, again, state.ctx.ledger.run);
  const built = {
    try: state.tries,
    branch,
    sha,
    ids: cars.map((car) => car.id),
  };
  writeKeyed(state.ctx.ledger, 'train.built', trainBuiltKey(built), built);
  const second = await prove(state.ctx, {
    sha,
    branch,
    title: trainTitle(cars),
    body: bodyFor(state, cars),
    baseSha: state.baseSha,
    baseChecks: state.input.baseChecks,
  });
  state.lastProof = second;
  if (second.ok) {
    await markReady(state, second, cars);
    await closeOldTrains(state.ctx, second.branch);
    return {
      kind: 'done',
      result: finish(state, 'ready', 'The train is ready to merge.', second, cars),
    };
  }
  const reason = second.reasons.length > 0 ? second.reasons.join('. ') : 'The train failed again.';
  return notReady(state, reason, cars);
}

async function handleNewFailures(
  state: State,
  cars: Car[],
  proof: Proof,
): Promise<Action> {
  const probe = makeProbe(state.ctx, {
    baseSha: state.baseSha,
    baseChecks: state.input.baseChecks,
    againOffset: state.input.again === true ? 2 : 0,
  });
  const located = await locate(cars, probe);
  if (located.kind === 'unknown') {
    return notReady(state, 'The checks did not finish.', cars);
  }
  if (located.kind === 'flaky') return reproveFlaky(state, cars, proof, located);
  if (located.kind === 'stale') {
    const why: DroppedWhy = {
      kind: 'stale',
      failures: redFailures(located.runs),
      url: redUrl(located.runs),
    };
    recordDrop(state, located.car, why);
    state.memory.put({
      key: `solo:${state.baseSha}:${located.car.sha}`,
      run: state.ctx.ledger.run,
      kind: 'solo',
      outcome: 'stale',
      facts: { baseSha: state.baseSha, carSha: located.car.sha, failures: why.failures, url: why.url },
    });
    return {
      kind: 'retry',
      cars: cars.filter((car) => car.id !== located.car.id),
    };
  }
  if (located.kind === 'pair') {
    const why: DroppedWhy = {
      kind: 'hidden-pair',
      with: located.a.id,
      failures: redFailures(located.runs),
      runs: located.runs,
    };
    recordDrop(state, located.b, why);
    state.memory.put({
      key: pairKey(located.a.sha, located.b.sha),
      run: state.ctx.ledger.run,
      kind: 'pair',
      outcome: 'hidden-pair',
      facts: {
        baseSha: state.baseSha,
        with: located.a.id,
        car: located.b.id,
        failures: why.failures,
        runs: located.runs,
      },
    });
    return {
      kind: 'retry',
      cars: cars.filter((car) => car.id !== located.b.id),
    };
  }
  const crowd = located.cars;
  const last = crowd[crowd.length - 1]!;
  const why: DroppedWhy = {
    kind: 'crowd',
    with: crowd.slice(0, -1).map((car) => car.id),
    failures: redFailures(located.runs),
  };
  recordDrop(state, last, why);
  const shas = crowd.map((car) => car.sha).sort(byText);
  state.memory.put({
    key: crowdKey(shas),
    run: state.ctx.ledger.run,
    kind: 'crowd',
    outcome: 'dropped',
    facts: {
      baseSha: state.baseSha,
      cars: crowd.map((car) => car.id),
      shas,
      failures: why.failures,
    },
  });
  return { kind: 'retry', cars: cars.filter((car) => car.id !== last.id) };
}

async function gateIssuesFor(state: State, proof: Proof): Promise<GateIssue[]> {
  if (state.ctx.gate === null) return [];
  try {
    return await gateBlameIssues(state.ctx.gate, { pullRequest: proof.pull });
  } catch {
    return [];
  }
}

function rememberGate(state: State, car: Car, issues: string[], reason: string): void {
  state.memory.put({
    key: gateKey(car.sha),
    run: state.ctx.ledger.run,
    kind: 'gate',
    outcome: 'dropped',
    facts: {
      baseSha: state.baseSha,
      carSha: car.sha,
      issues,
      reason,
    },
  });
}

async function handleGate(state: State, cars: Car[], proof: Proof): Promise<Action> {
  const gateReason = proof.gate?.reason ?? 'The quality gate did not pass.';
  if (state.ctx.gate === null) return notReady(state, gateReason, cars);
  const issues = await gateIssuesFor(state, proof);
  const limit = duplicationLimit(proof.gate?.failed ?? []) ?? undefined;
  const blamed = await blameCars(state.ctx.git, {
    baseSha: state.baseSha,
    cars,
    issues,
    ...(limit === undefined ? {} : { limit }),
  });
  if (blamed.cars.length === 0) return notReady(state, gateReason, cars);
  const droppedIds = new Set<string>();
  for (const item of blamed.cars) {
    droppedIds.add(item.car.id);
    recordDrop(state, item.car, { kind: 'gate', issues: item.issues, reason: gateReason });
    if (item.failsAlone) rememberGate(state, item.car, item.issues, gateReason);
  }
  return { kind: 'retry', cars: cars.filter((car) => !droppedIds.has(car.id)) };
}

async function step(state: State, cars: Car[]): Promise<Action> {
  const coupled = await couple(state.ctx.git, { baseSha: state.baseSha, cars, run: state.ctx.ledger.run });
  bumpAll(state, coupled.bumped);
  joinAll(state, coupled.joined);
  const boarded = coupled.boarded;
  if (boarded.length === 0) {
    return { kind: 'done', result: finish(state, 'empty', 'No car is left to board.', null, []) };
  }
  const refs = await trainRefs(state, coupled.sha, boarded);
  const built = {
    try: state.tries,
    branch: refs.branch,
    sha: refs.sha,
    ids: boarded.map((car) => car.id),
  };
  writeKeyed(state.ctx.ledger, 'train.built', trainBuiltKey(built), built);
  const proof = await prove(state.ctx, {
    sha: refs.sha,
    branch: refs.branch,
    title: trainTitle(boarded),
    body: bodyFor(state, boarded),
    baseSha: state.baseSha,
    baseChecks: state.input.baseChecks,
  });
  state.lastProof = proof;
  if (proof.ok) {
    await markReady(state, proof, boarded);
    await closeOldTrains(state.ctx, proof.branch);
    return {
      kind: 'done',
      result: finish(state, 'ready', 'The train is ready to merge.', proof, boarded),
    };
  }
  if (!proof.checks.finished || proof.verdict.unfinished.length > 0) {
    return notReady(state, 'The checks did not finish.', boarded);
  }
  if (gateNoAnswer(proof.gate)) {
    return notReady(state, SONAR_NO_ANSWER, boarded, true);
  }
  if (proof.verdict.newFailures.length > 0) {
    return handleNewFailures(state, boarded, proof);
  }
  if (proof.gate !== null && proof.gate.state === 'failed') {
    return handleGate(state, boarded, proof);
  }
  const reason =
    proof.gate?.reason ?? (proof.reasons.length > 0 ? proof.reasons.join('. ') : 'The train is not ready.');
  return notReady(state, reason, boarded);
}

export async function board(
  ctx: Context,
  input: BoardInput,
  memory?: Memory,
): Promise<Boarded> {
  const baseSha = await resolveSha(ctx.git, input.baseSha);
  const state: State = {
    ctx,
    memory: memory ?? openMemory(join(ctx.runDir, '..', 'memory.jsonl')),
    input,
    baseSha,
    dropped: [],
    flaky: [],
    bumped: [],
    joined: [],
    tries: 0,
    lastProof: null,
  };
  const maxTries = input.maxTries ?? 4;
  let cars = preDrop(state, [...input.cars]);
  while (state.tries < maxTries) {
    state.tries += 1;
    const action = await step(state, cars);
    if (action.kind === 'done') return action.result;
    cars = action.cars;
  }
  return finishNotReady(state, `The train was still not ready after ${maxTries} tries.`, cars);
}

export async function closeOldTrains(ctx: Context, keepBranch: string): Promise<void> {
  const opened = new Map<string, number>();
  const numbers = new Map<string, number>();
  const built = new Set<string>();
  for (const entry of ctx.ledger.entries()) {
    if (
      (entry.kind === 'train.built' || entry.kind === 'train.done') &&
      typeof entry.branch === 'string' &&
      entry.branch !== ''
    ) {
      built.add(entry.branch);
    }
    if (
      (entry.kind === 'checks.done' || entry.kind === 'train.done') &&
      typeof entry.branch === 'string' &&
      typeof entry.pull === 'number' &&
      entry.pull > 0
    ) {
      numbers.set(entry.branch, entry.pull);
    }
    if (entry.kind === 'effect.done') {
      const result = entry.result as Record<string, unknown> | undefined;
      if (
        result !== undefined &&
        result !== null &&
        typeof result.headRef === 'string' &&
        typeof result.number === 'number'
      ) {
        opened.set(result.headRef, result.number);
      }
    }
  }
  const deps = publishDeps(ctx);
  for (const branch of built) {
    if (branch === keepBranch || !TRAIN_BRANCH.test(branch)) continue;
    const number = opened.get(branch) ?? numbers.get(branch);
    if (number === undefined || number <= 0) continue;
    await closePublished(deps, {
      number,
      branch,
      why: 'A newer train replaces this one.',
      base: ctx.config.base,
    });
  }
}
