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
  files: string[];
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

const INSTRUCTIONS = [
  'You are the dispatcher for a night train of pull requests.',
  'Choose which cars board in the order they should board, and which clashing pairs to repair first.',
  'A train may not hold two clashing cars.',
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

function refusalOf(proposal: Proposal, input: DispatchInput): string {
  const carIds = new Set(input.cars.map((car) => car.id));
  const pairIds = new Set(input.pairs.map((pair) => pair.id));
  const seenCars = new Set<string>();
  for (const id of proposal.order) {
    if (!carIds.has(id)) return `unknown car ${id}`;
    if (seenCars.has(id)) return `repeated car ${id}`;
    seenCars.add(id);
  }
  const seenPairs = new Set<string>();
  for (const id of proposal.repairs) {
    if (!pairIds.has(id)) return `unknown pair ${id}`;
    if (seenPairs.has(id)) return `repeated pair ${id}`;
    seenPairs.add(id);
  }
  if (proposal.order.length > input.maxCars) {
    return `order holds ${proposal.order.length} cars, more than ${input.maxCars}`;
  }
  if (proposal.repairs.length > input.maxRepairs) {
    return `repairs holds ${proposal.repairs.length} pairs, more than ${input.maxRepairs}`;
  }
  const clashKeys = new Set(input.clashes.map((clash) => pairKey(clash.a, clash.b)));
  for (let i = 0; i < proposal.order.length; i += 1) {
    for (let j = i + 1; j < proposal.order.length; j += 1) {
      const a = proposal.order[i]!;
      const b = proposal.order[j]!;
      if (clashKeys.has(pairKey(a, b))) return `order holds clashing cars ${a} and ${b}`;
    }
  }
  if (proposal.order.length < input.maxCars) {
    for (const car of input.cars) {
      if (seenCars.has(car.id)) continue;
      const clashesWithOrder = proposal.order.some((id) => clashKeys.has(pairKey(id, car.id)));
      if (!clashesWithOrder) return `dropped car ${car.id} without room as the reason`;
    }
  }
  return '';
}

function scoreOrder(input: DispatchInput): string[] {
  const clashKeys = new Set(input.clashes.map((clash) => pairKey(clash.a, clash.b)));
  const order: string[] = [];
  for (const car of input.cars) {
    if (order.length >= Math.max(0, input.maxCars)) break;
    if (order.some((id) => clashKeys.has(pairKey(id, car.id)))) continue;
    order.push(car.id);
  }
  return order;
}

function scoreRepairs(input: DispatchInput): string[] {
  return input.pairs.slice(0, Math.max(0, input.maxRepairs)).map((pair) => pair.id);
}

export async function dispatch(deps: AskDeps, input: DispatchInput): Promise<Dispatched> {
  const asked = await ask(deps, {
    role: 'dispatcher',
    instructions: INSTRUCTIONS,
    data: {
      cars: input.cars,
      clashes: input.clashes,
      pairs: input.pairs,
      maxCars: input.maxCars,
      maxRepairs: input.maxRepairs,
    },
    parse: parseProposal,
  });

  let reason = '';
  if (asked.value === null) reason = asked.problem === '' ? 'no answer' : asked.problem;
  else reason = refusalOf(asked.value, input);

  if (reason !== '' || asked.value === null) {
    const text = reason === '' ? 'no answer' : reason;
    deps.ledger.write('agent.refused', { role: 'dispatcher', reason: text });
    return {
      order: scoreOrder(input),
      repairs: scoreRepairs(input),
      why: shorten(`The proposal was refused: ${text}.`, 300),
      from: 'score',
    };
  }

  return {
    order: asked.value.order,
    repairs: asked.value.repairs,
    why: shorten(asked.value.why, 300),
    from: 'agent',
  };
}
