import type { Facts } from './facts.js';
import { headlineSentence } from './sentences.js';
import type { CrossTableFact } from './facts-types.js';
import { escapeMd, formatUsd, plural } from './format.js';
import { joinWithAnd } from '../util/text.js';
import {
  clashLine,
  clashSummary,
  correctionLine,
  decisionCards,
  hiddenAction,
  hiddenPairSentence,
  hiddenTestsText,
  leftOutView,
  nextStep,
  noLongerNeededLines,
  numberRows,
  proofLabel,
  repairedPairs,
  wrongItems,
  type DecisionView,
} from './view.js';

export interface MarkdownWords {
  headline: string;
  text: string;
}

function md(text: string): string {
  return escapeMd(text);
}

function idTitle(id: string, title: string): string {
  return title !== '' && title !== id ? `${id} ${title}` : id;
}

function opening(facts: Facts, words: MarkdownWords): string[] {
  const headline = headlineSentence(facts);
  const out = [`# ${md(headline)}`, '', md(words.text), ''];
  const stated = `${headline} ${words.text}`;
  if (facts.running && !stated.includes('This run is still running.')) out.push('This run is still running.', '');
  if (facts.cutOff && !stated.includes('cut off')) out.push('A round was cut off before it finished.', '');
  if (facts.empty && !stated.includes('Nothing was ready to leave')) out.push('Nothing was ready to leave.', '');
  return out;
}

function nextLine(facts: Facts): string[] {
  const step = nextStep(facts);
  if (step.train) {
    const pull = step.pull > 0 ? `pull request ${step.pull}, ` : '';
    const branch = step.branch === '' ? '' : `branch \`${md(step.branch)}\``;
    return [`**${md(step.text)}:** ${pull}${branch}`.trim(), ''];
  }
  return [md(step.text), ''];
}

function carLabel(facts: Facts, car: NonNullable<Facts['train']>['cars'][number]): string {
  if (car.how === 'list joined') return 'lists joined by code';
  const repair = facts.repairs.find((item) => item.id === car.id && item.outcome === 'repaired');
  if (repair?.how === 'lists') return 'lists joined by code';
  return 'repaired by Tirion';
}

function subItem(facts: Facts, number: number): string {
  const title = facts.titles[String(number)] ?? '';
  const author = facts.authors[String(number)] ?? '';
  const text = title === '' ? String(number) : title;
  const tail = author === '' ? '' : `, ${md(author)}`;
  return `  - ${md(text)}${tail}`;
}

function carLines(facts: Facts, car: NonNullable<Facts['train']>['cars'][number]): string[] {
  const numbers = car.numbers.length > 0 ? car.numbers : [Number(car.id)];
  if (car.numbers.length > 1 || car.how === 'list joined') {
    const label = car.numbers.length > 1 ? carLabel(facts, car) : 'lists joined by code';
    const out = [`- ${joinWithAnd(numbers.map(String))}, ${label}:`];
    for (const number of numbers) out.push(subItem(facts, number));
    return out;
  }
  const title = car.title !== '' && car.title !== car.id ? ` ${md(car.title)}` : '';
  const author = car.author === '' ? '' : `, ${md(car.author)}`;
  return [`- ${joinWithAnd(numbers.map(String))}${title}${author} (${md(car.how)})`];
}

function trainSection(facts: Facts): string[] {
  const train = facts.train;
  if (train === null) return [];
  const out = ['## On the train', ''];
  if (train.cars.length === 0) out.push('No car is on the train.');
  for (const car of train.cars) out.push(...carLines(facts, car));
  if (train.checks.length > 0) {
    const checks = train.checks.map((check) => `${md(check.name)}: ${md(check.state)}`).join(', ');
    out.push(`Checks: ${checks}.`);
  }
  if (train.gate === null) out.push('Quality gate: not set up.');
  else if (train.gate.passed || train.gate.state === 'passed') out.push('Quality gate: passed.');
  else {
    const reason = train.gate.reason === '' ? '' : ` ${md(train.gate.reason)}`;
    out.push(`Quality gate: ${md(train.gate.state)}.${reason}`);
  }
  out.push('');
  return out;
}

function hiddenSection(facts: Facts): string[] {
  if (facts.hiddenPairs.length === 0) return [];
  const out = ['## Clean in git, broken together', ''];
  for (const pair of facts.hiddenPairs) {
    out.push(hiddenPairSentence(pair), '');
    const tests = hiddenTestsText(pair);
    if (tests !== '') out.push(`Tests: ${md(tests)}.`, '');
    const links = pair.runs
      .filter((run) => safeMdUrl(run.url) !== '')
      .map((run) => `[${md(joinWithAnd(run.cars.map(String)) || 'check run')}](${safeMdUrl(run.url)})`);
    if (links.length > 0) out.push(`Checks: ${links.join(', ')}.`, '');
    out.push(md(hiddenAction(facts, pair)), '');
  }
  return out;
}

function safeMdUrl(url: string): string {
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : '';
}

