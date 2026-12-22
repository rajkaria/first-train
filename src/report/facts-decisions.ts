import type { Entry } from '../ledger/ledger.js';
import { arr, carId, idNumbers, obj, str, type Obj } from './facts-helpers.js';
import type { CrossTableFact, DecisionFact, RivalFact } from './facts-types.js';

function parseCells(sentence: string, a: string, b: string): CrossTableFact | null {
  if (sentence.trim() === '') return null;
  const cells: CrossTableFact = {
    a,
    b,
    codeATestsA: 'passes',
    codeATestsB: 'not run',
    codeBTestsA: 'not run',
    codeBTestsB: 'passes',
  };
  const set = (code: string, tests: string, value: string): void => {
    if (code === a && tests === a) cells.codeATestsA = value;
    if (code === a && tests === b) cells.codeATestsB = value;
    if (code === b && tests === a) cells.codeBTestsA = value;
    if (code === b && tests === b) cells.codeBTestsB = value;
  };
  for (const match of sentence.matchAll(/(\d+) passes the tests of (\d+)/g)) {
    set(match[1]!, match[2]!, 'passes');
  }
  for (const match of sentence.matchAll(/(\d+) fails (\d+) tests? of (\d+)/g)) {
    set(match[1]!, match[3]!, `fails ${match[2]}`);
  }
  for (const match of sentence.matchAll(/(\d+) fails the tests of (\d+)/g)) {
    set(match[1]!, match[2]!, 'fails');
  }
  for (const match of sentence.matchAll(/(\d+) has no test files to run on (\d+)/g)) {
    set(match[2]!, match[1]!, 'no tests');
  }
  for (const match of sentence.matchAll(/The run of (\d+) with the tests of (\d+) did not finish/g)) {
    set(match[1]!, match[2]!, 'did not finish');
  }
  return cells;
}

function pairOf(raw: Obj, id: string): { a: string; b: string } {
  const numbers = arr(raw.numbers).map((item) => str(item)).filter((item) => item !== '');
  const listed = arr(raw.pair).map((item) => str(item)).filter((item) => item !== '');
  let a = carId(raw.a);
  let b = carId(raw.b);
  if (a === '' || b === '') {
    if (listed.length >= 2) {
      a = listed[0]!;
      b = listed[1]!;
    } else if (numbers.length >= 2) {
      a = numbers[0]!;
      b = numbers[1]!;
    } else {
      const parts = idLines(id);
      a = parts[0] ?? '';
      b = parts[1] ?? '';
    }
  }
  return { a, b };
}

function idLines(id: string): string[] {
  if (id.includes('+')) return id.split('+');
  return idNumbers(id).map(String);
}

function crossText(raw: Obj): string {
  const cross = obj(raw.cross);
  return (
    str(raw.crossSentence) ||
    str(raw.crossTest) ||
    str(raw.crossTestSentence) ||
    (typeof raw.cross === 'string' ? raw.cross : '') ||
    str(cross?.sentence) ||
    str(raw.sentence)
  );
}

interface DecisionSeed {
  raw: Obj;
  seq: number;
  titleA: string;
  titleB: string;
}

function seedOf(raw: Obj, seq: number, titles: Map<string, string>, rival: RivalFact | null): DecisionSeed {
  const id = str(raw.id) || str(raw.pair) || str(raw.key) || rival?.id || '';
  const pair = rival === null ? pairOf(raw, id) : { a: rival.a, b: rival.b };
  const aRecord = obj(raw.a);
  const bRecord = obj(raw.b);
  const titleList = arr(raw.titles).map(str);
  return {
    raw,
    seq,
    titleA:
      titles.get(pair.a) || rival?.aTitle || str(raw.aTitle) || str(aRecord?.title) || titleList[0] || '',
    titleB:
      titles.get(pair.b) || rival?.bTitle || str(raw.bTitle) || str(bRecord?.title) || titleList[1] || '',
  };
}

function decisionFrom(seed: DecisionSeed, id: string, rival: RivalFact | null): DecisionFact | null {
  const pair = rival === null ? pairOf(seed.raw, id) : { a: rival.a, b: rival.b };
  if (pair.a === '' && pair.b === '') return null;
  const reason = rival?.why || str(seed.raw.why) || str(seed.raw.reason) || 'A person must decide this pair.';
  const sentence = rival?.sentence || crossText(seed.raw);
  return {
    id: id || `${pair.a}+${pair.b}`,
    a: pair.a,
    b: pair.b,
    aTitle: seed.titleA,
    bTitle: seed.titleB,
    reason,
    cross: parseCells(sentence, pair.a, pair.b),
    seq: seed.seq,
  };
}

function newestRoundDone(entries: readonly Entry[]): Entry | null {
  let latest: Entry | null = null;
  for (const entry of entries) if (entry.kind === 'round.done') latest = entry;
  return latest;
}

function addNeeds(
  map: Map<string, DecisionSeed>,
  items: readonly unknown[],
  seq: number,
  titles: Map<string, string>,
  rivals: Map<string, RivalFact>,
): void {
  for (const item of items) {
    const raw = obj(item);
    if (raw === null) continue;
    const id = str(raw.id) || carId(raw);
    if (id === '') continue;
    if (map.has(id)) continue;
    map.set(id, seedOf(raw, seq, titles, rivals.get(id) ?? null));
  }
}

export function readDecisions(
  entries: readonly Entry[],
  titles: Map<string, string>,
  rivals: readonly RivalFact[],
  onTrain: ReadonlySet<number>,
): DecisionFact[] {
  const rivalMap = new Map(rivals.map((item) => [item.id, item]));
  const seeds = new Map<string, DecisionSeed>();
  const latest = newestRoundDone(entries);
  if (latest !== null) addNeeds(seeds, arr(latest.needsPerson), latest.seq, titles, rivalMap);
  for (const entry of entries) {
    if (entry.kind === 'repair.done' && entry.outcome === 'needs-person') {
      const id = str(entry.id);
      if (id !== '' && !seeds.has(id)) seeds.set(id, seedOf(entry, entry.seq, titles, rivalMap.get(id) ?? null));
    }
    if (entry.kind === 'rival') {
      const raw = obj(entry.rival) ?? obj(entry.result) ?? entry;
      const id = str(entry.id) || str(raw.id) || `${str(entry.a)}+${str(entry.b)}`;
      if (id !== '' && !seeds.has(id)) seeds.set(id, seedOf(raw, entry.seq, titles, rivalMap.get(id) ?? null));
    }
  }
  for (const rival of rivals) if (!seeds.has(rival.id)) seeds.set(rival.id, seedOf(rival as unknown as Obj, rival.seq, titles, rival));
  const decisions: DecisionFact[] = [];
  for (const [id, seed] of seeds) {
    const decision = decisionFrom(seed, id, rivalMap.get(id) ?? null);
    if (decision === null) continue;
    const nums = idNumbers(decision.id);
    if (nums.length > 0 && nums.every((number) => onTrain.has(number))) continue;
    decisions.push(decision);
  }
  decisions.sort((x, y) => x.seq - y.seq || x.id.localeCompare(y.id));
  return decisions;
}
