import { pairKey } from './memory.js';
import type { RoundCar, RoundState } from './round-model.js';
import type { Memory } from './decisions.js';
import type { RepairSummary } from '../train/body.js';
import { howSummary } from './round-model.js';
import { byText } from '../util/text.js';

export function singleFromPull(pull: RoundState['ready'][number]): RoundCar {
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

export function staleOnBase(memory: Memory, baseSha: string, sha: string): boolean {
  const verdict = memory.get(`solo:${baseSha}:${sha}`);
  return verdict !== null && verdict.kind === 'solo';
}

function numberList(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) return fallback;
  const nums = value.filter((item): item is number => typeof item === 'number' && Number.isInteger(item));
  return nums.length > 0 ? nums : fallback;
}

export function stringList(value: unknown): string[] {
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
  const createdAt = sources.map((item) => item.createdAt).sort(byText)[0] ?? '';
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

export function applyRepairedPairs(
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

export function existingSummaries(cars: readonly RoundCar[]): RepairSummary[] {
  return cars
    .filter((car) => car.numbers.length > 1)
    .map((car) => ({ id: car.id, files: car.files, summary: howSummary(car.how) }));
}