function crossTable(card: DecisionView, cross: CrossTableFact): string[] {
  return [
    `| | tests of ${md(card.a)} | tests of ${md(card.b)} |`,
    '|---|---|---|',
    `| code of ${md(card.a)} | ${md(cross.codeATestsA)} | ${md(cross.codeATestsB)} |`,
    `| code of ${md(card.b)} | ${md(cross.codeBTestsA)} | ${md(cross.codeBTestsB)} |`,
  ];
}

function decisionsSection(facts: Facts): string[] {
  const out = ['## You decide', ''];
  const cards = decisionCards(facts);
  if (cards.length === 0) out.push('No pair needs a person.');
  for (const card of cards) {
    const joiner = card.rival ? 'or' : 'and';
    out.push(`### ${md(idTitle(card.a, card.aTitle))} ${joiner} ${md(idTitle(card.b, card.bTitle))}`, '');
    out.push(md(card.reason), '');
    if (card.action !== '') out.push(md(card.action), '');
    if (card.cross !== null) out.push(...crossTable(card, card.cross), '');
  }
  if (cards.length === 0) out.push('');
  return out;
}

function repairProof(repair: Facts['repairs'][number]): string {
  for (const url of repair.proofUrls) {
    if (/\/pull\/\d+/.test(url)) return proofLabel(url);
  }
  return '';
}

function repairsSection(facts: Facts): string[] {
  const out = ['## What was repaired', ''];
  const repaired = repairedPairs(facts);
  if (repaired.length === 0) return [...out, 'No pair was repaired.', ''];
  for (const repair of repaired) {
    const nums = joinWithAnd(repair.id.split('+').filter((part) => part !== ''));
    const files = repair.files.length > 0 ? repair.files.map(md).join(', ') : 'none named';
    const label = repairProof(repair);
    const proof = label === '' ? '' : ` Proof: ${md(label)}.`;
    out.push(`- ${md(nums)}. ${md(repair.who)}. Files: ${files}. Attempts: ${repair.attempts}. Cost: ${formatUsd(repair.usd)}.${proof}`);
  }
  out.push('');
  return out;
}

function crewSection(facts: Facts): string[] {
  const line = correctionLine(facts);
  if (line === '') return [];
  return ['## The crew', '', md(line), ''];
}

function legendLine(): string {
  return 'Legend: circles show on the train, needs a person, left out, waiting. Lines show clash, code can join the lists, repaired, or fails only when tested together.';
}

function clashSection(facts: Facts): string[] {
  const out = ['## Clash map', '', md(clashSummary(facts))];
  if (facts.clashes.length > 0 || facts.hiddenPairs.length > 0) {
    out.push(legendLine(), '');
    if (facts.clashes.length > 0) {
      const count = facts.clashes.length;
      out.push(`<details><summary>All ${count} ${plural(count, 'clashing pair', 'clashing pairs')}</summary>`, '');
      for (const clash of facts.clashes) out.push(`- ${md(clashLine(clash))}`);
      out.push('</details>');
    }
  }
  out.push('');
  return out;
}

function leftOutSection(facts: Facts): string[] {
  const view = leftOutView(facts);
  const out = ['## Left out', ''];
  const notes = noLongerNeededLines(facts);
  if (view.total === 0 && notes.length === 0) return [...out, 'Nothing was left out.', ''];
  if (view.total > 0) {
    out.push(`${view.total} ${plural(view.total, 'pull request was', 'pull requests were')} left out.`, '');
  }
  for (const note of notes) out.push(md(note), '');
  for (const group of view.groups) {
    out.push(`<details${group.open ? ' open' : ''}><summary>${md(group.label)}: ${group.items.length}</summary>`, '');
    for (const item of group.items) {
      const id = item.fact.id;
      const title = item.fact.title !== '' && item.fact.title !== id ? `: ${md(item.fact.title)}` : '';
      const detail = item.detail === '' ? '' : item.fact.title !== '' && item.fact.title !== id ? `. ${md(item.detail)}` : `: ${md(item.detail)}`;
      out.push(`- ${md(id)}${title}${detail}`);
    }
    out.push('</details>', '');
  }
  return out;
}

function wrongSection(facts: Facts): string[] {
  const out = ['## What went wrong', ''];
  const items = wrongItems(facts);
  if (items.length === 0) return [...out, 'Nothing went wrong this run.', ''];
  for (const item of items) out.push(`- ${md(item.text)}`);
  out.push('');
  return out;
}

function numbersSection(facts: Facts): string[] {
  const out = ['## The numbers', ''];
  for (const row of numberRows(facts)) out.push(`- **${row.label}:** ${row.value}`);
  out.push('', `Every number here comes from ledger.jsonl (run ${md(facts.run)}).`, '');
  return out;
}

export function renderMarkdown(facts: Facts, words: MarkdownWords): string {
  const lines = [
    ...opening(facts, words),
    ...nextLine(facts),
    ...trainSection(facts),
    ...hiddenSection(facts),
    ...decisionsSection(facts),
    ...repairsSection(facts),
    ...crewSection(facts),
    ...clashSection(facts),
    ...leftOutSection(facts),
    ...wrongSection(facts),
    ...numbersSection(facts),
  ];
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}
