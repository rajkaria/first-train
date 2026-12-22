import { shorten } from '../util/text.js';
import { ask, type AskDeps } from './ask.js';

export interface DispatcherCar {
  id: string;
  title: string;
  ageDays: number;
  lines: number;
  approved: boolean;
}

export interface DispatcherClash {
  a: string;
  b: string;
  files?: string[];
  soft?: boolean;
}

export interface DispatcherPair {
  id: string;
  a: string;
  b: string;
  files: string[];
}

export interface DispatchInput {
  cars: DispatcherCar[];
  clashes: DispatcherClash[];
  pairs: DispatcherPair[];
  maxCars: number;
  maxRepairs: number;
}

export interface Correction {
  kind: 'car' | 'pair';
  id: string;
  why: string;
  with?: string;
}

export interface Dispatched {
  order: string[];
  repairs: string[];
  why: string;
  from: 'agent' | 'score';
}

interface Proposal {
  order: string[];
  repairs: string[];
  why: string;
}

interface Corrected<T> {
  value: T[];
  leftOut: Correction[];
}

const INSTRUCTIONS = [
  'You are the dispatcher for a night train of pull requests.',
  'Choose which cars board in the order they should board, and which clashing pairs to repair first.',
  'Hard clashes are listed as a short list of pairs of car ids. Two cars of a hard clash pair can never both be in the order.',
  'Soft clashes are fine: code joins their lists.',
  'Prefer approved, older and smaller cars, and a longer train when it fits.',
  'Answer with one JSON object with keys order (car ids in boarding order), repairs (pair ids in repair order) and why (one or two short sentences).',
].join(' ');

function pairKey(a: string, b: string): string {
  return a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

function parseProposal(value: unknown): Proposal {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The answer must be a JSON object with order, repairs and why.');
  }
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.order) || record.order.some((item) => typeof item !== 'string')) {
    throw new Error('order must be a list of car ids.');
  }
  if (!Array.isArray(record.repairs) || record.repairs.some((item) => typeof item !== 'string')) {
    throw new Error('repairs must be a list of pair ids.');
  }
  if (typeof record.why !== 'string') {
    throw new Error('why must be a string.');
  }
  return {
    order: record.order as string[],
    repairs: record.repairs as string[],
    why: record.why,
  };
}

function hardKeys(clashes: readonly DispatcherClash[]): Set<string> {
  const keys = new Set<string>();
  for (const clash of clashes) {
    if (clash.soft === true) continue;
    keys.add(pairKey(clash.a, clash.b));
  }
  return keys;
}

function clashWith(order: readonly string[], id: string, keys: ReadonlySet<string>): string | null {
  for (const seated of order) {
    if (keys.has(pairKey(seated, id))) return seated;
  }
  return null;
}

function seatProposed(
  proposal: Proposal,
  input: DispatchInput,
  keys: ReadonlySet<string>,
): { order: string[]; leftOut: Correction[] } {
  const carIds = new Set(input.cars.map((car) => car.id));
  const max = Math.max(0, input.maxCars);
  const seen = new Set<string>();
  const order: string[] = [];
  const leftOut: Correction[] = [];
  for (const id of proposal.order) {
    if (!carIds.has(id)) {
      leftOut.push({ kind: 'car', id, why: 'unknown-car' });
      continue;
    }
    if (seen.has(id)) {
      leftOut.push({ kind: 'car', id, why: 'repeated-car' });
      continue;
    }
    seen.add(id);
    if (order.length >= max) {
      leftOut.push({ kind: 'car', id, why: 'no-seat' });
      continue;
    }
    const clash = clashWith(order, id, keys);
    if (clash !== null) {
      leftOut.push({ kind: 'car', id, why: 'clash', with: clash });
      continue;
    }
    order.push(id);
  }
  return { order, leftOut };
}

function fillSeats(
  start: readonly string[],
  proposal: Proposal,
  input: DispatchInput,
  keys: ReadonlySet<string>,
): string[] {
  const order = [...start];
  const named = new Set(proposal.order);
  const max = Math.max(0, input.maxCars);
  for (const car of input.cars) {
    if (order.length >= max) break;
    if (named.has(car.id)) continue;
    if (clashWith(order, car.id, keys) !== null) continue;
    order.push(car.id);
  }
  return order;
}

