import type { Entry } from '../ledger/ledger.js';
import { joinWithAnd } from '../util/text.js';
import { arr, carId, idNumbers, obj, str, strings, type Obj } from './facts-helpers.js';
import type { LeftOutFact, RivalFact } from './facts-types.js';

function pairParts(raw: Obj, id: string): { a: string; b: string } {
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
    } else if (id.includes('+')) {
      const parts = id.split('+');
      a = parts[0] ?? '';
      b = parts[1] ?? '';
    }
  }
  return { a, b };
}

function rivalItem(raw: Obj, seq: number, titles: Map<string, string>): RivalFact | null {
  const verdict =
    str(raw.verdict) ||
    str(raw.clashKind) ||
    str(raw.detectiveKind) ||
    str(raw.resultKind) ||
    str(raw.result) ||
    str(raw.kind);
  if (verdict !== 'same-fix') return null;
  const id = str(raw.id) || str(raw.pair) || str(raw.pairKey) || str(raw.key) || `${str(raw.a)}+${str(raw.b)}`;
  const { a, b } = pairParts(raw, id);
  if (a === '' && b === '') return null;
  const cross = obj(raw.cross);
  const sentence =
    str(raw.sentence) ||
    str(raw.crossSentence) ||
    str(raw.crossTest) ||
    str(raw.crossTestSentence) ||
    (typeof raw.cross === 'string' ? raw.cross : '') ||
    str(cross?.sentence);
  const why = str(raw.why) || str(raw.reason);
  const titleList = arr(raw.titles).map(str);
  const aRecord = obj(raw.a);
  const bRecord = obj(raw.b);
  return {
    id: id || `${a}+${b}`,
    a,
    b,
    aTitle: str(raw.aTitle) || str(aRecord?.title) || titleList[0] || titles.get(a) || '',
    bTitle: str(raw.bTitle) || str(bRecord?.title) || titleList[1] || titles.get(b) || '',
    sentence,
    why,
    seq,
  };
}

function rivalItems(entry: Entry): Obj[] {
  const out: Obj[] = [];
  const push = (value: unknown): void => {
    const record = obj(value);
    if (record !== null) out.push(record);
  };
  push(entry);
  for (const key of ['rivals', 'needsPerson', 'pairs']) for (const item of arr(entry[key])) push(item);
  for (const key of ['result', 'detective', 'verdictPair', 'rival', 'cross']) push(entry[key]);
  return out;
}

export function readRivals(entries: readonly Entry[], titles: Map<string, string>): RivalFact[] {
  const map = new Map<string, RivalFact>();
  for (const entry of entries) {
    for (const item of rivalItems(entry)) {
      const rival = rivalItem(item, entry.seq, titles);
      if (rival !== null) map.set(rival.id, rival);
    }
  }
  return [...map.values()].sort((a, b) => a.seq - b.seq);
}

function whyText(why: unknown): string {
  if (typeof why === 'string') return why;
  const record = obj(why);
  if (record === null) return 'It could not board the train.';
  const kind = str(record.kind);
  const files = strings(record.files);
  const failures = strings(record.failures);
  const issues = strings(record.issues);
  if (kind === 'text') {
    return files.length > 0 ? `It clashes with the train in ${files.join(', ')}.` : 'It clashes with the train.';
  }
  if (kind === 'stale') {
    const which = failures.length > 0 ? `: ${failures.join(', ')}` : '';
    return `It fails on its own on this base${which}.`;
  }
  if (kind === 'hidden-pair') {
    const withId = str(record.with);
    const runs = arr(record.runs);
    let count = failures.length;
    if (count === 0) {
      for (const run of runs) {
        const item = obj(run);
        if (item !== null && str(item.light) === 'red') count = strings(item.failures).length;
      }
    }
    const what = count > 0 ? `fails ${count} ${count === 1 ? 'test' : 'tests'}` : 'fails';
    return `${what} together with ${withId || 'another pull request'}`;
  }
  if (kind === 'crowd') {
    const withIds = strings(record.with);
    const which = failures.length > 0 ? `: ${failures.join(', ')}` : '';
    return `It fails with ${joinWithAnd(withIds) || 'the other cars'}${which}.`;
  }
  if (kind === 'gate') {
    const reason = str(record.reason).replace(/^The quality gate failed:\s*/, '').replace(/\.$/, '');
    if (reason !== '') return `It was left out: ${reason}.`;
    return issues.length > 0 ? `The quality gate stopped it: ${issues.join('; ')}.` : 'The quality gate stopped it.';
  }
  return str(record.reason) || 'It could not board the train.';
}

function addLeftOut(
  map: Map<string, LeftOutFact>,
  id: string,
  reason: string,
  seq: number,
  titles: Map<string, string>,
  issues: string[] = [],
): void {
  if (id === '') return;
  const numbers = idNumbers(id);
  const title =
    titles.get(id) ||
    (numbers.length > 0 ? (titles.get(String(numbers[0])) ?? '') : '') ||
    '';
  for (const number of numbers) {
    const key = String(number);
    if (!map.has(key)) {
      map.set(key, { id: key, numbers: [number], title: titles.get(key) || title, reason, issues, seq });
    }
  }
  if (numbers.length === 0) {
    map.set(id, { id, numbers: [], title: titles.get(id) || '', reason, issues, seq });
  }
}

export function readLeftOut(
  entries: readonly Entry[],
  titles: Map<string, string>,
  rivals: readonly RivalFact[],
): LeftOutFact[] {
  const map = new Map<string, LeftOutFact>();
  for (const entry of entries) {
    if (entry.kind === 'train.dropped') {
      const id = carId(entry.id !== undefined ? entry.id : entry.car);
      const why = obj(entry.why);
      addLeftOut(map, id, whyText(entry.why), entry.seq, titles, why === null ? [] : strings(why.issues));
    }
    if (entry.kind === 'round.done') {
      for (const item of arr(entry.dropped)) {
        const record = obj(item) ?? {};
        const id = carId(record.id !== undefined ? record.id : record.car);
        const why = obj(record.why);
        addLeftOut(map, id, whyText(record.why ?? record.reason), entry.seq, titles, why === null ? [] : strings(why.issues));
      }
      for (const item of arr(entry.needsPerson)) {
        const record = obj(item) ?? {};
        const id = carId(record.id !== undefined ? record.id : record);
        addLeftOut(map, id, str(record.reason) || whyText(record), entry.seq, titles);
      }
    }
    if (entry.kind === 'round.looked') {
      for (const item of arr(entry.notReady)) {
        const record = obj(item);
        if (record === null) continue;
        addLeftOut(map, str(record.number), str(record.reason) || 'It was not ready.', entry.seq, titles);
      }
    }
  }
  for (const rival of rivals) {
    for (const number of [rival.a, rival.b]) {
      if (number !== '' && !map.has(number)) {
        const reason = rival.why || 'A person must pick one of the two pull requests.';
        addLeftOut(map, number, reason, rival.seq, titles);
      }
    }
  }
  return [...map.values()].sort((a, b) => a.seq - b.seq);
}
