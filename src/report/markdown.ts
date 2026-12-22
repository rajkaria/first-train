import type { Facts } from './facts.js';
import { escapeMd, formatSeconds, formatUsd, gapWords, passedChecks, plural } from './format.js';

export interface MarkdownWords {
  headline: string;
  text: string;
}

function linesText(lines: string[]): string {
  return lines.join('\n');
}

function proofLabel(url: string): string {
  const match = url.match(/\/pull\/(\d+)/);
  return match === null ? 'proof' : `proof pull request ${match[1]}`;
}

function trainSection(facts: Facts): string[] {
  const out: string[] = [];
  const train = facts.train;
  const count = train === null ? 0 : train.cars.reduce((sum, car) => sum + car.numbers.length, 0);
  out.push(`## ${count} ${plural(count, 'pull request', 'pull requests')} can land now`);
  out.push('');
  if (train === null) {
    out.push(facts.empty ? 'Nothing boarded.' : 'No train is ready yet.');
    out.push('');
    return out;
  }
  out.push(`Branch: ${escapeMd(train.branch)}.`);
  if (train.pull > 0) out.push(`Train pull request: ${train.pull}.`);
  for (const car of train.cars) {
    const extra = car.numbers.length > 0 ? ` (${car.numbers.join(' and ')})` : '';
    out.push(`- ${escapeMd(car.title)}${extra}`);
  }
  const passed = passedChecks(facts);
  if (passed.length > 0) {
    out.push(`Checks passed: ${passed.map((check) => escapeMd(check.name)).join(', ')}.`);
  }
  if (train.gate === null) {
    out.push('Quality gate: not set up.');
  } else {
    out.push(`Quality gate: ${escapeMd(train.gate.state)}.`);
  }
  out.push('');
  return out;
}

function clashSection(facts: Facts): string[] {
  const out = ['## Clash map', '', 'Before:'];
  if (facts.clashes.length === 0) out.push('- No pull requests clashed.');
  for (const clash of facts.clashes) {
    const files = clash.files.length > 0 ? ` in ${escapeMd(clash.files.join(', '))}` : '';
    const soft = clash.soft === true ? ' Code can join these.' : '';
    out.push(`- ${escapeMd(clash.a)} and ${escapeMd(clash.b)} clashed${files}.${soft}`);
  }
  out.push('', 'After:');
  if (facts.clashes.length === 0) out.push('- No pull requests clashed.');
  for (const clash of facts.clashes) {
    const state = clash.soft === true ? 'code can join these' : clash.repaired ? 'repaired' : 'still clashes';
    out.push(`- ${escapeMd(clash.a)} and ${escapeMd(clash.b)}: ${state}`);
  }
  out.push('');
  return out;
}

function repairsSection(facts: Facts): string[] {
  const out = ['## Repaired pairs', ''];
  const repaired = facts.repairs.filter((item) => item.outcome === 'repaired');
  if (repaired.length === 0) {
    out.push('No pair was repaired.');
    out.push('');
    return out;
  }
  for (const repair of repaired) {
    out.push(`- ${escapeMd(repair.id)}: ${escapeMd(repair.title)}`);
    out.push(`  ${escapeMd(repair.howText)}. Files: ${escapeMd(repair.files.join(', ') || 'none named')}.`);
    out.push(`  Attempts: ${repair.attempts}. Branch: ${escapeMd(repair.branch || 'none')}. Cost: ${formatUsd(repair.usd)}.`);
    if (repair.proofUrls.length > 0) {
      out.push(`  Proof: ${repair.proofUrls.map(proofLabel).join(', ')}.`);
    }
  }
  out.push('');
  return out;
}

function rivalsSection(facts: Facts): string[] {
  const out = ['## Pick one', ''];
  if (facts.rivals.length === 0) {
    out.push('No rivals needed a person.');
    out.push('');
    return out;
  }
  for (const rival of facts.rivals) {
    out.push(`### ${escapeMd(rival.aTitle || rival.a)} or ${escapeMd(rival.bTitle || rival.b)}`);
    out.push('');
    out.push(`- ${escapeMd(rival.a)}: ${escapeMd(rival.aTitle || 'no title')}`);
    out.push(`- ${escapeMd(rival.b)}: ${escapeMd(rival.bTitle || 'no title')}`);
    if (rival.why !== '') out.push(`Reason: ${escapeMd(rival.why)}`);
    if (rival.sentence !== '') out.push(`Cross test: ${escapeMd(rival.sentence)}`);
    out.push('');
  }
  return out;
}

function leftOutSection(facts: Facts): string[] {
  const out = ['## Left out', ''];
  if (facts.leftOut.length === 0) {
    out.push('Nothing was left out.');
    out.push('');
    return out;
  }
  const count = facts.leftOut.length;
  out.push(`${count} ${plural(count, 'pull request was', 'pull requests were')} left at the platform.`);
  out.push('');
  for (const item of facts.leftOut) {
    out.push(`- ${escapeMd(item.id)}: ${escapeMd(item.title)}. ${escapeMd(item.reason)}`);
  }
  out.push('');
  return out;
}

