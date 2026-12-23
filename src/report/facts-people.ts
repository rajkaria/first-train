import type { Entry } from '../ledger/ledger.js';
import { joinWithAnd } from '../util/text.js';
import { arr, carId, idNumbers, num, obj, str, strings, type Obj } from './facts-helpers.js';
import type { LookState } from './facts-train.js';
import type { DecisionFact, HiddenPairFact, LeftOutFact, RepairFact, RivalFact } from './facts-types.js';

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
  onTrain: ReadonlySet<number>,
  issues: string[] = [],
): void {
  if (id === '') return;
  const numbers = idNumbers(id);
  const title =
    titles.get(id) ||
    (numbers.length > 0 ? (titles.get(String(numbers[0])) ?? '') : '') ||
    '';
  for (const number of numbers) {
    if (onTrain.has(number)) continue;
    const key = String(number);
    if (!map.has(key)) {
      map.set(key, { id: key, numbers: [number], title: titles.get(key) || title, reason, issues, seq });
    }
  }
  if (numbers.length === 0) {
    map.set(id, { id, numbers: [], title: titles.get(id) || '', reason, issues, seq });
  }
}

function addDropped(
  map: Map<string, LeftOutFact>,
  seq: number,
  rawId: unknown,
  rawWhy: unknown,
  titles: Map<string, string>,
  onTrain: ReadonlySet<number>,
): void {
  const id = carId(rawId);
  if (idNumbers(id).length > 1) return;
  const why = obj(rawWhy);
  addLeftOut(map, id, whyText(rawWhy), seq, titles, onTrain, why === null ? [] : strings(why.issues));
}

export interface LeftOutContext {
  look: LookState;
  onTrain: ReadonlySet<number>;
  hasTrain: boolean;
  hiddenPairs: readonly HiddenPairFact[];
  repairs: readonly RepairFact[];
  decisions: readonly DecisionFact[];
}

function gateBlameMap(entries: readonly Entry[]): Map<number, Obj> {
  const map = new Map<number, Obj>();
  const put = (number: number, why: Obj): void => {
    if (number > 0) map.set(number, why);
  };
  const addDrop = (rawId: unknown, rawWhy: unknown): void => {
    const why = obj(rawWhy);
    if (why === null || str(why.kind) !== 'gate') return;
    const numbers = idNumbers(carId(rawId));
    if (numbers.length === 1) put(numbers[0]!, why);
  };
  for (const entry of entries) {
    if (entry.kind === 'train.dropped') addDrop(entry.id !== undefined ? entry.id : entry.car, entry.why);
    if (entry.kind === 'round.done') {
      for (const item of arr(entry.dropped)) {
        const record = obj(item) ?? {};
        addDrop(record.id !== undefined ? record.id : record.car, record.why);
      }
      for (const item of arr(entry.needsPerson)) {
        const record = obj(item);
        if (record === null) continue;
        const blame = num(record.gateBlame);
        if (blame > 0 && !map.has(blame)) {
          put(blame, { kind: 'gate', reason: str(record.reason) || 'The quality gate stopped it.' });
        }
      }
    }
    if (entry.kind === 'gate.blamed') {
      const pull = num(entry.pullRequest);
      if (pull > 0) put(pull, { kind: 'gate', reason: str(entry.reason) });
    }
    if (entry.kind === 'repair.done') {
      const blame = num(entry.gateBlame);
      if (blame > 0 && !map.has(blame)) {
        put(blame, { kind: 'gate', reason: str(entry.reason) || 'The quality gate stopped it.' });
      }
    }
  }
  return map;
}

function hiddenReason(
  number: number,
  hiddenPairs: readonly HiddenPairFact[],
  onTrain: ReadonlySet<number>,
): string | null {
  const id = String(number);
  for (const pair of hiddenPairs) {
    let other = '';
    if (pair.a === id && onTrain.has(Number(pair.b))) other = pair.b;
    else if (pair.b === id && onTrain.has(Number(pair.a))) other = pair.a;
    if (other === '') continue;
    const count = pair.failures.length;
    const what = count > 0 ? `fails ${count} ${count === 1 ? 'test' : 'tests'}` : 'fails';
    return `${what} together with ${other}`;
  }
  return null;
}

