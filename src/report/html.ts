import type { Facts } from './facts.js';
import { headlineSentence } from './sentences.js';
import type { CrossTableFact } from './facts-types.js';
import { escapeHtml, formatUsd, plural, safeHref } from './format.js';
import { joinWithAnd } from '../util/text.js';
import { CSS } from './html-css.js';
import { clashMap, EDGE_LEGEND, NODE_LEGEND } from './svg.js';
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
  sourceLine,
  wrongItems,
  type DecisionView,
} from './view.js';

export interface HtmlWords {
  headline: string;
  text: string;
}


function h(text: string): string {
  return escapeHtml(text);
}

function linkOrText(url: string, text: string): string {
  const href = safeHref(url);
  if (href === '') return h(text);
  return `<a href="${h(href)}" rel="noreferrer">${h(text)}</a>`;
}

function pullLink(facts: Facts, number: number): string {
  if (number <= 0) return '';
  if (facts.queueRepo !== facts.repo) return h(String(number));
  return linkOrText(`https://github.com/${facts.queueRepo}/pull/${number}`, String(number));
}

function ownPullLink(facts: Facts, number: number): string {
  if (number <= 0) return '';
  return linkOrText(`https://github.com/${facts.repo}/pull/${number}`, String(number));
}

function pullLinkText(facts: Facts, id: string, title: string): string {
  const number = Number(id);
  const link = /^\d+$/.test(id) && number > 0 ? pullLink(facts, number) : h(id);
  return title !== '' && title !== id ? `${link} ${h(title)}` : link;
}

function headerSection(facts: Facts, words: HtmlWords): string {
  const notes: string[] = [];
  const headline = headlineSentence(facts);
  const stated = `${headline} ${words.text}`;
  if (facts.running && !stated.includes('This run is still running.')) notes.push('<p class="lede">This run is still running.</p>');
  if (facts.cutOff && !stated.includes('cut off')) notes.push('<p class="lede">A round was cut off before it finished.</p>');
  if (facts.empty && !stated.includes('Nothing was ready to leave')) notes.push('<p class="lede">Nothing was ready to leave.</p>');
  const step = nextStep(facts);
  let next = `<div class="next none"><p>${h(step.text)}</p></div>`;
  if (step.train) {
    const href = safeHref(step.pullUrl) || (step.pull > 0 ? safeHref(`https://github.com/${facts.repo}/pull/${step.pull}`) : '');
    const button = href === '' ? `<span class="button">${h(step.text)}</span>` : `<a class="button" href="${h(href)}" rel="noreferrer">${h(step.text)}</a>`;
    const branchPart = step.branch === '' ? '' : `Branch <span class="num">${h(step.branch)}</span>`;
    const pullPart = step.pull > 0 ? `Pull request ${ownPullLink(facts, step.pull)}` : '';
    const parts = [branchPart, pullPart].filter((part) => part !== '').join('. ');
    const branch = parts === '' ? '' : `<p class="branch">${parts}.</p>`;
    next = `<div class="next">${button}${branch}</div>`;
  }
  return `<header><p class="kicker">First Train morning report</p><h1>${h(headline)}</h1><p class="lede">${h(words.text)}</p>${notes.join('')}${next}</header>`;
}

function carRow(facts: Facts, car: NonNullable<Facts['train']>['cars'][number]): string {
  const numbers = car.numbers.length > 0 ? joinWithAnd(car.numbers.map((number) => pullLink(facts, number))) : h(car.id);
  const title = car.title !== '' && car.title !== car.id ? `<span class="car-title">${h(car.title)}</span>` : '<span class="car-title"></span>';
  const author = car.author === '' ? '' : `<span class="author">${h(car.author)}</span>`;
  return `<div class="car"><span class="car-num">${numbers}</span>${title}${author}<span class="tag">${h(car.how)}</span></div>`;
}

