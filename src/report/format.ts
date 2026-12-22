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

export function gapText(facts: Facts): string {
  const count = facts.gaps.length;
  const gaps = plural(count, 'gap', 'gaps');
  const base = `${count} ${gaps}, ${facts.gapSeconds} seconds in all.`;
  if (count === 0) return base;
  return `${base} The computer slept through them, and the hours running leave them out.`;
}

export function formatWhen(at: string): string {
  const match = at.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?/);
  if (match === null) return at;
  const time = match[3] === undefined ? match[2]! : `${match[2]}:${match[3]}`;
  return `${match[1]} ${time} UTC`;
}

export function plainSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean === '') return '';
  const first = clean[0]!.toUpperCase() + clean.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

export function firstSentence(text: string): string {
  const clean = plainSentence(text);
  const end = clean.indexOf('. ');
  return end === -1 ? clean : clean.slice(0, end + 1);
}

export function sentenceCount(text: string): number {
  return (text.match(/[.!?](?:\s|$)/g) ?? []).length;
}

export function usableWords(words: ReportWords | null): words is ReportWords {
  if (words === null || words.headline.trim() === '' || words.text.trim() === '') return false;
  const count = sentenceCount(words.text.trim());
  return count >= 1 && count <= 2;
}

export function capWords(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, Math.max(1, max - 3));
  const space = cut.lastIndexOf(' ');
  const base = (space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '');
  return `${base}...`;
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
      text: 'This run is still running. This is what has happened so far.',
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
  return {
    headline: 'The train did not leave',
    text: 'Nothing is ready to merge. Here is what the night did and what needs a decision.',
    from: 'template',
  };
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
