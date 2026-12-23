import type { Entry } from '../ledger/ledger.js';
import { arr, carId, idNumbers, num, obj, str, strings, type Obj } from './facts-helpers.js';
import type { CheckFact, ClashFact, QueueFacts, TrainCarFact, TrainFacts } from './facts-types.js';

export function readBase(entries: readonly Entry[]): string {
  let latest: Entry | null = null;
  for (const entry of entries) if (entry.kind === 'round.looked') latest = entry;
  const base = latest === null ? '' : str(latest.base);
  return base === '' ? 'main' : base;
}

export function readTrainReason(entries: readonly Entry[]): { outcome: string; reason: string; seq: number } | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind !== 'train.done' && entry.kind !== 'round.done') continue;
    const outcome = str(entry.outcome);
    if (outcome === 'ready') continue;
    const reason = str(entry.reason);
    if (reason !== '') return { outcome, reason, seq: entry.seq };
  }
  return null;
}

function lookObj(entry: Entry): Obj {
  const scan = obj(entry.scan);
  return scan ?? entry;
}

function numberFrom(look: Obj, keys: readonly string[], arrayKeys: readonly string[]): number {
  for (const key of arrayKeys) {
    if (Array.isArray(look[key])) return arr(look[key]).length;
  }
  for (const key of keys) {
    if (typeof look[key] === 'number') return num(look[key]);
  }
  const nested = obj(look.numbers);
  if (nested !== null) {
    for (const key of [...keys, ...arrayKeys]) {
      if (typeof nested[key] === 'number') return num(nested[key]);
      if (Array.isArray(nested[key])) return arr(nested[key]).length;
    }
  }
  return 0;
}

function readClashEdges(look: Obj, seq: number): ClashFact[] {
  const edges: ClashFact[] = [];
  for (const item of arr(look.clashes)) {
    const record = obj(item);
    if (record === null) continue;
    const a = carId(record.a);
    const b = carId(record.b);
    if (a === '' || b === '') continue;
    edges.push({
      a,
      b,
      files: strings(record.files),
      repaired: false,
      ...(record.soft === true ? { soft: true } : {}),
      seq,
    });
  }
  return edges;
}

export interface LookState {
  known: boolean;
  readyNumbers: number[];
  notReady: { number: number; reason: string }[];
  clashes: ClashFact[];
  seq: number | null;
  baseSha: string;
  heads: Record<string, string>;
}

