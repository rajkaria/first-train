import type { ClashFact, CrossTableFact, DecisionFact, Facts } from './facts.js';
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

export function decisionCards(facts: Facts): DecisionView[] {
  return facts.decisions.map((decision: DecisionFact) => ({
    a: decision.a,
    b: decision.b,
    aTitle: decision.aTitle,
    bTitle: decision.bTitle,
    rival: decision.kind === 'same-fix' || decision.kind === 'opposite',
    reason: capWords(firstSentence(decision.reason), 240),
    action: decision.action,
    cross: decision.cross,
  }));
}

export function repairedPairs(facts: Facts): Facts['repairs'] {
  return facts.repairs.filter((item) => item.outcome === 'repaired');
}

export function clashSummary(facts: Facts): string {
  const pairs = facts.queue.clashPairs;
  if (pairs === 0) return 'No pairs clash.';
  return `${pairs} ${plural(pairs, 'pair clashes', 'pairs clash')}. ${facts.queue.clashingCars} of ${facts.queue.ready} ready ${plural(facts.queue.ready, 'pull request is', 'pull requests are')} in at least one.`;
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

export function proofLabel(url: string): string {
  const match = url.match(/\/pull\/(\d+)/);
  return match === null ? 'proof' : `pull request ${match[1]}`;
}

export function leftOutView(facts: Facts): { groups: LeftOutGroup[]; total: number } {
  const groups = leftOutGroups(facts);
  return { groups, total: leftOutTotal(groups) };
}

function nameList(numbers: readonly string[]): string {
  if (numbers.length === 0) return '';
  if (numbers.length === 1) return numbers[0]!;
  return `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]!}`;
}

export function wrongItems(facts: Facts): WrongItem[] {
  const items: WrongItem[] = [];
  for (const refused of facts.refused) items.push({ kind: 'refused', text: refusedSentence(refused) });
  for (const error of facts.errors) items.push({ kind: 'error', text: errorSentence(error) });
  for (const silent of facts.unanswered) {
    const names = nameList(silent.numbers) || silent.id;
    items.push({ kind: 'sonar', text: `SonarQube did not answer for ${names}. The next round tries again.` });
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
