import type { Entry, Ledger } from './ledger.js';

type Fields = Record<string, unknown>;

function isObj(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function checksState(facts: Fields): string {
  const checks = isObj(facts.checks) ? facts.checks : null;
  const results = arr(checks?.results ?? facts.results);
  const parts = results.map((item) => {
    const record = isObj(item) ? item : {};
    const failures = arr(record.failures).map(str).join(',');
    return `${str(record.name)}:${str(record.state)}:${failures}`;
  });
  return `${facts.finished === true ? 'finished' : 'unfinished'}:${parts.join('|')}`;
}

function attemptsOf(facts: Fields): string {
  const attempts = arr(facts.attempts);
  if (attempts.length === 0) {
    return typeof facts.attempts === 'number' ? String(facts.attempts) : '';
  }
  return attempts.map((item) => (isObj(item) ? str(item.attempt) : str(item))).join(',');
}

export function checksDoneKey(facts: Fields): string {
  return `${str(facts.sha)}:${str(facts.pull)}:${checksState(facts)}`;
}

export function gateDoneKey(facts: Fields): string {
  const gate = isObj(facts.gate) ? facts.gate : {};
  const state = `${str(gate.state)}:${gate.passed === true ? 'passed' : gate.passed === false ? 'failed' : ''}`;
  return `${str(facts.sha)}:${str(facts.pull)}:${state}`;
}

export function trainBuiltKey(facts: Fields): string {
  return `${str(facts.try)}:${str(facts.branch)}:${str(facts.sha)}`;
}

function legacyKey(kind: string, facts: Fields): string {
  switch (kind) {
    case 'repair.attempt':
      return `${str(facts.id)}:${str(facts.attempt)}`;
    case 'repair.refused':
      return `${str(facts.id)}:${str(facts.attempt)}:${str(facts.rule)}:${str(facts.file)}:${str(facts.detail)}`;
    case 'repair.done':
      return `${str(facts.id)}:${attemptsOf(facts)}`;
    case 'train.built':
      return trainBuiltKey(facts);
    case 'checks.done':
      return checksDoneKey(facts);
    case 'gate.done':
      return gateDoneKey(facts);
    default:
      return '';
  }
}

export function entryKey(entry: Entry): string {
  if (typeof entry.key === 'string' && entry.key !== '') return `${entry.kind}:${entry.key}`;
  const legacy = legacyKey(entry.kind, entry);
  return legacy === '' ? `${entry.kind}:${entry.seq}` : `${entry.kind}:${legacy}`;
}

export function writeKeyed(
  ledger: Ledger,
  kind: string,
  key: string,
  facts: Fields,
): Entry | null {
  const legacyNew = legacyKey(kind, facts);
  const exists = ledger.entries().some((entry) => {
    if (entry.kind !== kind) return false;
    if (typeof entry.key === 'string' && entry.key !== '') return entry.key === key;
    const legacy = legacyKey(kind, entry);
    return legacy !== '' && legacyNew !== '' && legacy === legacyNew;
  });
  if (exists) return null;
  return ledger.write(kind, { ...facts, key });
}