function trainSection(facts: Facts): string {
  const train = facts.train;
  if (train === null) return '';
  const out = ['<section><h2>On the train</h2>'];
  if (train.cars.length === 0) out.push('<p class="quiet">No car is on the train.</p>');
  else out.push(`<div class="cars">${train.cars.map((car) => carRow(facts, car)).join('')}</div>`);
  if (train.checks.length > 0) {
    const checks = train.checks.map((check) => linkOrText(check.url, `${check.name}: ${check.state}`)).join(', ');
    out.push(`<p class="proof">Checks: ${checks}.</p>`);
  }
  if (train.gate === null) out.push('<p class="proof quiet">Quality gate: not set up.</p>');
  else if (train.gate.passed || train.gate.state === 'passed') {
    out.push('<p class="proof">Quality gate: passed.</p>');
  } else {
    const reason = train.gate.reason === '' ? '' : ` ${h(train.gate.reason)}`;
    out.push(`<p class="proof">Quality gate: ${linkOrText(train.gate.url, train.gate.state)}.${reason}</p>`);
  }
  out.push('</section>');
  return out.join('');
}

function hiddenSection(facts: Facts): string {
  if (facts.hiddenPairs.length === 0) return '';
  const out = ['<section><h2>Clean in git, broken together</h2>'];
  for (const pair of facts.hiddenPairs) {
    out.push(`<p>${h(hiddenPairSentence(pair))}</p>`);
    const tests = hiddenTestsText(pair);
    if (tests !== '') out.push(`<p>Tests: ${h(tests)}.</p>`);
    const links = pair.runs
      .filter((run) => safeHref(run.url) !== '')
      .map((run) => linkOrText(run.url, joinWithAnd(run.cars.map(String)) || 'check run'));
    if (links.length > 0) out.push(`<p>Checks: ${links.join(', ')}.</p>`);
    out.push(`<p>${h(hiddenAction(facts, pair))}</p>`);
  }
  out.push('</section>');
  return out.join('');
}

function crossTable(card: DecisionView, cross: CrossTableFact): string {
  return `<div class="table-wrap"><table class="cross"><thead><tr><th></th><th>tests of ${h(card.a)}</th><th>tests of ${h(card.b)}</th></tr></thead><tbody><tr><th>code of ${h(card.a)}</th><td>${h(cross.codeATestsA)}</td><td>${h(cross.codeATestsB)}</td></tr><tr><th>code of ${h(card.b)}</th><td>${h(cross.codeBTestsA)}</td><td>${h(cross.codeBTestsB)}</td></tr></tbody></table></div>`;
}

function decisionsSection(facts: Facts): string {
  const out = ['<section><h2>You decide</h2>'];
  const cards = decisionCards(facts);
  if (cards.length === 0) out.push('<p class="quiet">No pair needs a person.</p>');
  for (const card of cards) {
    const a = pullLinkText(facts, card.a, card.aTitle);
    const b = pullLinkText(facts, card.b, card.bTitle);
    const joiner = card.rival ? 'or' : 'and';
    const action = card.action === '' ? '' : `<p class="action">${h(card.action)}</p>`;
    out.push(`<article class="decide-card"><h3>${a} <span class="${joiner}">${joiner}</span> ${b}</h3><p>${h(card.reason)}</p>${action}${card.cross === null ? '' : crossTable(card, card.cross)}</article>`);
  }
  out.push('</section>');
  return out.join('');
}

function repairProof(repair: Facts['repairs'][number]): string {
  for (const url of repair.proofUrls) {
    if (/\/pull\/\d+/.test(url)) return url;
  }
  return '';
}

function repairsSection(facts: Facts): string {
  const repaired = repairedPairs(facts);
  const out = ['<section><h2>What was repaired</h2>'];
  if (repaired.length === 0) out.push('<p class="quiet">No pair was repaired.</p>');
  else {
    out.push('<div class="stack">');
    for (const repair of repaired) {
      const nums = repair.id.split('+').filter((part) => part !== '').map((part) => (/^\d+$/.test(part) ? pullLink(facts, Number(part)) : h(part))).join(' and ');
      const files = repair.files.length > 0 ? repair.files.map(h).join(', ') : 'none named';
      const proofUrl = repairProof(repair);
      const proof = proofUrl === '' ? '' : linkOrText(proofUrl, proofLabel(proofUrl));
      out.push(`<div><p><strong>${nums}</strong></p><p>${h(repair.who)}. Files: <span class="num">${files}</span>. Attempts: <span class="num">${repair.attempts}</span>. Cost: <span class="num">${formatUsd(repair.usd)}</span>.${proof === '' ? '' : ` Proof: ${proof}.`}</p></div>`);
    }
    out.push('</div>');
  }
  out.push('</section>');
  return out.join('');
}

