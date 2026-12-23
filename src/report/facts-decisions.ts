import type { Entry } from '../ledger/ledger.js';
import { arr, carId, idNumbers, obj, str, type Obj } from './facts-helpers.js';
import type { LookState } from './facts-train.js';
import type { CrossTableFact, DecisionFact, HiddenPairFact, NoLongerNeededFact, RefusedFact, RivalFact } from './facts-types.js';
import { readRefused } from './facts-counts.js';
import { ruleSentence } from './rules.js';

function digitsAt(text: string, index: number): { value: string; end: number } | null {
  let end = index;
  while (end < text.length) {
    const code = text.charCodeAt(end);
    if (code < 48 || code > 57) break;
    end += 1;
  }
  return end > index ? { value: text.slice(index, end), end } : null;
}

function digitRuns(text: string): { value: string; start: number; end: number }[] {
  const runs: { value: string; start: number; end: number }[] = [];
  let index = 0;
  while (index < text.length) {
    const digits = digitsAt(text, index);
    if (digits === null) {
      index += 1;
      continue;
    }
    runs.push({ value: digits.value, start: index, end: digits.end });
    index = digits.end;
  }
  return runs;
}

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
  const runs = digitRuns(sentence);
  const following = (run: { end: number }, phrase: string): { value: string; end: number } | null => {
    if (!sentence.startsWith(phrase, run.end)) return null;
    return digitsAt(sentence, run.end + phrase.length);
  };
  for (const run of runs) {
    const next = following(run, ' passes the tests of ');
    if (next !== null) set(run.value, next.value, 'passes');
  }
  for (const run of runs) {
    const count = following(run, ' fails ');
    if (count === null) continue;
    const tests =
      following(count, ' tests of ') ??
      following(count, ' test of ');
    if (tests !== null) set(run.value, tests.value, `fails ${count.value}`);
  }
  for (const run of runs) {
    const next = following(run, ' fails the tests of ');
    if (next !== null) set(run.value, next.value, 'fails');
  }
  for (const run of runs) {
    const next = following(run, ' has no test files to run on ');
    if (next !== null) set(next.value, run.value, 'no tests');
  }
  let from = 0;
  while (from < sentence.length) {
    const at = sentence.indexOf('The run of ', from);
    if (at === -1) break;
    const first = digitsAt(sentence, at + 'The run of '.length);
    const second = first === null ? null : following(first, ' with the tests of ');
    if (second !== null && sentence.startsWith(' did not finish', second.end)) {
      set(first!.value, second.value, 'did not finish');
    }
    from = at + 1;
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

interface PairExtras {
  refused: RefusedFact | null;
  branch: string;
  gateBlame: string;
}

function pairExtras(entries: readonly Entry[]): Map<string, PairExtras> {
  const map = new Map<string, PairExtras>();
  const get = (id: string): PairExtras => {
    const present = map.get(id);
    if (present !== undefined) return present;
    const created: PairExtras = { refused: null, branch: '', gateBlame: '' };
    map.set(id, created);
    return created;
  };
  for (const refused of readRefused(entries)) {
    if (refused.id === '') continue;
    const extras = get(refused.id);
    if (extras.refused === null || refused.rule !== 'nothing-changed') extras.refused = refused;
  }
  for (const entry of entries) {
    if (entry.kind === 'repair.done') {
      const id = str(entry.id);
      if (id === '') continue;
      const extras = get(id);
      const proof = obj(entry.proof);
      const branch = str(proof?.branch) || str(entry.branch);
      const blame = str(entry.gateBlame);
      if (branch !== '') extras.branch = branch;
      if (blame !== '') extras.gateBlame = blame;
    }
    if (entry.kind === 'round.done') {
      for (const item of arr(entry.needsPerson)) {
        const record = obj(item);
        if (record === null) continue;
        const id = str(record.id) || `${str(record.a)}+${str(record.b)}`;
        const blame = str(record.gateBlame);
        if (id !== '' && blame !== '') get(id).gateBlame = blame;
      }
    }
  }
  return map;
}

function lastRefusalText(refused: RefusedFact, pair: { a: string; b: string }): string {
  const what = ruleSentence(str(refused.rule), {
    file: str(refused.file),
    detail: str(refused.detail),
    a: pair.a,
    b: pair.b,
  });
  return what === '' ? what : what[0]!.toUpperCase() + what.slice(1);
}

function decisionReason(
  seed: DecisionSeed,
  rival: RivalFact | null,
  extras: PairExtras,
  pair: { a: string; b: string },
): string {
  const reason = rival?.why || str(seed.raw.why) || str(seed.raw.reason) || 'A person must decide this pair.';
  if (/both repair attempts were refused/i.test(reason)) {
    if (extras.refused === null) return 'Both repairs were refused.';
    return `Both repairs were refused. ${lastRefusalText(extras.refused, pair)}`;
  }
  return reason;
}

function decisionKind(seed: DecisionSeed, rival: RivalFact | null): string {
  if (rival !== null) return str(seed.raw.kind) || str(seed.raw.verdict) || 'same-fix';
  return str(seed.raw.kind) || str(seed.raw.verdict);
}

function decisionAction(kind: string, reason: string, extras: PairExtras): string {
  if (kind === 'both-needed') return 'Keep both and fix the tests that fail together, or pick one.';
  if (kind === 'same-fix' || kind === 'opposite') return 'Pick one and close the other.';
  const refused = extras.refused;
  const refusedRule = refused === null ? '' : str(refused.rule);
  const refusedDetail = refused === null ? '' : str(refused.detail);
  const gateText = `${reason} ${refusedDetail}`.toLowerCase();
  const gateFailure = extras.gateBlame !== '' || refusedRule === 'checks-or-gate' || gateText.includes('quality gate');
  if (gateFailure) {
    const author = extras.gateBlame === '' ? 'Ask the author' : `Ask the author of ${extras.gateBlame}`;
    const fix = gateText.includes('cop') || gateText.includes('duplicat') ? 'to remove the copied lines' : 'to fix the gate failure';
    return `${author} ${fix}, or accept them yourself.`;
  }
  if (refused !== null || reason.toLowerCase().includes('refused')) {
    const where = extras.branch === '' ? '' : ` Tirion's attempt is in branch ${extras.branch}.`;
    return `Combine them by hand.${where}`;
  }
  return '';
}

function provenHiddenPair(a: string, b: string, hiddenPairs: readonly HiddenPairFact[]): boolean {
  return hiddenPairs.some((pair) => {
    if (!pair.proven) return false;
    return (pair.a === a && pair.b === b) || (pair.a === b && pair.b === a);
  });
}

function decisionFrom(
  seed: DecisionSeed,
  id: string,
  rival: RivalFact | null,
  extras: PairExtras,
  hiddenPairs: readonly HiddenPairFact[],
): DecisionFact | null {
  const pair = rival === null ? pairOf(seed.raw, id) : { a: rival.a, b: rival.b };
  if (pair.a === '' && pair.b === '') return null;
  let kind = decisionKind(seed, rival);
  let reason = decisionReason(seed, rival, extras, pair);
  const sentence = rival?.sentence || crossText(seed.raw);
  const cross = parseCells(sentence, pair.a, pair.b);
  if (
    kind === 'same-fix' &&
    cross !== null &&
    cross.codeATestsB.startsWith('fails') &&
    cross.codeBTestsA.startsWith('fails') &&
    provenHiddenPair(pair.a, pair.b, hiddenPairs)
  ) {
    kind = 'both-needed';
    reason = 'They merge without a conflict, each passes alone, and each fails tests of the other. They are not the same change.';
  }
  return {
    id: id || `${pair.a}+${pair.b}`,
    a: pair.a,
    b: pair.b,
    aTitle: seed.titleA,
    bTitle: seed.titleB,
    kind,
    reason,
    action: decisionAction(kind, reason, extras),
    cross,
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
  look: LookState,
  hiddenPairs: readonly HiddenPairFact[],
): { decisions: DecisionFact[]; noLongerNeeded: NoLongerNeededFact[] } {
  const rivalMap = new Map(rivals.map((item) => [item.id, item]));
  const extras = pairExtras(entries);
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
  const readySet = new Set(look.readyNumbers);
  const notReadyReasons = new Map(look.notReady.map((item) => [String(item.number), item.reason]));
  const decisions: DecisionFact[] = [];
  const noLongerNeeded: NoLongerNeededFact[] = [];
  for (const [id, seed] of seeds) {
    const found: PairExtras = extras.get(id) ?? { refused: null, branch: '', gateBlame: '' };
    const decision = decisionFrom(seed, id, rivalMap.get(id) ?? null, found, hiddenPairs);
    if (decision === null) continue;
    const nums = idNumbers(decision.id);
    if (nums.length > 0 && nums.every((number) => onTrain.has(number))) continue;
    if (look.known) {
      const missing = [decision.a, decision.b].filter((side) => {
        const sideNumbers = idNumbers(side);
        return sideNumbers.length > 0 && sideNumbers.some((number) => !readySet.has(number));
      });
      if (missing.length > 0) {
        const number = missing[0]!;
        const reason = notReadyReasons.get(number) ?? 'it is not in the last look';
        noLongerNeeded.push({ a: decision.a, b: decision.b, missing: number, reason, seq: decision.seq });
        continue;
      }
    }
    decisions.push(decision);
  }
  decisions.sort((x, y) => x.seq - y.seq || x.id.localeCompare(y.id));
  noLongerNeeded.sort((x, y) => x.seq - y.seq || x.a.localeCompare(y.a));
  return { decisions, noLongerNeeded };
}
