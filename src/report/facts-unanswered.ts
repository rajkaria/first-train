import type { Entry } from '../ledger/ledger.js';
import type { UnansweredFact } from './facts-types.js';

const NO_ANSWER = 'SonarQube did not answer.';

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function splitNumbers(value: string): string[] {
  return value
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

function numbersFromItems(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const numbers: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      numbers.push(...splitNumbers(item));
      continue;
    }
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (Array.isArray(record.numbers)) {
      for (const number of record.numbers) {
        if (typeof number === 'number' || typeof number === 'string') numbers.push(String(number));
      }
    }
    const id = text(record.id);
    if (id !== '') numbers.push(...splitNumbers(id));
  }
  return Array.from(new Set(numbers));
}

function unansweredOf(entry: Entry): UnansweredFact | null {
  if (entry.retryable !== true || text(entry.reason) !== NO_ANSWER) return null;
  if (entry.kind === 'repair.done') {
    const id = text(entry.id);
    if (id === '') return null;
    return { id, numbers: splitNumbers(id), seq: entry.seq };
  }
  if (entry.kind === 'train.done' || entry.kind === 'round.done') {
    const fromCars = numbersFromItems(entry.cars);
    const fromIds = numbersFromItems(entry.ids);
    const numbers = fromCars.length > 0 ? fromCars : fromIds;
    if (numbers.length === 0) return null;
    return { id: numbers.join('+'), numbers, seq: entry.seq };
  }
  return null;
}

export function readUnanswered(entries: readonly Entry[]): UnansweredFact[] {
  const map = new Map<string, UnansweredFact>();
  for (const entry of entries) {
    const item = unansweredOf(entry);
    if (item === null) continue;
    map.set(item.id, item);
  }
  return [...map.values()].sort((a, b) => a.seq - b.seq);
}
