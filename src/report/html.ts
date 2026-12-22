import type { Facts } from './facts.js';
import { escapeHtml, formatSeconds, formatUsd, gapWords, passedChecks, plural, safeHref } from './format.js';
import { clashList, clashSvg } from './svg.js';

export interface HtmlWords {
  headline: string;
  text: string;
}

const CSS = `
:root{--paper:#f7f4ee;--ink:#1b1b1b;--muted:#666;--rule:#d8d2c6;--accent:#a8430b;--soft:#ece7dc}
@media(prefers-color-scheme:dark){:root{--paper:#151515;--ink:#f0ece2;--muted:#a8a296;--rule:#3b3832;--accent:#f0a35e;--soft:#22201d}}
*{box-sizing:border-box}
html{background:var(--paper);color:var(--ink)}
body{margin:0;font:17px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:800px;margin:0 auto;padding:44px 22px 70px}
header{border-bottom:3px solid var(--ink);padding-bottom:22px;margin-bottom:34px}
.kicker{font:600 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);margin:0 0 16px}
h1{font-size:clamp(2.3rem,7vw,4.2rem);line-height:1.02;letter-spacing:-.03em;margin:0 0 16px;font-weight:750}
.lede{font-size:1.22rem;max-width:58ch;margin:0;color:var(--muted)}
h2{font-size:1.55rem;letter-spacing:-.015em;line-height:1.15;margin:46px 0 14px;padding-top:12px;border-top:1px solid var(--rule)}
h3{font-size:1.1rem;margin:24px 0 8px}
p,ul{margin:0 0 14px}
ul{padding-left:20px}
li{margin:4px 0}
a{color:var(--accent)}
.button{display:inline-block;margin:8px 0 4px;padding:12px 20px;background:var(--accent);color:var(--paper);font-weight:700;text-decoration:none;border-radius:2px}
.quiet{color:var(--muted)}
.row{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:baseline}
.num{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.stack>div{border-top:1px solid var(--rule);padding:12px 0}
.stack>div:first-child{border-top:0}
.map-wrap{display:flex;gap:26px;align-items:flex-start;margin:10px 0 22px}
.map-wrap figure{margin:0;flex:0 0 250px}
.map{width:100%;height:auto;display:block}
.map text{fill:var(--ink);font:600 14px ui-monospace,SFMono-Regular,Menlo,monospace}
.map .node{fill:var(--paper);stroke:var(--ink);stroke-width:2}
.map .edge{stroke:var(--muted);stroke-width:2}
.map .edge.repaired{stroke:var(--accent);stroke-width:3;stroke-dasharray:7 5}
figcaption{font-size:.85rem;color:var(--muted);margin-top:4px}
.pick{display:grid;grid-template-columns:1fr 1fr;gap:0;border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);margin:14px 0 24px}
.pick>div{padding:14px 16px 14px 0}
.pick>div+div{padding-left:16px;border-left:1px solid var(--rule)}
.pick small{display:block;color:var(--muted);font:600 12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace}
.mistake{border-left:3px solid var(--accent);padding-left:14px;margin:10px 0}
@media(max-width:620px){.map-wrap{flex-direction:column}.pick{grid-template-columns:1fr}.pick>div+div{padding-left:0;border-left:0;border-top:1px solid var(--rule)}main{padding-top:28px}}
@media print{body{font-size:11pt}main{max-width:none;padding:0}.button{display:none}a{color:inherit;text-decoration:none}h2{break-after:avoid}.map-wrap{break-inside:avoid}}
`;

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
  return linkOrText(`https://github.com/${facts.queueRepo}/pull/${number}`, String(number));
}

function headerSection(facts: Facts, words: HtmlWords): string {
  const notes: string[] = [];
  const stated = `${words.headline} ${words.text}`;
  if (facts.running && !stated.includes('still running')) {
    notes.push('<p class="lede">This run is still running.</p>');
  }
  if (facts.empty && !stated.includes('Nothing was ready to leave')) {
    notes.push('<p class="lede">Nothing was ready to leave.</p>');
  }
  return `<header><p class="kicker">First Train morning report</p><h1>${h(words.headline)}</h1><p class="lede">${h(words.text)}</p>${notes.join('')}</header>`;
}