function crewSection(facts: Facts): string {
  const line = correctionLine(facts);
  if (line === '') return '';
  return `<section><h2>The crew</h2><p>${h(line)}</p></section>`;
}

function legendHtml(): string {
  const nodes = NODE_LEGEND.map((item) => `<li><span class="legend-dot ${item.key}"></span>${h(item.label)}</li>`).join('');
  const edges = EDGE_LEGEND.map((item) => `<li><span class="legend-line ${item.key}"></span>${h(item.label)}</li>`).join('');
  return `<ul class="legend">${nodes}${edges}</ul>`;
}

function clashSection(facts: Facts): string {
  const out = ['<section><h2>Clash map</h2>', `<p class="clash-summary">${h(clashSummary(facts))}</p>`];
  out.push(clashMap(facts));
  if (facts.clashes.length > 0 || facts.hiddenPairs.length > 0) {
    out.push(legendHtml());
    if (facts.clashes.length > 0) {
      const lines = facts.clashes.map((clash) => `<li>${h(clashLine(clash))}</li>`).join('');
      const count = facts.clashes.length;
      out.push(`<details class="pairs"><summary>All ${count} ${plural(count, 'clashing pair', 'clashing pairs')}</summary><ul>${lines}</ul></details>`);
    }
  }
  out.push('</section>');
  return out.join('');
}

function leftOutSection(facts: Facts): string {
  const view = leftOutView(facts);
  const out = ['<section><h2>Left out</h2>'];
  const notes = noLongerNeededLines(facts);
  if (view.total === 0 && notes.length === 0) out.push('<p class="quiet">Nothing was left out.</p>');
  else {
    if (view.total > 0) {
      out.push(`<p>${view.total} ${plural(view.total, 'pull request was', 'pull requests were')} left out.</p>`);
    }
    for (const note of notes) out.push(`<p>${h(note)}</p>`);
    for (const group of view.groups) {
      const items = group.items.map((item) => {
        const id = item.fact.id;
        const title = item.fact.title !== '' && item.fact.title !== id ? `: ${h(item.fact.title)}` : '';
        const detail = item.detail === '' ? '' : item.fact.title !== '' && item.fact.title !== id ? `. ${h(item.detail)}` : `: ${h(item.detail)}`;
        const link = /^\d+$/.test(id) ? pullLink(facts, Number(id)) : h(id);
        return `<li>${link}${title}${detail}</li>`;
      }).join('');
      out.push(`<details class="group"${group.open ? ' open' : ''}><summary>${h(group.label)}: ${group.items.length}</summary><ul>${items}</ul></details>`);
    }
  }
  out.push('</section>');
  return out.join('');
}

function wrongSection(facts: Facts): string {
  const out = ['<section><h2>What went wrong</h2>'];
  const items = wrongItems(facts);
  if (items.length === 0) out.push('<p class="quiet">Nothing went wrong this run.</p>');
  else {
    out.push('<div class="stack">');
    for (const item of items) out.push(`<div class="mistake"><p>${h(item.text)}</p></div>`);
    out.push('</div>');
  }
  out.push('</section>');
  return out.join('');
}

function numbersSection(facts: Facts): string {
  const rows = numberRows(facts).map((row) => `<dt>${h(row.label)}</dt><dd>${h(row.value)}</dd>`).join('');
  return `<section><h2>The numbers</h2><dl class="numbers">${rows}</dl><p class="source">${h(sourceLine(facts))}</p></section>`;
}

export function renderHtml(facts: Facts, words: HtmlWords): string {
  const body = [
    headerSection(facts, words),
    trainSection(facts),
    hiddenSection(facts),
    decisionsSection(facts),
    repairsSection(facts),
    crewSection(facts),
    clashSection(facts),
    leftOutSection(facts),
    wrongSection(facts),
    numbersSection(facts),
  ].join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${h(headlineSentence(facts))}</title>
<style>${CSS}</style>
</head>
<body><main>${body}</main></body>
</html>
`;
}
