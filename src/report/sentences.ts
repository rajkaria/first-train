import type { Facts, LeftOutFact } from './facts.js';
import { joinWithAnd, shortHash, shorten } from '../util/text.js';

export interface Sentence {
  id: string;
  text: string;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function plain(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean === '') return '';
  const first = clean[0]!.toUpperCase() + clean.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

export function trainPullCount(facts: Facts): number {
  if (facts.train === null) return 0;
  return facts.train.cars.reduce(
    (sum, car) => sum + (car.numbers.length > 0 ? car.numbers.length : 1),
    0,
  );
}

function madeByTirion(how: string): boolean {
  return how === 'tirion' || how === 'lists+tirion';
}

export function repairedRepairs(facts: Facts): Facts['repairs'] {
  return facts.repairs.filter((item) => item.outcome === 'repaired' && madeByTirion(item.how));
}

export function repairedCount(facts: Facts): number {
  return repairedRepairs(facts).length;
}

export function joinedCount(facts: Facts): number {
  const trainCount =
    facts.train === null
      ? 0
      : facts.train.cars
          .filter((car) => car.how === 'list joined')
          .reduce((sum, car) => sum + (car.numbers.length > 0 ? car.numbers.length : 1), 0);
  const repairCount = facts.repairs
    .filter((item) => item.outcome === 'repaired' && item.how === 'lists')
    .reduce((sum, item) => {
      const parts = item.id.split('+').map((part) => part.trim()).filter((part) => part !== '');
      return sum + Math.max(1, parts.length);
    }, 0);
  return trainCount + repairCount;
}

export function decisionCount(facts: Facts): number {
  return facts.decisions.length;
}

export function sameFixPairs(facts: Facts): { a: string; b: string }[] {
  const seen = new Set<string>();
  const pairs: { a: string; b: string }[] = [];
  const add = (a: string, b: string): void => {
    if (a === '' || b === '') return;
    const key = a <= b ? `${a}+${b}` : `${b}+${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ a, b });
  };
  const bothNeeded = new Set<string>();
  for (const decision of facts.decisions) {
    const key = decision.a <= decision.b ? `${decision.a}+${decision.b}` : `${decision.b}+${decision.a}`;
    if (decision.kind === 'both-needed') bothNeeded.add(key);
    else if (decision.kind === 'same-fix') add(decision.a, decision.b);
  }
  for (const rival of facts.rivals) {
    const key = rival.a <= rival.b ? `${rival.a}+${rival.b}` : `${rival.b}+${rival.a}`;
    if (bothNeeded.has(key)) continue;
    add(rival.a, rival.b);
  }
  return pairs;
}

function isGateReason(reason: string): boolean {
  const lower = reason.trim().toLowerCase();
  return lower.startsWith('it was left out') || lower.includes('quality gate');
}

export function gateLeftOut(facts: Facts): LeftOutFact[] {
  return facts.leftOut.filter(
    (fact) => fact.numbers.length === 1 && isGateReason(fact.reason),
  );
}

function gateReason(fact: LeftOutFact): string {
  const clean = fact.reason
    .trim()
    .replace(/^It was left out:\s*/i, '')
    .replace(/^The quality gate failed:\s*/i, '')
    .replace(/\.$/, '');
  const first = clean.split('; ')[0] ?? '';
  return first.replace(/ of the new lines /g, ' of its new lines ').trim();
}

function hasGateDetail(reason: string): boolean {
  if (reason === '') return false;
  return !/^\d+ bugs, \d+ vulnerabilities, \d+ code smells$/i.test(reason);
}

function gateDetail(fact: LeftOutFact): string {
  const reason = gateReason(fact);
  if (hasGateDetail(reason)) return shorten(reason, 100);
  const issue = ((fact.issues ?? [])[0] ?? '').trim().replace(/\.$/, '');
  if (issue !== '') return shorten(issue, 100);
  return reason;
}

function durationText(seconds: number): string {
  if (seconds < 60) return `${seconds} ${plural(seconds, 'second', 'seconds')}`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} ${plural(minutes, 'minute', 'minutes')}`;
}

function hoursText(hours: number): string {
  const rounded = Math.round(hours);
  if (rounded < 1) return 'less than an hour';
  return `${rounded} ${plural(rounded, 'hour', 'hours')}`;
}

function noTrainSentence(facts: Facts): Sentence {
  const reason = facts.trainReason?.reason ?? '';
  let text = 'No train can land now. The night did not find a set that passed its checks.';
  if (reason !== '') text = `No train can land now. ${plain(reason)}`;
  else if (facts.running) text = 'No train can land now. The run is still running.';
  else if (facts.empty) text = 'No train can land now. Nothing in the queue could board.';
  return { id: 'no-train', text };
}

function pairName(id: string): string {
  const parts = id
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return joinWithAnd(parts) || id;
}

function repairedSentence(facts: Facts): Sentence | null {
  const repairs = repairedRepairs(facts);
  if (repairs.length === 0) return null;
  const names = joinWithAnd(repairs.map((repair) => pairName(repair.id)));
  return {
    id: 'repaired',
    text: `Tirion repaired ${repairs.length} ${plural(repairs.length, 'clash', 'clashes')}: ${names}.`,
  };
}

function listsSentence(facts: Facts): Sentence | null {
  const count = joinedCount(facts);
  if (count === 0) return null;
  return {
    id: 'lists',
    text: `Code joined the lists of ${count} ${plural(count, 'pull request', 'pull requests')}.`,
  };
}

function decideSentence(facts: Facts): Sentence | null {
  const count = decisionCount(facts);
  if (count === 0) return null;
  return {
    id: 'decide',
    text: `${count} ${plural(count, 'pair needs', 'pairs need')} your decision.`,
  };
}

function hiddenSentence(facts: Facts): Sentence | null {
  const pairs = facts.hiddenPairs;
  if (pairs.length === 0) return null;
  if (pairs.length === 1) {
    const pair = pairs[0]!;
    const count = pair.failures.length;
    const tests = count > 0 ? ` ${count} ${plural(count, 'test', 'tests')}` : ' tests';
    return { id: 'hidden', text: `${pair.a} and ${pair.b} merge cleanly but fail${tests} together.` };
  }
  const names = joinWithAnd(pairs.map((pair) => `${pair.a} with ${pair.b}`), true);
  return { id: 'hidden', text: `${pairs.length} pairs merge cleanly but fail tests together: ${names}.` };
}

function sameFixSentence(facts: Facts): Sentence | null {
  const pairs = sameFixPairs(facts);
  if (pairs.length === 0) return null;
  if (pairs.length === 1) {
    const pair = pairs[0]!;
    return { id: 'same-fix', text: `${pair.a} and ${pair.b} make the same fix.` };
  }
  const names = joinWithAnd(pairs.map((pair) => `${pair.a} and ${pair.b}`));
  return { id: 'same-fix', text: `${pairs.length} pairs make the same fix: ${names}.` };
}

function gateSentence(facts: Facts): Sentence | null {
  const items = gateLeftOut(facts);
  if (items.length === 0) return null;
  if (items.length === 1) {
    const item = items[0]!;
    const detail = gateDetail(item);
    const tail = detail === '' ? '.' : detail.endsWith('...') ? `: ${detail}` : `: ${detail}.`;
    return { id: 'gate', text: `SonarQube kept ${item.id} out${tail}` };
  }
  const ids = joinWithAnd(items.map((item) => item.id));
  return {
    id: 'gate',
    text: `SonarQube kept ${items.length} pull requests out: ${ids}.`,
  };
}

function restartSentence(facts: Facts): Sentence | null {
  if (facts.restarts <= 0) return null;
  return {
    id: 'restart',
    text: `The crew was stopped ${facts.restarts} ${plural(facts.restarts, 'time', 'times')} and carried on.`,
  };
}

function gapSentence(facts: Facts): Sentence | null {
  if (facts.gapSeconds <= 0) return null;
  return { id: 'gap', text: `The computer slept for ${durationText(facts.gapSeconds)}.` };
}

function quietSentence(facts: Facts): Sentence | null {
  if (facts.rounds.total === 0 || facts.rounds.nothingNew !== facts.rounds.total) return null;
  return {
    id: 'quiet',
    text: `Nothing in the queue changed for ${hoursText(facts.hoursRunning)}.`,
  };
}

function cutOffSentence(facts: Facts): Sentence | null {
  if (!facts.cutOff) return null;
  return { id: 'cut-off', text: 'A round was cut off before it finished.' };
}

function errorsSentence(facts: Facts): Sentence | null {
  const count = facts.errors.length;
  if (count === 0) return null;
  return {
    id: 'errors',
    text: `The night reported ${count} ${plural(count, 'error', 'errors')}.`,
  };
}

export function trueSentences(facts: Facts): Sentence[] {
  const out: Sentence[] = [];
  if (facts.train !== null) {
    const count = trainPullCount(facts);
    out.push({
      id: 'ready-train',
      text: `${count} ${plural(count, 'pull request can', 'pull requests can')} land now.`,
    });
  } else {
    out.push(noTrainSentence(facts));
  }
  for (const make of [
    hiddenSentence,
    repairedSentence,
    listsSentence,
    decideSentence,
    sameFixSentence,
    gateSentence,
    restartSentence,
    gapSentence,
    quietSentence,
    cutOffSentence,
    errorsSentence,
  ]) {
    const sentence = make(facts);
    if (sentence !== null) out.push(sentence);
  }
  return out;
}

export function offeredSentences(facts: Facts): Sentence[] {
  return trueSentences(facts).filter(
    (sentence) => sentence.id !== 'ready-train' && sentence.id !== 'no-train',
  );
}

export function headlineSentence(facts: Facts): string {
  const sentences = trueSentences(facts);
  const id = facts.train !== null ? 'ready-train' : 'no-train';
  return sentences.find((sentence) => sentence.id === id)?.text ?? '';
}

export function sentencesHash(sentences: readonly Sentence[]): string {
  return shortHash(...sentences.map((sentence) => `${sentence.id}\u0000${sentence.text}`));
}

export function fallbackIds(sentences: readonly Sentence[]): string[] {
  const present = new Set(sentences.map((sentence) => sentence.id));
  const picked = ['hidden', 'decide', 'repaired', 'gate'].filter((id) => present.has(id));
  if (picked.length > 0) return picked;
  return sentences.length > 0 ? [sentences[0]!.id] : [];
}

export function sentenceText(sentences: readonly Sentence[], ids: readonly string[]): string {
  const byId = new Map(sentences.map((sentence) => [sentence.id, sentence.text]));
  return ids
    .map((id) => byId.get(id) ?? '')
    .filter((text) => text !== '')
    .join(' ');
}