function trainSection(facts: Facts): string {
  const train = facts.train;
  const count = train === null ? 0 : train.cars.reduce((sum, car) => sum + car.numbers.length, 0);
  const out = [`<section><h2 class="num">${count} ${plural(count, 'pull request', 'pull requests')} can land now</h2>`];
  if (train === null) {
    out.push(`<p>${facts.empty ? 'Nothing boarded.' : 'No train is ready yet.'}</p></section>`);
    return out.join('');
  }
  const button = safeHref(train.pullUrl) !== ''
    ? `<a class="button" href="${h(safeHref(train.pullUrl))}" rel="noreferrer">Open the train pull request</a>`
    : '';
  out.push(button);
  out.push(`<div class="row"><span>Branch <span class="num">${h(train.branch)}</span></span>${train.pull > 0 ? `<span>Pull request ${pullLink(facts, train.pull)}</span>` : ''}</div>`);
  if (train.cars.length > 0) {
    out.push('<ul>');
    for (const car of train.cars) {
      const clicks = car.numbers.map((number) => pullLink(facts, number)).join(', ');
      out.push(`<li>${h(car.title)}${clicks !== '' ? ` <span class="num">(${clicks})</span>` : ''}</li>`);
    }
    out.push('</ul>');
  }
  const passed = passedChecks(facts);
  if (passed.length > 0) {
    out.push(`<p>Checks passed: ${passed.map((check) => linkOrText(check.url, check.name)).join(', ')}.</p>`);
  }
  if (train.gate === null) out.push('<p class="quiet">Quality gate: not set up.</p>');
  else out.push(`<p>Quality gate: ${linkOrText(train.gate.url, train.gate.state)}${train.gate.reason !== '' ? `. ${h(train.gate.reason)}` : '.'}</p>`);
  out.push('</section>');
  return out.join('');
}

function mapBlock(facts: Facts, after: boolean): string {
  const label = after ? 'After' : 'Before';
  const list = clashList(facts.clashes, after).map((line) => `<li>${h(line)}</li>`).join('');
  return `<div class="map-wrap"><figure>${clashSvg(facts.clashes, after)}<figcaption>${label} repairs</figcaption></figure><ul>${list}</ul></div>`;
}

function clashSection(facts: Facts): string {
  return `<section><h2>Clash map</h2>${mapBlock(facts, false)}${mapBlock(facts, true)}</section>`;
}

function repairsSection(facts: Facts): string {
  const repaired = facts.repairs.filter((item) => item.outcome === 'repaired');
  const out = ['<section><h2>Repaired pairs</h2>'];
  if (repaired.length === 0) out.push('<p class="quiet">No pair was repaired.</p></section>');
  else {
    out.push('<div class="stack">');
    for (const repair of repaired) {
      const proof = repair.proofUrls.map((url) => linkOrText(url, 'proof')).join(', ');
      out.push(`<div><strong>${h(repair.id)}: ${h(repair.title)}</strong><br>${h(repair.howText)}. Files: <span class="num">${h(repair.files.join(', ') || 'none named')}</span>.<br>Attempts: <span class="num">${repair.attempts}</span>. Branch: <span class="num">${h(repair.branch || 'none')}</span>. Cost: <span class="num">${formatUsd(repair.usd)}</span>.${proof !== '' ? ` ${proof}` : ''}</div>`);
    }
    out.push('</div></section>');
  }
  return out.join('');
}

function rivalsSection(facts: Facts): string {
  const out = ['<section><h2>Pick one</h2>'];
  if (facts.rivals.length === 0) out.push('<p class="quiet">No rivals needed a person.</p>');
  for (const rival of facts.rivals) {
    out.push(`<h3>${h(rival.aTitle || rival.a)} or ${h(rival.bTitle || rival.b)}</h3>`);
    out.push(`<div class="pick"><div><small>${h(rival.a)}</small>${h(rival.aTitle || 'no title')}</div><div><small>${h(rival.b)}</small>${h(rival.bTitle || 'no title')}</div></div>`);
    if (rival.why !== '') out.push(`<p>${h(rival.why)}</p>`);
    if (rival.sentence !== '') out.push(`<p>Cross test: ${h(rival.sentence)}</p>`);
  }
  out.push('</section>');
  return out.join('');
}

function leftOutSection(facts: Facts): string {
  const out = ['<section><h2>Left out</h2>'];
  if (facts.leftOut.length === 0) out.push('<p class="quiet">Nothing was left out.</p>');
  else {
    const count = facts.leftOut.length;
    out.push(`<p>${count} ${plural(count, 'pull request was', 'pull requests were')} left at the platform.</p><div class="stack">`);
    for (const item of facts.leftOut) {
      out.push(`<div><strong>${pullLink(facts, Number(item.id)) !== '' ? pullLink(facts, Number(item.id)) : h(item.id)}: ${h(item.title)}</strong><br>${h(item.reason)}</div>`);
    }
    out.push('</div>');
  }
  out.push('</section>');
  return out.join('');
}