function repairedPartners(repairs: readonly RepairFact[]): Map<number, string> {
  const latest = new Map<string, RepairFact>();
  for (const repair of repairs) latest.set(repair.id, repair);
  const map = new Map<number, string>();
  for (const repair of latest.values()) {
    if (repair.outcome !== 'repaired') continue;
    const numbers = idNumbers(repair.id);
    if (numbers.length !== 2) continue;
    map.set(numbers[0]!, String(numbers[1]));
    map.set(numbers[1]!, String(numbers[0]));
  }
  return map;
}

function clashPartners(
  number: number,
  clashes: LookState['clashes'],
  onTrain: ReadonlySet<number>,
): number[] {
  const out = new Set<number>();
  for (const clash of clashes) {
    if (clash.soft === true) continue;
    const a = Number(clash.a);
    const b = Number(clash.b);
    if (a === number && onTrain.has(b)) out.add(b);
    else if (b === number && onTrain.has(a)) out.add(a);
  }
  return [...out].sort((x, y) => x - y);
}

function decisionPartner(number: number, decisions: readonly DecisionFact[]): string | null {
  const id = String(number);
  for (const decision of decisions) {
    if (decision.a === id) return decision.b;
    if (decision.b === id) return decision.a;
  }
  return null;
}

function snapshotFor(
  entries: readonly Entry[],
  number: number,
  seq: number,
  containing: Entry | null,
): { base: string; head: string } {
  let source: Entry | null = containing;
  if (source === null) {
    source = entries.find((entry) => entry.kind === 'round.done' && entry.seq > seq) ?? null;
  }
  if (source === null) {
    for (const entry of entries) {
      if (entry.kind === 'round.looked' && entry.seq <= seq) source = entry;
    }
  }
  if (source === null) return { base: '', head: '' };
  const heads = obj(source.heads);
  return { base: str(source.baseSha), head: str(heads?.[String(number)]) };
}

function staleReasons(entries: readonly Entry[], look: LookState): Map<number, string> {
  const map = new Map<number, string>();
  const consider = (
    rawId: unknown,
    rawWhy: unknown,
    seq: number,
    containing: Entry | null,
  ): void => {
    const why = obj(rawWhy);
    if (why === null || str(why.kind) !== 'stale') return;
    const numbers = idNumbers(carId(rawId));
    if (numbers.length !== 1) return;
    const number = numbers[0]!;
    const failures = strings(why.failures);
    if (failures.length === 0) return;
    const snapshot = snapshotFor(entries, number, seq, containing);
    const lastHead = look.heads[String(number)] ?? '';
    if (look.baseSha === '' || lastHead === '') return;
    if (snapshot.base !== look.baseSha || snapshot.head !== lastHead) return;
    const tests = failures.filter((failure) => failure.includes(' > ')).length;
    const checks = [...new Set(failures.filter((failure) => !failure.includes(' > ')))];
    const parts: string[] = [];
    if (tests > 0) parts.push(`${tests} ${tests === 1 ? 'test' : 'tests'}`);
    if (checks.length > 0) parts.push(`the ${joinWithAnd(checks)} ${checks.length === 1 ? 'check' : 'checks'}`);
    map.set(number, `It fails ${joinWithAnd(parts)} by itself`);
  };
  for (const entry of entries) {
    if (entry.kind === 'train.dropped') {
      consider(entry.id !== undefined ? entry.id : entry.car, entry.why, entry.seq, null);
    }
    if (entry.kind === 'round.done') {
      for (const item of arr(entry.dropped)) {
        const record = obj(item) ?? {};
        const rawId = record.id !== undefined ? record.id : record.car;
        const rawWhy = record.why ?? record.reason;
        consider(rawId, rawWhy, entry.seq, entry);
      }
    }
  }
  return map;
}