function correctOrder(proposal: Proposal, input: DispatchInput): { order: string[]; leftOut: Correction[] } {
  const keys = hardKeys(input.clashes);
  const seated = seatProposed(proposal, input, keys);
  return {
    order: fillSeats(seated.order, proposal, input, keys),
    leftOut: seated.leftOut,
  };
}

function correctRepairs(proposal: Proposal, input: DispatchInput): Corrected<string> {
  const byId = new Map(input.pairs.map((pair) => [pair.id, pair]));
  const max = Math.max(0, input.maxRepairs);
  const seen = new Set<string>();
  const used = new Set<string>();
  const repairs: string[] = [];
  const leftOut: Correction[] = [];
  for (const id of proposal.repairs) {
    if (seen.has(id)) {
      leftOut.push({ kind: 'pair', id, why: 'repeated-pair' });
      continue;
    }
    const pair = byId.get(id);
    if (pair === undefined) {
      leftOut.push({ kind: 'pair', id, why: 'unknown-pair' });
      continue;
    }
    seen.add(id);
    if (repairs.length >= max) {
      leftOut.push({ kind: 'pair', id, why: 'no-repair-slot' });
      continue;
    }
    if (used.has(pair.a) || used.has(pair.b)) {
      leftOut.push({ kind: 'pair', id, why: 'shared-pair' });
      continue;
    }
    repairs.push(id);
    used.add(pair.a);
    used.add(pair.b);
  }
  return { value: repairs, leftOut };
}

function noKnownCarReason(proposal: Proposal, input: DispatchInput): string {
  if (input.cars.length === 0) return '';
  const carIds = new Set(input.cars.map((car) => car.id));
  if (proposal.order.length === 0) return 'the order names no known car';
  if (proposal.order.some((id) => carIds.has(id))) return '';
  const unknown = proposal.order.find((id) => !carIds.has(id)) ?? proposal.order[0]!;
  return `unknown car ${unknown}`;
}

function scoreOrder(input: DispatchInput): string[] {
  const keys = hardKeys(input.clashes);
  const order: string[] = [];
  for (const car of input.cars) {
    if (order.length >= Math.max(0, input.maxCars)) break;
    if (clashWith(order, car.id, keys) !== null) continue;
    order.push(car.id);
  }
  return order;
}

function scoreRepairs(input: DispatchInput): string[] {
  return input.pairs.slice(0, Math.max(0, input.maxRepairs)).map((pair) => pair.id);
}

function refused(deps: AskDeps, input: DispatchInput, reason: string): Dispatched {
  deps.ledger.write('agent.refused', { role: 'dispatcher', reason });
  return {
    order: scoreOrder(input),
    repairs: scoreRepairs(input),
    why: shorten(`The proposal was refused: ${reason}.`, 300),
    from: 'score',
  };
}

function logCorrected(deps: AskDeps, leftOut: readonly Correction[]): void {
  if (leftOut.length === 0) return;
  const signature = JSON.stringify(leftOut);
  const exists = deps.ledger
    .entries()
    .some((entry) =>
      entry.kind === 'agent.corrected' &&
      entry.role === 'dispatcher' &&
      JSON.stringify(entry.leftOut) === signature,
    );
  if (!exists) deps.ledger.write('agent.corrected', { role: 'dispatcher', leftOut });
}

function hardClashData(input: DispatchInput): { a: string; b: string }[] {
  return input.clashes
    .filter((clash) => clash.soft !== true)
    .map((clash) => ({ a: clash.a, b: clash.b }));
}

export async function dispatch(deps: AskDeps, input: DispatchInput): Promise<Dispatched> {
  const asked = await ask(deps, {
    role: 'dispatcher',
    instructions: INSTRUCTIONS,
    data: {
      cars: input.cars,
      clashes: hardClashData(input),
      pairs: input.pairs,
      maxCars: input.maxCars,
      maxRepairs: input.maxRepairs,
    },
    parse: parseProposal,
  });

  if (asked.value === null) {
    return refused(deps, input, asked.problem === '' ? 'no answer' : asked.problem);
  }
  const unreadable = noKnownCarReason(asked.value, input);
  if (unreadable !== '') return refused(deps, input, unreadable);

  const order = correctOrder(asked.value, input);
  const repairs = correctRepairs(asked.value, input);
  logCorrected(deps, [...order.leftOut, ...repairs.leftOut]);
  return {
    order: order.order,
    repairs: repairs.value,
    why: shorten(asked.value.why, 300),
    from: 'agent',
  };
}
