import type { Car } from './couple.js';

export type Light = 'green' | 'red' | 'unknown';

export type Probe = (
  cars: readonly Car[],
  again?: number,
) => Promise<{ light: Light; url: string; newFailures: string[] }>;

export type Located =
  | { kind: 'stale'; car: Car; runs: Evidence[] }
  | { kind: 'pair'; a: Car; b: Car; runs: Evidence[] }
  | { kind: 'crowd'; cars: Car[]; runs: Evidence[] }
  | { kind: 'flaky'; runs: Evidence[] }
  | { kind: 'unknown'; reason: string; runs: Evidence[] };

export interface Evidence {
  cars: string[];
  light: Light;
  url: string;
  failures: string[];
}

function keyOf(cars: readonly Car[]): string {
  return cars.map((car) => car.id).join('\u0000');
}

function unknown(runs: Evidence[]): Located {
  return { kind: 'unknown', reason: 'a check never finished', runs };
}

export async function locate(cars: readonly Car[], probe: Probe): Promise<Located> {
  const cache = new Map<string, Evidence>();
  const runs: Evidence[] = [];

  async function probeSet(set: readonly Car[], again?: number): Promise<Evidence> {
    if (again === undefined) {
      const cached = cache.get(keyOf(set));
      if (cached !== undefined) return cached;
    }
    const result = await probe(set, again);
    const evidence: Evidence = {
      cars: set.map((car) => car.id),
      light: result.light,
      url: result.url,
      failures: result.newFailures,
    };
    runs.push(evidence);
    if (again === undefined) cache.set(keyOf(set), evidence);
    return evidence;
  }

  const full = await probeSet(cars);
  if (full.light === 'unknown') return unknown([...runs]);

  if (full.light === 'green') {
    const repeat = await probeSet(cars, 2);
    if (repeat.light === 'unknown') return unknown([...runs]);
    return { kind: 'flaky', runs: [full, repeat] };
  }

  const repeat = await probeSet(cars, 2);
  if (repeat.light === 'unknown') return unknown([...runs]);
  if (repeat.light === 'green') return { kind: 'flaky', runs: [full, repeat] };

  let lo = 1;
  let hi = cars.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const evidence = await probeSet(cars.slice(0, mid));
    if (evidence.light === 'unknown') return unknown([...runs]);
    if (evidence.light === 'red') hi = mid;
    else lo = mid + 1;
  }
  const k = lo;
  const car = cars[k - 1]!;

  const alone = await probeSet([car]);
  if (alone.light === 'unknown') return unknown([...runs]);

  if (alone.light === 'red') {
    const confirm = await probeSet([car], 2);
    if (confirm.light === 'unknown') return unknown([...runs]);
    if (confirm.light === 'red') return { kind: 'stale', car, runs: [alone, confirm] };
    return { kind: 'flaky', runs: [alone, confirm] };
  }

  const before = cars.slice(0, k - 1);
  let left = 1;
  let right = before.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    const evidence = await probeSet([...before.slice(0, mid), car]);
    if (evidence.light === 'unknown') return unknown([...runs]);
    if (evidence.light === 'red') right = mid;
    else left = mid + 1;
  }
  const j = left;
  const partner = before[j - 1]!;
  const crowd = [...before.slice(0, j), car];

  const evA = await probeSet([partner]);
  if (evA.light === 'unknown') return unknown([...runs]);
  if (evA.light === 'red') {
    const confirm = await probeSet([partner], 2);
    if (confirm.light === 'unknown') return unknown([...runs]);
    if (confirm.light === 'red') return { kind: 'stale', car: partner, runs: [evA, confirm] };
    return { kind: 'flaky', runs: [evA, confirm] };
  }

  const evB = await probeSet([car]);
  if (evB.light === 'unknown') return unknown([...runs]);
  if (evB.light === 'red') {
    const confirm = await probeSet([car], 2);
    if (confirm.light === 'unknown') return unknown([...runs]);
    if (confirm.light === 'red') return { kind: 'stale', car, runs: [evB, confirm] };
    return { kind: 'flaky', runs: [evB, confirm] };
  }

  const evPair = await probeSet([partner, car]);
  if (evPair.light === 'unknown') return unknown([...runs]);

  if (evPair.light === 'red') {
    return { kind: 'pair', a: partner, b: car, runs: [evA, evB, evPair] };
  }

  const evCrowd = await probeSet(crowd);
  if (evCrowd.light === 'unknown') return unknown([...runs]);
  return { kind: 'crowd', cars: crowd, runs: [evA, evB, evPair, evCrowd] };
}