function readyReason(
  number: number,
  context: LeftOutContext,
  gates: Map<number, Obj>,
  repaired: Map<number, string>,
  stale: Map<number, string>,
): string {
  const gate = gates.get(number);
  if (gate !== undefined) return whyText(gate);
  const staleReason = stale.get(number);
  if (staleReason !== undefined) return staleReason;
  const hidden = hiddenReason(number, context.hiddenPairs, context.onTrain);
  if (hidden !== null) return hidden;
  const partner = repaired.get(number);
  if (partner !== undefined && !context.onTrain.has(Number(partner))) {
    const partnerNumbers = new Set([String(number), partner]);
    for (const pair of context.hiddenPairs) {
      const droppedNumbers = idNumbers(pair.dropped).map(String);
      if (droppedNumbers.length !== 2 || !droppedNumbers.every((item) => partnerNumbers.has(item))) continue;
      const keptNumber = Number(pair.kept);
      if (!Number.isFinite(keptNumber) || !context.onTrain.has(keptNumber)) continue;
      const count = pair.failures.length;
      const what = count > 0 ? `fails ${count} ${count === 1 ? 'test' : 'tests'}` : 'fails';
      return `Repaired with ${partner}, but the repaired pair ${what} together with ${pair.kept}, which is on the train`;
    }
    const clashSet = new Set<number>(clashPartners(number, context.look.clashes, context.onTrain));
    for (const other of clashPartners(Number(partner), context.look.clashes, context.onTrain)) clashSet.add(other);
    const clashNumbers = [...clashSet].sort((a, b) => a - b).map(String);
    if (clashNumbers.length > 0) {
      const are = clashNumbers.length === 1 ? 'is' : 'are';
      return `Repaired with ${partner}, but the repaired pair clashes with ${joinWithAnd(clashNumbers)}, which ${are} on the train`;
    }
  }
  const decided = decisionPartner(number, context.decisions);
  if (decided !== null) return `It waits for a decision with ${decided}`;
  const clashNumbers = clashPartners(number, context.look.clashes, context.onTrain).map(String);
  if (clashNumbers.length > 0) return `It clashes with ${joinWithAnd(clashNumbers)} on the train`;
  return 'It did not fit on this train';
}

export function readLeftOut(
  entries: readonly Entry[],
  titles: Map<string, string>,
  context: LeftOutContext,
): LeftOutFact[] {
  const map = new Map<string, LeftOutFact>();
  const gates = gateBlameMap(entries);
  const repaired = repairedPartners(context.repairs);
  const stale = staleReasons(entries, context.look);
  const lookSeq = context.look.seq ?? entries[entries.length - 1]?.seq ?? 0;
  if (context.hasTrain) {
    for (const number of context.look.readyNumbers) {
      if (context.onTrain.has(number)) continue;
      addLeftOut(map, String(number), readyReason(number, context, gates, repaired, stale), lookSeq, titles, context.onTrain);
    }
  }
  for (const [number, why] of gates) {
    addLeftOut(map, String(number), whyText(why), lookSeq, titles, context.onTrain, strings(why.issues));
  }
  for (const item of context.look.notReady) {
    addLeftOut(map, String(item.number), item.reason, lookSeq, titles, context.onTrain);
  }
  if (!context.look.known) {
    for (const entry of entries) {
      if (entry.kind === 'train.dropped') {
        addDropped(map, entry.seq, entry.id !== undefined ? entry.id : entry.car, entry.why, titles, context.onTrain);
      }
      if (entry.kind === 'round.done') {
        for (const item of arr(entry.dropped)) {
          const record = obj(item) ?? {};
          addDropped(
            map,
            entry.seq,
            record.id !== undefined ? record.id : record.car,
            record.why ?? record.reason,
            titles,
            context.onTrain,
          );
        }
      }
    }
  }
  return [...map.values()].sort((a, b) => a.seq - b.seq);
}
