import { shorten } from '../util/text.js';
import { ask, type AskDeps } from './ask.js';

export interface Announced {
  headline: string;
  text: string;
  from: 'agent' | 'template';
}

const INSTRUCTIONS = [
  'You are the station announcer for a night train of pull requests.',
  'The headline is one plain sentence in sentence case that starts with what the maintainer cares about: how many pull requests can land now, or, if none, the main reason.',
  'Put that sentence in headline, and up to three short plain sentences in text.',
  'No counts in a row.',
  'Use only numbers that appear in the facts, written in digits or in words from one to twenty.',
  'Do not use exclamation marks, links, the at sign or the hash sign.',
  'Good headline examples: "Three pull requests can land now.", "One pull request can land now after the repair.", "Nothing can land yet because the checks did not finish."',
  'Answer with one JSON object with keys headline and text.',
].join(' ');

const NUMBER_TOKEN = /(?:\d+(?:\.\d+)?|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b)/gi;

const WORD_NUMBERS: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
  twenty: '20',
};

interface Allowed {
  exact: Set<string>;
  numbers: Set<string>;
}

function allowedFrom(facts: Record<string, number | string>): Allowed {
  const exact = new Set<string>();
  const numbers = new Set<string>();
  for (const value of Object.values(facts)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      exact.add(String(value));
      numbers.add(String(value));
    } else if (typeof value === 'string') {
      const text = value.trim();
      exact.add(text);
      if (/^-?\d+(?:\.\d+)?$/.test(text)) numbers.add(String(Number(text)));
    }
  }
  return { exact, numbers };
}

function formatProblem(text: string): string {
  if (text.includes('!')) return 'the answer has an exclamation mark';
  if (text.includes('@')) return 'the answer has an at sign';
  if (text.includes('#')) return 'the answer has a hash sign';
  if (/https?:\/\/|www\./i.test(text)) return 'the answer has a link';
  return '';
}

function numberProblem(text: string, allowed: Allowed): string {
  const digits = text.match(/\d{1,2}:\d{2}|\d+(?:\.\d+)?/g) ?? [];
  for (const token of digits) {
    if (token.includes(':')) {
      if (!allowed.exact.has(token)) return `the answer mentions ${token}, which is not in the facts`;
      continue;
    }
    const normalized = String(Number(token));
    if (!allowed.exact.has(token) && !allowed.numbers.has(normalized)) {
      return `the answer mentions ${token}, which is not in the facts`;
    }
  }
  const words = text.match(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/gi) ?? [];
  for (const word of words) {
    const normalized = WORD_NUMBERS[word.toLowerCase()]!;
    if (!allowed.numbers.has(normalized)) {
      return `the answer mentions ${word}, which is not in the facts`;
    }
  }
  return '';
}

function sentenceCount(text: string): number {
  return text
    .split(/[.!?]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '').length;
}

function sentenceCaseProblem(text: string): string {
  const trimmed = text.trim();
  if (/^[a-z]/.test(trimmed)) return 'headline must start in sentence case';
  const words = trimmed.split(/\s+/).filter((word) => word !== '');
  let capitals = 0;
  for (let index = 1; index < words.length; index += 1) {
    const letter = /[A-Za-z]/.exec(words[index]!)?.[0];
    if (letter !== undefined && letter === letter.toUpperCase()) capitals += 1;
  }
  return capitals >= 2 ? 'headline must be in sentence case' : '';
}

function countsInRowProblem(text: string): string {
  const matches = [...text.matchAll(NUMBER_TOKEN)];
  for (let index = 1; index < matches.length; index += 1) {
    const previous = matches[index - 1]!;
    const current = matches[index]!;
    const between = text.slice((previous.index ?? 0) + previous[0].length, current.index ?? 0);
    const words = between.split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word));
    if (words.length <= 4) return 'the answer lists counts in a row';
  }
  return '';
}

function parseAnswer(facts: Record<string, number | string>): (value: unknown) => { headline: string; text: string } {
  const allowed = allowedFrom(facts);
  return (value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('The answer must be a JSON object with headline and text.');
    }
    const record = value as Record<string, unknown>;
    if (typeof record.headline !== 'string' || record.headline.trim() === '') {
      throw new Error('headline must be a non-empty string.');
    }
    if (typeof record.text !== 'string' || record.text.trim() === '') {
      throw new Error('text must be a non-empty string.');
    }
    const headline = shorten(record.headline, 200);
    const text = record.text.trim();
    for (const part of [headline, text]) {
      const problem = formatProblem(part);
      if (problem !== '') throw new Error(`${problem}.`);
    }
    if (sentenceCount(text) > 4) throw new Error('text must be up to four sentences.');
    if (sentenceCount(headline) > 1) throw new Error('headline must be one sentence.');
    const caseProblem = sentenceCaseProblem(headline);
    if (caseProblem !== '') throw new Error(`${caseProblem}.`);
    for (const part of [headline, text]) {
      const rowProblem = countsInRowProblem(part);
      if (rowProblem !== '') throw new Error(`${rowProblem}.`);
    }
    const number = numberProblem(`${headline} ${text}`, allowed);
    if (number !== '') throw new Error(`${number}.`);
    return { headline, text };
  };
}

function clean(value: string): string {
  return value
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/www\.\S+/gi, '')
    .replace(/[!@#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function template(facts: Record<string, number | string>): Announced {
  const entries = Object.entries(facts).map(([key, value]) => `${clean(key)} is ${clean(String(value))}`);
  const detail = entries.length === 0 ? 'The line is quiet tonight.' : `${entries.join('; ')}.`;
  return {
    headline: 'The First Train night report',
    text: `Here is the night report. ${detail}`,
    from: 'template',
  };
}

export async function announce(
  deps: AskDeps,
  facts: Record<string, number | string>,
): Promise<Announced> {
  const asked = await ask(deps, {
    role: 'conductor',
    instructions: INSTRUCTIONS,
    data: { facts },
    parse: parseAnswer(facts),
  });
  if (asked.value === null) return template(facts);
  return { headline: asked.value.headline, text: asked.value.text, from: 'agent' };
}
