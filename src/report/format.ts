import type { Facts } from './facts.js';
import { escapeMarkdown } from '../util/text.js';
import { fallbackIds, headlineSentence, offeredSentences, sentenceText, sentencesHash, trueSentences } from './sentences.js';

export interface ReportWords {
  headline: string;
  text: string;
  from: string;
  ids?: string[];
  hash?: string;
  why?: string;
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
  return escapeMarkdown(text).replace(/\r?\n/g, ' ');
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
  const slept = facts.gaps.some((gap) => gap.cause === 'sleep');
  const stopped = facts.gaps.some((gap) => gap.cause === 'stopped');
  if (slept && stopped) {
    return `${base} Some are times the computer slept, some are times the run was not running. The hours running leave them out.`;
  }
  if (slept) return `${base} The computer slept through them, and the hours running leave them out.`;
  return `${base} The run was not running then, and the hours running leave it out.`;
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
  if (words === null || words.text.trim() === '') return false;
  const count = sentenceCount(words.text.trim());
  return count >= 1 && count <= 3;
}

export function capWords(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, Math.max(1, max - 3));
  const space = cut.lastIndexOf(' ');
  const base = trimTrailingPunctuation(space > 0 ? cut.slice(0, space) : cut);
  return `${base}...`;
}

function isTrailingPunctuation(ch: string): boolean {
  return ch === ' ' || ch === ',' || ch === ';' || ch === ':' || ch === '.' || ch === '-';
}

function trimTrailingPunctuation(text: string): string {
  let end = text.length;
  while (end > 0 && isTrailingPunctuation(text[end - 1]!)) end -= 1;
  return text.slice(0, end);
}

export function defaultWords(facts: Facts): ReportWords {
  const sentences = offeredSentences(facts);
  const ids = fallbackIds(sentences);
  return {
    headline: headlineSentence(facts),
    text: sentenceText(sentences, ids),
    from: 'template',
    ids,
    hash: sentencesHash(trueSentences(facts)),
    why: '',
  };
}

export function wordsFor(facts: Facts): ReportWords {
  const sentences = trueSentences(facts);
  const hash = sentencesHash(sentences);
  const headline = headlineSentence(facts);
  if (
    facts.words !== null &&
    usableWords(facts.words) &&
    facts.words.hash === hash &&
    !facts.words.text.includes(headline)
  ) {
    return { ...facts.words, headline };
  }
  return defaultWords(facts);
}


export function passedChecks(facts: Facts): { name: string; url: string }[] {
  if (facts.train === null) return [];
  return facts.train.checks.filter((check) => check.state === 'passed').map((check) => ({ name: check.name, url: check.url }));
}