function itemNumber(item: unknown): number {
  const record = obj(item);
  const raw = record !== null ? record.number : item;
  const text = str(raw);
  if (text === '') return 0;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function readLook(entries: readonly Entry[]): { queue: QueueFacts; look: LookState } {
  let latest: Entry | null = null;
  for (const entry of entries) if (entry.kind === 'round.looked') latest = entry;
  if (latest === null) {
    return {
      queue: { open: 0, read: 0, ready: 0, clashPairs: 0, clashingCars: 0, seq: null },
      look: { known: false, readyNumbers: [], notReady: [], clashes: [], seq: null, baseSha: '', heads: {} },
    };
  }
  const look = lookObj(latest);
  const clashes = readClashEdges(look, latest.seq);
  const pulls = arr(look.pulls);
  const heads = obj(look.heads);
  const known = pulls.length > 0 && heads !== null && Object.keys(heads).length > 0;
  const ready = new Set<number>();
  if (known) {
    for (const item of pulls) {
      const number = itemNumber(item);
      if (number > 0) ready.add(number);
    }
  }
  const notReady: { number: number; reason: string }[] = [];
  for (const item of arr(look.notReady)) {
    const record = obj(item);
    if (record === null) continue;
    const number = itemNumber(record);
    if (number <= 0) continue;
    notReady.push({ number, reason: str(record.reason) || 'It was not ready.' });
  }
  const endpoints = new Set<string>();
  for (const clash of clashes) {
    endpoints.add(clash.a);
    endpoints.add(clash.b);
  }
  const clashPairs = clashes.length > 0 ? clashes.length : numberFrom(look, ['clashPairs', 'clashes', 'pairs'], ['clashes']);
  const clashingCars =
    endpoints.size > 0 ? endpoints.size : numberFrom(look, ['clashingCars', 'carsClashing'], ['clashing']);
  const headMap: Record<string, string> = {};
  for (const [key, value] of Object.entries(heads ?? {})) {
    const sha = str(value);
    if (sha !== '') headMap[key] = sha;
  }
  return {
    queue: {
      open: numberFrom(look, ['open'], []),
      read: numberFrom(look, ['read'], []),
      ready: numberFrom(look, ['ready', 'readyCount'], ['ready', 'pulls']),
      clashPairs,
      clashingCars,
      seq: latest.seq,
    },
    look: {
      known,
      readyNumbers: [...ready].sort((a, b) => a - b),
      notReady,
      clashes,
      seq: latest.seq,
      baseSha: str(latest.baseSha),
      heads: headMap,
    },
  };
}

export function readAttemptTrainNumbers(entries: readonly Entry[]): Set<number> {
  let latest: Entry | null = null;
  for (const entry of entries) if (entry.kind === 'train.done') latest = entry;
  if (latest === null) for (const entry of entries) if (entry.kind === 'round.done') latest = entry;
  const numbers = new Set<number>();
  if (latest === null) return numbers;
  const ids = arr(latest.ids).map(str).filter((id) => id !== '');
  const cars = ids.length > 0 ? ids : arr(latest.cars).map(carId);
  for (const id of cars) for (const number of idNumbers(id)) numbers.add(number);
  return numbers;
}

function readChecks(entries: readonly Entry[], train: { sha: string; branch: string }): CheckFact[] {
  let found: Entry | null = null;
  for (const entry of entries) {
    if (entry.kind !== 'checks.done') continue;
    if (train.sha !== '' && entry.sha === train.sha) found = entry;
    else if (train.branch !== '' && entry.branch === train.branch) found = entry;
  }
  if (found === null) return [];
  const checks = obj(found.checks);
  const results = arr(checks?.results ?? found.results);
  return results.map((item) => {
    const record = obj(item) ?? {};
    return { name: str(record.name), state: str(record.state), url: str(record.url) };
  });
}

function readGate(entries: readonly Entry[], train: { sha: string; pull: number }): TrainFacts['gate'] {
  let found: Obj | null = null;
  for (const entry of entries) {
    if (entry.kind !== 'gate.done') continue;
    if ((train.sha !== '' && entry.sha === train.sha) || (train.pull > 0 && entry.pull === train.pull)) {
      found = obj(entry.gate);
    }
  }
  if (found === null) return null;
  return {
    state: str(found.state),
    passed: found.passed === true,
    url: str(found.url),
    reason: str(found.reason),
  };
}

interface CarMaps {
  titles: Map<string, string>;
  authors: Map<string, string>;
  joined: Set<string>;
}

function carAuthor(numbers: readonly number[], authors: Map<string, string>): string {
  const names: string[] = [];
  for (const number of numbers) {
    const name = authors.get(String(number)) ?? '';
    if (name !== '' && !names.includes(name)) names.push(name);
  }
  return names.join(' and ');
}

function carHow(id: string, numbers: readonly number[], joined: Set<string>): string {
  if (joined.has(id)) return 'list joined';
  if (numbers.length > 1) return `repaired with ${numbers.slice(1).join(' and ')}`;
  return 'clean';
}

function carTitle(id: string, numbers: readonly number[], raw: string, titles: Map<string, string>): string {
  const named = numbers.map((number) => titles.get(String(number)) ?? '').filter((item) => item !== '');
  if (named.length > 0) return named.join(' / ');
  if (raw !== '') return raw;
  return titles.get(id) ?? '';
}

function trainCars(raw: Obj, maps: CarMaps): TrainCarFact[] {
  const cars: TrainCarFact[] = [];
  for (const item of arr(raw.cars)) {
    const record = obj(item);
    if (record === null) continue;
    const id = carId(record);
    const nums = arr(record.numbers).map(num).filter((n) => n > 0);
    const numbers = nums.length > 0 ? nums : idNumbers(id);
    cars.push({
      id,
      numbers,
      title: carTitle(id, numbers, str(record.title), maps.titles),
      author: carAuthor(numbers, maps.authors),
      how: carHow(id, numbers, maps.joined),
    });
  }
  if (cars.length > 0) return cars;
  for (const item of arr(raw.ids)) {
    const id = carId(item);
    if (id === '') continue;
    const numbers = idNumbers(id);
    cars.push({
      id,
      numbers,
      title: carTitle(id, numbers, '', maps.titles),
      author: carAuthor(numbers, maps.authors),
      how: carHow(id, numbers, maps.joined),
    });
  }
  return cars;
}

function closedPulls(entries: readonly Entry[], afterSeq: number): Set<number> {
  const closed = new Set<number>();
  for (const entry of entries) {
    if (entry.seq <= afterSeq || entry.kind !== 'effect.done') continue;
    const key = str(entry.key);
    const what = str(entry.what);
    if (!key.includes(':close:') && !what.startsWith('close pull request')) continue;
    const result = obj(entry.result);
    const number = num(result?.number) || num(entry.number);
    if (number > 0) closed.add(number);
  }
  return closed;
}

export function readTrain(
  entries: readonly Entry[],
  queue: string,
  titles: Map<string, string>,
  authors: Map<string, string>,
): TrainFacts | null {
  let latest: Entry | null = null;
  for (const entry of entries) {
    if (entry.kind !== 'train.done' || entry.outcome !== 'ready') continue;
    if (closedPulls(entries, entry.seq).has(num(entry.pull))) continue;
    latest = entry;
  }
  if (latest === null) {
    for (const entry of entries) {
      if (entry.kind !== 'round.done' || entry.outcome !== 'ready') continue;
      if (str(entry.branch) !== '' && (num(entry.pull) > 0 || str(entry.sha) !== '')) latest = entry;
    }
  }
  if (latest === null) return null;
  const branch = str(latest.branch);
  const sha = str(latest.sha);
  const pull = num(latest.pull);
  const givenUrl = str(latest.pullUrl) || str(latest.url);
  const pullUrl = givenUrl || (pull > 0 ? `https://github.com/${queue}/pull/${pull}` : '');
  const joined = new Set<string>();
  for (const entry of entries) {
    if (entry.seq <= latest.seq && entry.kind === 'train.joined') joined.add(carId(entry.car));
  }
  const cars = trainCars(latest, { titles, authors, joined });
  return {
    branch,
    sha,
    pull,
    pullUrl,
    cars,
    checks: readChecks(entries, { sha, branch }),
    gate: readGate(entries, { sha, pull }),
    seq: latest.seq,
  };
}
