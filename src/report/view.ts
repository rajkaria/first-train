import type { ClashFact, CorrectionLeftOut, CrossTableFact, DecisionFact, Facts, HiddenPairFact } from './facts.js';
import { capWords, firstSentence, formatSeconds, formatUsd, formatWhen, gapText, plainSentence, plural } from './format.js';
import { leftOutGroups, leftOutTotal, type LeftOutGroup } from './leftout.js';
import { errorSentence, refusedSentence } from './rules.js';

export interface NextStep {
  train: boolean;
  text: string;
  branch: string;
  pullUrl: string;
  pull: number;
}

export interface DecisionView {
  a: string;
  b: string;
  aTitle: string;
  bTitle: string;
  rival: boolean;
  reason: string;
  action: string;
  cross: CrossTableFact | null;
}

export interface NumberRow {
  label: string;
  value: string;
}

export interface WrongItem {
  kind: string;
  text: string;
}

export function nextStep(facts: Facts): NextStep {
  if (facts.train !== null) {
    return {
      train: true,
      text: 'Review the train',
      branch: facts.train.branch,
      pullUrl: facts.train.pullUrl,
      pull: facts.train.pull,
    };
  }
  const reason = facts.trainReason?.reason ?? '';
  let text = 'No train is ready. The night did not find a set that passed its checks.';
  if (reason !== '') text = `No train is ready. ${plainSentence(reason)}`;
  else if (facts.running) text = 'No train is ready yet. The run is still running.';
  else if (facts.empty) text = 'No train is ready. Nothing in the queue could board.';
  return { train: false, text, branch: '', pullUrl: '', pull: 0 };
}

function decisionReasonText(reason: string): string {
  if (reason.startsWith('Both repairs were refused.')) return capWords(reason, 240);
  return capWords(firstSentence(reason), 240);
}

export function decisionCards(facts: Facts): DecisionView[] {
  return facts.decisions.map((decision: DecisionFact) => ({
    a: decision.a,
    b: decision.b,
    aTitle: decision.aTitle,
    bTitle: decision.bTitle,
    rival: decision.kind === 'same-fix' || decision.kind === 'opposite',
    reason: decision.kind === 'both-needed' ? decision.reason : decisionReasonText(decision.reason),
    action: decision.action,
    cross: decision.cross,
  }));
}

export function repairedPairs(facts: Facts): Facts['repairs'] {
  return facts.repairs.filter((item) => item.outcome === 'repaired');
}

export function clashSummary(facts: Facts): string {
  const pairs = facts.queue.clashPairs;
  const base = pairs === 0
    ? 'No pairs clash.'
    : `${pairs} ${plural(pairs, 'pair clashes', 'pairs clash')}. ${facts.queue.clashingCars} of ${facts.queue.ready} ready ${plural(facts.queue.ready, 'pull request is', 'pull requests are')} in at least one.`;
  const hidden = facts.hiddenPairs.length;
  if (hidden === 0) return base;
  return `${base} ${hidden} ${plural(hidden, 'pair fails', 'pairs fail')} only when tested together.`;
}

export function clashFileText(files: readonly string[]): string {
  if (files.length === 0) return 'no file named';
  const shown = files.slice(0, 2).join(', ');
  if (files.length <= 2) return shown;
  return `${shown} and ${files.length - 2} more`;
}

export function clashLine(clash: ClashFact): string {
  return `${clash.a} and ${clash.b}: ${clashFileText(clash.files)}`;
}

function shortTestName(failure: string): string {
  const at = failure.lastIndexOf(' > ');
  return (at === -1 ? failure : failure.slice(at + 3)).trim();
}

export function hiddenPairSentence(pair: HiddenPairFact): string {
  const count = pair.failures.length;
  const tests = count > 0 ? `${count} ${plural(count, 'test', 'tests')}` : 'tests';
  const alone = pair.proven ? ` that ${plural(count, 'passes', 'pass')} for each one alone` : '';
  return `${pair.a} and ${pair.b} merge without a conflict. Together they fail ${tests}${alone}.`;
}

