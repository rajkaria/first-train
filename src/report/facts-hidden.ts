import type { Entry } from '../ledger/ledger.js';
import { arr, carId, obj, str, strings, type Obj } from './facts-helpers.js';
import type { HiddenPairFact, RunEvidenceFact } from './facts-types.js';

function runOf(item: unknown): RunEvidenceFact | null {
  const record = obj(item);
  if (record === null) return null;
  return {
    cars: strings(record.cars),
    light: str(record.light),
    url: str(record.url),
    failures: strings(record.failures),
  };
}

function runsOf(value: unknown): RunEvidenceFact[] {
  return arr(value)
    .map(runOf)
    .filter((item): item is RunEvidenceFact => item !== null);
}

function numericFirst(a: string, b: string): [string, string] {
  const left = Number(a);
  const right = Number(b);
  if (Number.isFinite(left) && Number.isFinite(right) && left !== right) {
    return left < right ? [a, b] : [b, a];
  }
  return a <= b ? [a, b] : [b, a];
}

function greenAlone(runs: readonly RunEvidenceFact[], car: string): boolean {
  return runs.some((run) => run.light === 'green' && run.cars.length === 1 && run.cars[0] === car);
}

function redTogether(runs: readonly RunEvidenceFact[], a: string, b: string): boolean {
  return runs.some((run) => {
    if (run.light !== 'red' || run.cars.length !== 2) return false;
    return run.cars.includes(a) && run.cars.includes(b);
  });
}

function provenBy(runs: readonly RunEvidenceFact[], a: string, b: string): boolean {
  return greenAlone(runs, a) && greenAlone(runs, b) && redTogether(runs, a, b);
}

function redFailures(runs: readonly RunEvidenceFact[], a: string, b: string): string[] {
  const out: string[] = [];
  for (const run of runs) {
    if (run.light !== 'red' || !run.cars.includes(a) || !run.cars.includes(b)) continue;
    for (const failure of run.failures) if (!out.includes(failure)) out.push(failure);
  }
  return out;
}

function hiddenFrom(entry: Entry, raw: Obj, dropped: string): HiddenPairFact | null {
  const why = obj(raw.why) ?? raw;
  if (str(why.kind) !== 'hidden-pair') return null;
  const withId = carId(why.with);
  if (dropped === '' || withId === '') return null;
  const [a, b] = numericFirst(dropped, withId);
  const runs = runsOf(why.runs);
  const failures = strings(why.failures);
  return {
    a,
    b,
    dropped,
    kept: withId,
    failures: failures.length > 0 ? failures : redFailures(runs, a, b),
    runs,
    proven: provenBy(runs, a, b),
    seq: entry.seq,
  };
}

function mergeHidden(older: HiddenPairFact, newer: HiddenPairFact): HiddenPairFact {
  const failures = newer.failures.length > 0 ? newer.failures : older.failures;
  const runs = newer.runs.length > 0 ? newer.runs : older.runs;
  return {
    ...newer,
    failures,
    runs,
    proven: newer.proven || provenBy(runs, newer.a, newer.b),
  };
}

function addFromDropped(
  map: Map<string, HiddenPairFact>,
  seq: number,
  item: unknown,
): void {
  const raw = obj(item);
  if (raw === null) return;
  const dropped = carId(raw.id !== undefined ? raw.id : raw.car);
  const entry = { seq, at: '', run: '', kind: 'drop' } as Entry;
  const hidden = hiddenFrom(entry, raw, dropped);
  if (hidden === null) return;
  const key = `${hidden.a}+${hidden.b}`;
  const older = map.get(key);
  map.set(key, older === undefined ? hidden : mergeHidden(older, hidden));
}

export function readHiddenPairs(entries: readonly Entry[]): HiddenPairFact[] {
  const map = new Map<string, HiddenPairFact>();
  for (const entry of entries) {
    if (entry.kind === 'train.dropped') {
      const dropped = carId(entry.id !== undefined ? entry.id : entry.car);
      const hidden = hiddenFrom(entry, entry, dropped);
      if (hidden !== null) {
        const key = `${hidden.a}+${hidden.b}`;
        const older = map.get(key);
        map.set(key, older === undefined ? hidden : mergeHidden(older, hidden));
      }
    }
    if (entry.kind !== 'round.done') continue;
    for (const item of arr(entry.dropped)) addFromDropped(map, entry.seq, item);
  }
  return [...map.values()].sort((x, y) => x.seq - y.seq);
}
