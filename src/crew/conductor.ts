import { ask, type AskDeps } from './ask.js';

export interface SentenceChoice {
  id: string;
  text: string;
}

export interface Announced {
  ids: string[];
  why: string;
  from: 'agent' | 'template';
}

export const CONDUCTOR_INSTRUCTIONS = [
  'You decide what a tired maintainer reads first.',
  'You get a list of sentences, each with an id and its exact text.',
  'Choose up to three ids, in the order that matters most to this maintainer this morning.',
  'Answer with one JSON object with ids (an array of up to three ids from the list) and why (one sentence, for the ledger only).',
].join(' ');

const FALLBACK = ['decide', 'repaired', 'gate'];

function offerable(sentences: readonly SentenceChoice[]): SentenceChoice[] {
  return sentences.filter((sentence) => sentence.id !== 'ready-train' && sentence.id !== 'no-train');
}

function fallbackIds(sentences: readonly SentenceChoice[]): string[] {
  const present = new Set(sentences.map((sentence) => sentence.id));
  const picked = FALLBACK.filter((id) => present.has(id));
  if (picked.length > 0) return picked;
  return sentences.length > 0 ? [sentences[0]!.id] : [];
}

function sentenceCount(text: string): number {
  return text
    .split(/[.!?]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '').length;
}

function parseChoice(sentences: readonly SentenceChoice[]): (value: unknown) => { ids: string[]; why: string } {
  const known = new Set(sentences.map((sentence) => sentence.id));
  return (value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('The answer must be a JSON object with ids and why.');
    }
    const record = value as Record<string, unknown>;
    const raw = record.ids ?? record.picks;
    if (!Array.isArray(raw)) throw new Error('ids must be an array of sentence ids.');
    if (raw.length > 3) throw new Error('Choose at most three ids.');
    const ids: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string' || !known.has(item)) {
        throw new Error(`Unknown sentence id: ${String(item)}.`);
      }
      if (!ids.includes(item)) ids.push(item);
    }
    if (ids.length === 0 && sentences.length > 0) throw new Error('Choose at least one id.');
    const why = typeof record.why === 'string' ? record.why.trim() : '';
    if (why === '') throw new Error('why must be one sentence.');
    if (sentenceCount(why) > 1) throw new Error('why must be one sentence.');
    return { ids, why };
  };
}

export function conductorFallback(sentences: readonly SentenceChoice[]): Announced {
  const offered = offerable(sentences);
  return { ids: fallbackIds(offered), why: '', from: 'template' };
}

export async function announce(
  deps: AskDeps,
  sentences: readonly SentenceChoice[],
): Promise<Announced> {
  const offered = offerable(sentences);
  if (offered.length === 0) return conductorFallback(offered);
  const asked = await ask(deps, {
    role: 'conductor',
    instructions: CONDUCTOR_INSTRUCTIONS,
    data: { sentences: offered.map(({ id, text }) => ({ id, text })) },
    parse: parseChoice(offered),
  });
  if (asked.value === null) return conductorFallback(offered);
  return { ids: asked.value.ids, why: asked.value.why, from: 'agent' };
}