export function hiddenTestsText(pair: HiddenPairFact): string {
  const names = pair.failures.map(shortTestName).filter((name) => name !== '');
  if (names.length === 0) return '';
  const shown = names.slice(0, 5);
  const rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`;
  return joinWithAndLocal(shown);
}

function joinWithAndLocal(items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function trainNumbers(facts: Facts): Set<number> {
  const onTrain = new Set<number>();
  if (facts.train !== null) {
    for (const car of facts.train.cars) for (const number of car.numbers) onTrain.add(number);
  }
  return onTrain;
}

function repairForPair(facts: Facts, pair: HiddenPairFact): Facts['repairs'][number] | null {
  let found: Facts['repairs'][number] | null = null;
  for (const repair of facts.repairs) {
    if (repair.seq <= pair.seq) continue;
    const parts = repair.id.split('+').map((part) => part.trim());
    const matches =
      (parts[0] === pair.a && parts[1] === pair.b) || (parts[0] === pair.b && parts[1] === pair.a);
    if (!matches) continue;
    if (found === null || repair.seq > found.seq) found = repair;
  }
  return found;
}

export function hiddenAction(facts: Facts, pair: HiddenPairFact): string {
  const repair = repairForPair(facts, pair);
  if (repair !== null) {
    if (repair.outcome !== 'repaired') return 'The repair was refused.';
    const where = repair.files.length > 0 ? ` in ${joinWithAndLocal(repair.files)}` : '';
    const proofUrl = repair.proofUrls.find((url) => /\/pull\/\d+/.test(url)) ?? '';
    const proof = proofUrl === '' ? '' : `: ${proofLabel(proofUrl)}`;
    let text = `Tirion repaired it${where}, and all checks and the quality gate pass${proof}.`;
    const onTrain = trainNumbers(facts);
    if (onTrain.has(Number(pair.a)) && onTrain.has(Number(pair.b))) text += ' Both are on the train.';
    return text;
  }
  const keptOnTrain = trainNumbers(facts).has(Number(pair.kept));
  return `${pair.dropped} was left out. ${pair.kept} is${keptOnTrain ? '' : ' not'} on the train.`;
}

export function proofLabel(url: string): string {
  const match = url.match(/\/pull\/(\d+)/);
  return match === null ? 'proof' : `pull request ${match[1]}`;
}

export function leftOutView(facts: Facts): { groups: LeftOutGroup[]; total: number } {
  const groups = leftOutGroups(facts);
  return { groups, total: leftOutTotal(groups) };
}

export function noLongerNeededLines(facts: Facts): string[] {
  return facts.noLongerNeeded.map(
    (item) =>
      `No longer needed: ${item.a} and ${item.b}, because ${item.missing} is not ready any more: ${item.reason}`,
  );
}

function nameList(numbers: readonly string[]): string {
  if (numbers.length === 0) return '';
  if (numbers.length === 1) return numbers[0]!;
  return `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]!}`;
}

function roleName(role: string): string {
  return role === '' ? 'Agent' : role[0]!.toUpperCase() + role.slice(1);
}

function correctionSentence(role: string, item: CorrectionLeftOut): string {
  const who = roleName(role);
  if (item.why === 'clash') {
    const seated = item.with ?? '';
    return `The ${who} seated ${seated} and ${item.id} together. They clash, so code left ${item.id} out.`;
  }
  if (item.why === 'unknown-car') {
    return `The ${who} named ${item.id}, which is not a car in this round, so code left it out.`;
  }
  if (item.why === 'repeated-car') {
    return `The ${who} named ${item.id} twice, so code left the second out.`;
  }
  if (item.why === 'no-seat') {
    return `The ${who} named ${item.id} when the seats were full, so code left it out.`;
  }
  if (item.why === 'unknown-pair') {
    return `The ${who} named repair ${item.id}, which is not a pair to repair, so code left it out.`;
  }
  if (item.why === 'repeated-pair') {
    return `The ${who} named repair ${item.id} twice, so code left the second out.`;
  }
  if (item.why === 'shared-pair') {
    return `The ${who} chose repair ${item.id} as well as a pair that shares one of its pull requests, so code left it out.`;
  }
  if (item.why === 'no-repair-slot') {
    return `The ${who} chose repair ${item.id} after the repair limit, so code left it out.`;
  }
  return `The ${who} chose ${item.id}, so code left it out.`;
}

const MAX_NAMED_CORRECTIONS = 2;

export function correctionLine(facts: Facts): string {
  const parts: string[] = [];
  for (const fact of facts.corrections) {
    for (const item of fact.leftOut) parts.push(correctionSentence(fact.role, item));
  }
  if (parts.length <= MAX_NAMED_CORRECTIONS) return parts.join(' ');
  const rest = parts.length - MAX_NAMED_CORRECTIONS;
  const named = parts.slice(0, MAX_NAMED_CORRECTIONS).join(' ');
  return `${named} Code made ${rest} more ${plural(rest, 'correction', 'corrections')}.`;
}

function stopDurationText(seconds: number): string {
  if (seconds < 60) return `${seconds} ${plural(seconds, 'second', 'seconds')}`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} ${plural(minutes, 'minute', 'minutes')}`;
}

