import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '../config.js';
import type { Context } from '../context.js';
import type { Entry, Ledger } from '../ledger/ledger.js';
import { announce } from '../crew/conductor.js';
import { readFacts, type Facts } from './facts.js';
import { defaultWords, usableWords, wordsFor, type ReportWords } from './format.js';
import { fallbackIds, headlineSentence, offeredSentences, sentenceText, sentencesHash, trueSentences } from './sentences.js';
import { renderHtml } from './html.js';
import { renderMarkdown } from './markdown.js';

export interface WriteReportOptions {
  htmlFile?: string;
  mdFile?: string;
  allowModel?: boolean;
  modelKeys?: Record<string, string>;
}

export interface WrittenReport {
  facts: Facts;
  words: ReportWords;
  markdown: string;
  html: string;
  htmlFile: string;
  mdFile: string;
}

function providerOf(model: string): string {
  const colon = model.indexOf(':');
  return colon === -1 ? 'deepseek' : model.slice(0, colon);
}

function hasModelKey(config: Config, modelKeys: Record<string, string>): boolean {
  const model = config.models.crew;
  if (model === '') return false;
  const provider = providerOf(model);
  const key =
    modelKeys[provider] ??
    modelKeys[model] ??
    modelKeys[`${provider.toUpperCase()}_API_KEY`] ??
    '';
  return key.trim().length > 0;
}

export async function ensureWords(input: {
  facts: Facts;
  ledger: Ledger;
  config: Config;
  modelKeys: Record<string, string>;
  allowModel?: boolean;
}): Promise<ReportWords> {
  const sentences = trueSentences(input.facts);
  const offered = offeredSentences(input.facts);
  const hash = sentencesHash(sentences);
  const headline = headlineSentence(input.facts);
  const stored = input.facts.words;
  if (usableWords(stored) && stored.hash === hash && !stored.text.includes(headline)) {
    return { ...stored, headline };
  }
  let ids = fallbackIds(offered);
  let why = '';
  let from: 'agent' | 'template' = 'template';
  const allowed = input.allowModel !== false;
  if (allowed && offered.length > 0 && hasModelKey(input.config, input.modelKeys)) {
    const announced = await announce(
      {
        model: input.config.models.crew,
        modelKeys: input.modelKeys,
        ledger: input.ledger,
      },
      offered,
    );
    ids = announced.ids;
    why = announced.why;
    from = announced.from;
  }
  const words: ReportWords = {
    headline,
    text: sentenceText(offered, ids),
    from,
    ids,
    hash,
    why,
  };
  if (!usableWords(words)) {
    const fallback = defaultWords(input.facts);
    return fallback;
  }
  input.ledger.write('report.words', {
    headline: words.headline,
    text: words.text,
    from: words.from,
    ids: words.ids,
    hash: words.hash,
    why: words.why,
  });
  return words;
}

export async function writeReport(ctx: Context, options: WriteReportOptions = {}): Promise<WrittenReport> {
  const entries = ctx.ledger.entries();
  const facts = readFacts(entries, { queue: ctx.config.queue, repo: ctx.config.repo });
  const words = await ensureWords({
    facts,
    ledger: ctx.ledger,
    config: ctx.config,
    modelKeys: options.modelKeys ?? ctx.modelKeys,
    allowModel: options.allowModel,
  });
  const markdown = renderMarkdown(facts, words);
  const html = renderHtml(facts, words);
  const htmlFile = options.htmlFile ?? join(ctx.runDir, 'report.html');
  const mdFile = options.mdFile ?? join(ctx.runDir, 'report.md');
  await writeFile(htmlFile, html, 'utf8');
  await writeFile(mdFile, markdown, 'utf8');
  return { facts, words, markdown, html, htmlFile, mdFile };
}

export async function writeReportFromEntries(input: {
  entries: readonly Entry[];
  config: Config;
  runDir: string;
}): Promise<WrittenReport> {
  const facts = readFacts(input.entries, { queue: input.config.queue, repo: input.config.repo });
  const words = wordsFor(facts);
  const markdown = renderMarkdown(facts, words);
  const html = renderHtml(facts, words);
  const htmlFile = join(input.runDir, 'report.html');
  const mdFile = join(input.runDir, 'report.md');
  await writeFile(htmlFile, html, 'utf8');
  await writeFile(mdFile, markdown, 'utf8');
  return { facts, words, markdown, html, htmlFile, mdFile };
}
