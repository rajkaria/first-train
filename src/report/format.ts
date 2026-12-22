import type { Facts } from './facts.js';

export interface ReportWords {
  headline: string;
  text: string;
  from: string;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeMd(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\\/g, '\\\\')
    .replace(/([`*_[\]()#|~])/g, '\\$1')
    .replace(/https?:\/\//gi, (match) => match.replace(':', '\\:'));
  return escaped.replace(/\r?\n/g, ' ');
}

export function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

export function safeHref(url: string): string {
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : '';
}

export function formatUsd(usd: number): string {
  return `$${String(usd)}`;
}

export function formatSeconds(seconds: number): string {
  return `${String(seconds)} seconds`;
}

export function gapWords(facts: Facts): string {
  const count = facts.gaps.length;
  const gaps = plural(count, 'gap', 'gaps');
  return `Clock gaps: ${count} ${gaps}, ${facts.gapSeconds} seconds in all. The computer slept through them, and the hours running leave them out.`;
}

export function defaultWords(facts: Facts): ReportWords {
  if (facts.empty) {
    return {
      headline: 'Nothing was ready to leave',
      text: 'The queue had no pull request that could board.',
      from: 'template',
    };
  }
  if (facts.running) {
    return {
      headline: 'The morning report',
      text: 'This run is still running. The report shows what has happened so far.',
      from: 'template',
    };
  }
  if (facts.train !== null) {
    const tail = facts.leftOut.length === 0 ? 'Every ready pull request boarded.' : 'Some pull requests were left at the platform.';
    return {
      headline: 'The morning report',
      text: `One train is ready to merge. ${tail}`,
      from: 'template',
    };
  }
  return { headline: 'The morning report', text: 'No train is ready yet. The report shows what the night did.', from: 'template' };
}

export function wordsFor(facts: Facts): ReportWords {
  if (facts.words !== null && facts.words.headline !== '' && facts.words.text !== '') {
    return { headline: facts.words.headline, text: facts.words.text, from: facts.words.from };
  }
  return defaultWords(facts);
}

export function conductorFacts(facts: Facts): Record<string, number | string> {
  const repaired = facts.repairs.filter((item) => item.outcome === 'repaired').length;
  return {
    ready: facts.queue.ready,
    open: facts.queue.open,
    read: facts.queue.read,
    clashes: facts.queue.clashPairs,
    onTrain: facts.train?.cars.length ?? 0,
    trainPull: facts.train?.pull ?? 0,
    repairs: repaired,
    rivals: facts.rivals.length,
    leftOut: facts.leftOut.length,
    rounds: facts.rounds.total,
    restarts: facts.restarts,
    errors: facts.errors.length,
  };
}

export function passedChecks(facts: Facts): { name: string; url: string }[] {
  if (facts.train === null) return [];
  return facts.train.checks.filter((check) => check.state === 'passed').map((check) => ({ name: check.name, url: check.url }));
}