export function wrongItems(facts: Facts): WrongItem[] {
  const items: WrongItem[] = [];
  for (const stop of facts.stops) {
    items.push({
      kind: 'stop',
      text: `The run was stopped for ${stopDurationText(stop.seconds)}, then it was started again.`,
    });
  }
  for (const refused of facts.refused) items.push({ kind: 'refused', text: refusedSentence(refused) });
  for (const error of facts.errors) items.push({ kind: 'error', text: errorSentence(error) });
  for (const silent of facts.unanswered) {
    const names = nameList(silent.numbers) || silent.id;
    items.push({ kind: 'sonar', text: `SonarQube did not answer for ${names}. The next round tries again.` });
  }
  for (const silent of facts.noAnswer) {
    const who = roleName(silent.role);
    const times = silent.count === 1 ? 'once' : `${silent.count} times`;
    items.push({
      kind: 'agent',
      text: `The ${who} did not answer ${times}. Code decided instead.`,
    });
  }
  return items;
}

export function costText(facts: Facts): string {
  const roles = facts.spend.byRole.map((role) => `${role.role} ${formatUsd(role.usd)}`).join(', ');
  if (roles === '') return `Total ${formatUsd(facts.spend.total)}.`;
  return `Total ${formatUsd(facts.spend.total)}. ${roles}.`;
}

export function numberRows(facts: Facts): NumberRow[] {
  const rows: NumberRow[] = [];
  rows.push({ label: 'Started', value: facts.started === null ? 'not recorded' : formatWhen(facts.started.at) });
  rows.push({ label: 'Ended', value: facts.ended === null ? (facts.running ? 'still running' : 'not recorded') : formatWhen(facts.ended.at) });
  rows.push({ label: 'Hours running', value: `${facts.hoursRunning} hours` });
  rows.push({ label: 'Gaps', value: gapText(facts) });
  rows.push({ label: 'Rounds', value: `${facts.rounds.total} (${facts.rounds.nothingNew} with nothing new)` });
  rows.push({ label: 'Restarts', value: `${facts.restarts}` });
  rows.push({ label: 'Checks run', value: `${facts.checksRun}` });
  rows.push({ label: 'Earlier results used again', value: `${facts.checksEarlier}` });
  rows.push({ label: 'Pull requests', value: `${facts.pullsOpened} opened, ${facts.pullsClosed} closed` });
  rows.push({ label: 'Questions to models', value: `${facts.questionsToModels}` });
  rows.push({ label: 'Cost by role', value: costText(facts) });
  rows.push({
    label: 'Longest silence',
    value: facts.longestSilence === null ? 'none' : formatSeconds(facts.longestSilence.seconds),
  });
  return rows;
}

export function sourceLine(facts: Facts): string {
  return `Every number here comes from ledger.jsonl (run ${facts.run}).`;
}
