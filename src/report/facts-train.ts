import type { Entry } from '../ledger/ledger.js';
import { arr, carId, idNumbers, num, obj, str, strings, type Obj } from './facts-helpers.js';
import type { CheckFact, ClashFact, QueueFacts, RepairFact, TrainCarFact, TrainFacts } from './facts-types.js';

export function titlesOf(entries: readonly Entry[]): Map<string, string> {
  const titles = new Map<string, string>();
  const add = (number: unknown, title: unknown): void => {
    const key = str(number);
    const text = str(title);
    if (key !== '' && text !== '') titles.set(key, text);
  };
  for (const entry of entries) {
    for (const key of ['ready', 'pulls', 'cars', 'items']) {
      for (const item of arr(entry[key])) {
        const record = obj(item);
        if (record === null) continue;
        add(record.number, record.title);
        add(record.id, record.title);
      }
    }
    const car = obj(entry.car);
    if (car !== null) {
      add(car.id, car.title);
      for (const number of arr(car.numbers)) add(number, car.title);
    }
    const proof = obj(entry.proof);
    if (proof !== null) add(proof.pull, entry.title);
    if (typeof entry.number === 'number' && typeof entry.title === 'string') add(entry.number, entry.title);
  }
  return titles;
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

export function readQueue(entries: readonly Entry[]): { queue: QueueFacts; clashes: ClashFact[] } {
  let latest: Entry | null = null;
  for (const entry of entries) if (entry.kind === 'round.looked') latest = entry;
  if (latest === null) {
    return { queue: { open: 0, read: 0, ready: 0, clashPairs: 0, clashingCars: 0, seq: null }, clashes: [] };
  }
  const look = lookObj(latest);
  const clashes = readClashEdges(look, latest.seq);
  const endpoints = new Set<string>();
  for (const clash of clashes) {
    endpoints.add(clash.a);
    endpoints.add(clash.b);
  }
  const clashPairs = clashes.length > 0 ? clashes.length : numberFrom(look, ['clashPairs', 'clashes', 'pairs'], ['clashes']);
  const clashingCars =
    endpoints.size > 0 ? endpoints.size : numberFrom(look, ['clashingCars', 'carsClashing'], ['clashing']);
  return {
    clashes,
    queue: {
      open: numberFrom(look, ['open'], []),
      read: numberFrom(look, ['read'], []),
      ready: numberFrom(look, ['ready', 'readyCount'], ['ready', 'pulls']),
      clashPairs,
      clashingCars,
      seq: latest.seq,
    },
  };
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

function trainCars(raw: Obj, titles: Map<string, string>): TrainCarFact[] {
  const cars: TrainCarFact[] = [];
  const list = arr(raw.cars);
  if (list.length > 0) {
    for (const item of list) {
      const record = obj(item);
      if (record === null) continue;
      const id = carId(record);
      const nums = arr(record.numbers).map(num).filter((n) => n > 0);
      cars.push({
        id,
        numbers: nums.length > 0 ? nums : idNumbers(id),
        title: str(record.title) || titles.get(id) || str(record.title),
      });
    }
    return cars;
  }
  for (const item of arr(raw.ids)) {
    const id = carId(item);
    if (id === '') continue;
    const numbers = idNumbers(id);
    const fallback = numbers.length > 0 ? (titles.get(String(numbers[0])) ?? '') : '';
    cars.push({ id, numbers, title: titles.get(id) || fallback || id });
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

export function readTrain(entries: readonly Entry[], queue: string, titles: Map<string, string>): TrainFacts | null {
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
  const cars = trainCars(latest, titles);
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

function proofUrls(entries: readonly Entry[], proof: Obj | null): string[] {
  const urls: string[] = [];
  const add = (url: string): void => {
    if (url !== '' && !urls.includes(url)) urls.push(url);
  };
  if (proof !== null) {
    add(str(proof.pullUrl));
    add(str(proof.url));
    const sha = str(proof.sha);
    const branch = str(proof.branch);
    for (const entry of entries) {
      if (entry.kind !== 'checks.done') continue;
      if ((sha !== '' && entry.sha === sha) || (branch !== '' && entry.branch === branch)) {
        add(str(entry.runUrl));
        add(str(entry.pullUrl));
      }
    }
  }
  return urls;
}

function howText(how: string): string {
  if (how === 'lists') return 'Code kept both lists';
  if (how === 'tirion') return 'Tirion wrote the repair';
  if (how === 'lists+tirion') return 'Code kept both lists, then Tirion wrote the rest';
  return 'No repair was made';
}

export function readRepairs(entries: readonly Entry[], titles: Map<string, string>, queue: string): RepairFact[] {
  const byId = new Map<string, Entry>();
  for (const entry of entries) {
    if (entry.kind !== 'repair.done') continue;
    byId.set(str(entry.id), entry);
  }
  const repairs: RepairFact[] = [];
  for (const entry of byId.values()) {
    const id = str(entry.id);
    const car = obj(entry.car);
    const proof = obj(entry.proof);
    const proofPull = num(proof?.pull);
    const proofBranch = str(proof?.branch);
    const urls = proofUrls(entries, proof);
    const pullUrl = str(proof?.pullUrl);
    if (pullUrl === '' && proofPull > 0) urls.unshift(`https://github.com/${queue}/pull/${proofPull}`);
    const attempts = Array.isArray(entry.attempts) ? entry.attempts.length : num(entry.attempts);
    const numbers = idNumbers(id);
    const title =
      str(car?.title) ||
      str(entry.title) ||
      (numbers.length > 1 ? `Repair the clash between ${numbers[0]} and ${numbers[1]}` : id) ||
      titles.get(id) ||
      id;
    repairs.push({
      id,
      title,
      outcome: str(entry.outcome),
      reason: str(entry.reason),
      how: str(entry.how),
      howText: howText(str(entry.how)),
      files: strings(entry.files),
      attempts,
      proofUrls: urls.filter((url) => url !== ''),
      branch: proofBranch || str(entry.branch),
      usd: num(entry.usd) || num(car?.usd),
      seq: entry.seq,
    });
  }
  repairs.sort((a, b) => a.seq - b.seq);
  return repairs;
}