function wrongSection(facts: Facts): string[] {
  const out = ['## What First Train itself got wrong', ''];
  if (facts.errors.length === 0 && facts.refused.length === 0) {
    out.push('First Train itself made no mistake this run.');
    out.push('');
    return out;
  }
  for (const error of facts.errors) {
    out.push(`- ${escapeMd(error.kind)}: ${escapeMd(error.message)}`);
  }
  for (const refused of facts.refused) {
    out.push(`- Repair ${escapeMd(refused.id)}, attempt ${refused.attempt}: ${escapeMd(refused.rule)} in ${escapeMd(refused.file || 'unknown file')}. ${escapeMd(refused.detail)}`);
  }
  out.push('');
  return out;
}

function numbersSection(facts: Facts): string[] {
  const out = ['## The numbers', ''];
  out.push(`- Queue: ${facts.queue.open} open, ${facts.queue.read} read, ${facts.queue.ready} ready.`);
  out.push(`- Clashes: ${facts.queue.clashPairs} pairs, ${facts.queue.clashingCars} cars that clash with at least one other.`);
  out.push(`- Checks run: ${facts.checksRun}.`);
  out.push(`- Pull requests opened: ${facts.pullsOpened}. Pull requests closed: ${facts.pullsClosed}.`);
  out.push(`- Rounds: ${facts.rounds.total}. Rounds with nothing new: ${facts.rounds.nothingNew}.`);
  out.push(`- Restarts: ${facts.restarts}. Hours running: ${facts.hoursRunning}.`);
  if (facts.gaps.length > 0) {
    out.push(`${gapWords(facts)}`);
  }
  if (facts.longestSilence !== null) {
    out.push(`- Longest silence: ${formatSeconds(facts.longestSilence.seconds)}.`);
  }
  out.push(`- Model spend: ${formatUsd(facts.spend.total)}.`);
  for (const role of facts.spend.byRole) {
    out.push(`- ${escapeMd(role.role)}: ${formatUsd(role.usd)}, ${role.tokensIn} tokens in, ${role.tokensOut} tokens out, ${role.calls} calls.`);
  }
  out.push('');
  return out;
}

function whereSection(facts: Facts): string[] {
  const out = ['## How each number can be checked', ''];
  const line = (label: string, seqs: Array<number | null | undefined>): void => {
    const clean = seqs.filter((seq): seq is number => typeof seq === 'number' && seq > 0);
    if (clean.length > 0) out.push(`- ${label}: ledger lines ${clean.join(', ')}`);
  };
  line('started and ended', [facts.started?.seq, facts.ended?.seq]);
  line('restarts', [facts.restartsSeq]);
  line('longest silence', [facts.longestSilence?.fromSeq, facts.longestSilence?.toSeq]);
  line('clock gaps', facts.gaps.map((gap) => gap.seq));
  line('rounds', facts.rounds.seqs);
  line('queue and clashes', [facts.queue.seq]);
  line('train', [facts.train?.seq]);
  line('checks', [facts.checksSeq, facts.train?.seq]);
  line('repairs', facts.repairs.map((item) => item.seq));
  line('rivals', facts.rivals.map((item) => item.seq));
  line('left out', facts.leftOut.map((item) => item.seq));
  line('refused repairs', facts.refused.map((item) => item.seq));
  line('pull requests opened', facts.pullsOpenedSeqs);
  line('pull requests closed', facts.pullsClosedSeqs);
  line('model spend', facts.spend.byRole.flatMap((role) => role.seqs));
  line('errors', facts.errors.map((item) => item.seq));
  out.push('');
  return out;
}

export function renderMarkdown(facts: Facts, words: MarkdownWords): string {
  const out: string[] = [];
  out.push(`# ${escapeMd(words.headline)}`);
  out.push('');
  out.push(escapeMd(words.text));
  out.push('');
  const stated = `${words.headline} ${words.text}`;
  if (facts.running && !stated.includes('still running')) {
    out.push('This run is still running.');
    out.push('');
  }
  if (facts.empty && !stated.includes('Nothing was ready to leave')) {
    out.push('Nothing was ready to leave.');
    out.push('');
  }
  out.push(linesText(trainSection(facts)));
  out.push(linesText(clashSection(facts)));
  out.push(linesText(repairsSection(facts)));
  out.push(linesText(rivalsSection(facts)));
  out.push(linesText(leftOutSection(facts)));
  out.push(linesText(wrongSection(facts)));
  out.push(linesText(numbersSection(facts)));
  out.push(linesText(whereSection(facts)));
  return `${out.join('\n').trim()}\n`;
}