function wrongSection(facts: Facts): string {
  const out = ['<section><h2>What First Train itself got wrong</h2>'];
  if (facts.errors.length === 0 && facts.refused.length === 0) {
    out.push('<p class="quiet">First Train itself made no mistake this run.</p>');
  }
  for (const error of facts.errors) {
    out.push(`<div class="mistake"><strong>${h(error.kind)}</strong><br>${h(error.message)}</div>`);
  }
  for (const refused of facts.refused) {
    out.push(`<div class="mistake"><strong>Repair ${h(refused.id)}, attempt ${refused.attempt}</strong><br>${h(refused.rule)} in ${h(refused.file || 'unknown file')}. ${h(refused.detail)}</div>`);
  }
  out.push('</section>');
  return out.join('');
}

function numbersSection(facts: Facts): string {
  const items: string[] = [];
  items.push(`Queue: <span class="num">${facts.queue.open}</span> open, <span class="num">${facts.queue.read}</span> read, <span class="num">${facts.queue.ready}</span> ready.`);
  items.push(`Clashes: <span class="num">${facts.queue.clashPairs}</span> pairs, <span class="num">${facts.queue.clashingCars}</span> cars that clash with at least one other.`);
  items.push(`Checks run: <span class="num">${facts.checksRun}</span>.`);
  items.push(`Pull requests opened: <span class="num">${facts.pullsOpened}</span>. Pull requests closed: <span class="num">${facts.pullsClosed}</span>.`);
  items.push(`Rounds: <span class="num">${facts.rounds.total}</span>. Rounds with nothing new: <span class="num">${facts.rounds.nothingNew}</span>.`);
  items.push(`Restarts: <span class="num">${facts.restarts}</span>. Hours running: <span class="num">${facts.hoursRunning}</span>.`);
  if (facts.gaps.length > 0) items.push(h(gapWords(facts)));
  if (facts.longestSilence !== null) items.push(`Longest silence: <span class="num">${formatSeconds(facts.longestSilence.seconds)}</span>.`);
  items.push(`Model spend: <span class="num">${formatUsd(facts.spend.total)}</span>.`);
  for (const role of facts.spend.byRole) {
    items.push(`${h(role.role)}: <span class="num">${formatUsd(role.usd)}</span>, <span class="num">${role.tokensIn}</span> tokens in, <span class="num">${role.tokensOut}</span> tokens out, <span class="num">${role.calls}</span> calls.`);
  }
  return `<section><h2>The numbers</h2><ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul></section>`;
}

function whereSection(facts: Facts): string {
  const rows: string[] = [];
  const add = (label: string, seqs: Array<number | null | undefined>): void => {
    const clean = seqs.filter((seq): seq is number => typeof seq === 'number' && seq > 0);
    if (clean.length > 0) rows.push(`<li>${h(label)}: ledger lines <span class="num">${clean.join(', ')}</span></li>`);
  };
  add('started and ended', [facts.started?.seq, facts.ended?.seq]);
  add('restarts', [facts.restartsSeq]);
  add('longest silence', [facts.longestSilence?.fromSeq, facts.longestSilence?.toSeq]);
  add('clock gaps', facts.gaps.map((gap) => gap.seq));
  add('rounds', facts.rounds.seqs);
  add('queue and clashes', [facts.queue.seq]);
  add('train', [facts.train?.seq]);
  add('checks', [facts.checksSeq, facts.train?.seq]);
  add('repairs', facts.repairs.map((item) => item.seq));
  add('rivals', facts.rivals.map((item) => item.seq));
  add('left out', facts.leftOut.map((item) => item.seq));
  add('refused repairs', facts.refused.map((item) => item.seq));
  add('pull requests opened', facts.pullsOpenedSeqs);
  add('pull requests closed', facts.pullsClosedSeqs);
  add('model spend', facts.spend.byRole.flatMap((role) => role.seqs));
  add('errors', facts.errors.map((item) => item.seq));
  return `<section><h2>How each number can be checked</h2><ul>${rows.join('')}</ul></section>`;
}

export function renderHtml(facts: Facts, words: HtmlWords): string {
  const body = [
    headerSection(facts, words),
    trainSection(facts),
    clashSection(facts),
    repairsSection(facts),
    rivalsSection(facts),
    leftOutSection(facts),
    wrongSection(facts),
    numbersSection(facts),
    whereSection(facts),
  ].join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(words.headline)}</title>
<style>${CSS}</style>
</head>
<body><main>${body}</main></body>
</html>
`;
}
