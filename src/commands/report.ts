import { readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, type Config } from '../config.js';
import { openLedger, readLedger, type Entry } from '../ledger/ledger.js';
import { usableWords, type ReportWords } from '../report/format.js';
import { readFacts } from '../report/facts.js';
import { renderHtml } from '../report/html.js';
import { renderMarkdown } from '../report/markdown.js';
import { ensureWords } from '../report/write.js';
import { sentencesHash, trueSentences } from '../report/sentences.js';
import { run } from '../util/run.js';
import { UsageError } from './scan.js';

export interface ReportCommandIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  openUrl?: (url: string) => Promise<void>;
}

export interface ParsedReportArgs {
  runId?: string;
  runsDir: string;
  htmlFile?: string;
  mdFile?: string;
  open: boolean;
  configFile?: string;
}

export function parseReportArgs(args: readonly string[]): ParsedReportArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        runs: { type: 'string' },
        html: { type: 'string' },
        md: { type: 'string' },
        open: { type: 'boolean', default: false },
        config: { type: 'string' },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'could not read the options.');
  }
  if (parsed.positionals.length > 1) throw new UsageError('report takes at most one run id.');
  const runId = parsed.positionals[0];
  if (runId !== undefined && runId.trim() === '') throw new UsageError('report needs a run id or none.');
  const result: ParsedReportArgs = {
    runsDir: (parsed.values.runs as string | undefined) ?? 'runs',
    open: parsed.values.open === true,
  };
  if (runId !== undefined) result.runId = runId;
  if (parsed.values.html !== undefined) result.htmlFile = parsed.values.html as string;
  if (parsed.values.md !== undefined) result.mdFile = parsed.values.md as string;
  if (parsed.values.config !== undefined) result.configFile = parsed.values.config as string;
  return result;
}

async function ledgerMtime(file: string): Promise<number> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return 0;
  }
}

async function newestRun(runsDir: string): Promise<string | null> {
  let names: string[];
  try {
    const entries = await readdir(runsDir, { withFileTypes: true });
    names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return null;
  }
  const candidates: { name: string; time: number }[] = [];
  for (const name of names) {
    const file = join(runsDir, name, 'ledger.jsonl');
    const time = await ledgerMtime(file);
    if (time > 0) candidates.push({ name, time });
  }
  candidates.sort((a, b) => b.time - a.time || b.name.localeCompare(a.name));
  return candidates[0]?.name ?? null;
}

function providerOf(model: string): string {
  const colon = model.indexOf(':');
  return colon === -1 ? 'deepseek' : model.slice(0, colon);
}

function keysFromEnv(env: NodeJS.ProcessEnv, config: Config): Record<string, string> {
  const keys: Record<string, string> = {};
  if (config.models.crew === '') return keys;
  const provider = providerOf(config.models.crew);
  const name = `${provider.toUpperCase()}_API_KEY`;
  const value = env[name];
  if (value !== undefined && value.trim().length > 0) keys[provider] = value.trim();
  return keys;
}

function fallbackConfig(entries: readonly Entry[]): Config {
  let queue = '';
  let repo = '';
  for (const entry of entries) {
    const start = entry.kind === 'night.start' ? entry.config : undefined;
    if (start !== null && typeof start === 'object' && !Array.isArray(start)) {
      const record = start as Record<string, unknown>;
      if (typeof record.queue === 'string') queue = record.queue;
      if (typeof record.repo === 'string') repo = record.repo;
    }
    if (entry.kind === 'round.looked' && typeof entry.repo === 'string') queue = entry.repo;
  }
  return {
    repo: repo || queue,
    queue,
    base: 'main',
    syncBase: false,
    node: '24',
    setup: [],
    checks: [],
    checkMinutes: 20,
    maxCars: 12,
    limit: 100,
    models: { crew: '', repair: '' },
    budgetUsd: { night: 20, repair: 1 },
  };
}

function opening(markdown: string): string {
  const cut = markdown.indexOf('\n## ');
  const text = cut === -1 ? markdown : markdown.slice(0, cut);
  return `${text.trimEnd()}\n`;
}

async function openFile(io: ReportCommandIo, file: string): Promise<void> {
  if (io.openUrl !== undefined) {
    await io.openUrl(file);
    return;
  }
  if (process.platform === 'darwin') {
    await run('/usr/bin/open', [file]);
    return;
  }
  await run('/usr/bin/xdg-open', [file]);
}

export async function runReportCommand(args: readonly string[], io: ReportCommandIo): Promise<number> {
  const parsed = parseReportArgs(args);
  const cwd = io.cwd ?? process.cwd();
  const env = io.env ?? process.env;
  const runsDir = resolve(cwd, parsed.runsDir);
  const runId = parsed.runId ?? (await newestRun(runsDir));
  if (runId === null) {
    io.stderr(`No runs found in ${parsed.runsDir}. Run first-train night first.\n`);
    return 1;
  }
  const runDir = join(runsDir, runId);
  const ledgerFile = join(runDir, 'ledger.jsonl');
  let entries: Entry[];
  try {
    entries = readLedger(ledgerFile);
  } catch (error) {
    io.stderr(`Could not read ${ledgerFile}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  if (entries.length === 0) {
    io.stderr(`The run ${runId} has no ledger lines. Run first-train night first.\n`);
    return 1;
  }

  let config: Config;
  try {
    const configFile = parsed.configFile === undefined ? undefined : resolve(cwd, parsed.configFile);
    config = await loadConfig(configFile === undefined ? join(cwd, 'first-train.config.json') : configFile);
  } catch {
    config = fallbackConfig(entries);
  }

  const modelKeys = keysFromEnv(env, config);
  const facts = readFacts(entries, { queue: config.queue, repo: config.repo });
  const hash = sentencesHash(trueSentences(facts));
  let words: ReportWords | null = facts.words;
  if (words === null || !usableWords(words) || words.hash !== hash) {
    let ledger;
    try {
      ledger = openLedger(ledgerFile, runId);
    } catch {
      ledger = null;
    }
    if (ledger !== null) {
      try {
        words = await ensureWords({ facts, ledger, config, modelKeys });
      } finally {
        ledger.close();
      }
    }
  }
  if (words === null || !usableWords(words) || words.hash !== hash) {
    const { defaultWords } = await import('../report/format.js');
    words = defaultWords(facts);
  }
  const markdown = renderMarkdown(facts, words);
  const html = renderHtml(facts, words);
  const htmlFile = resolve(cwd, parsed.htmlFile ?? join(runDir, 'report.html'));
  const mdFile = resolve(cwd, parsed.mdFile ?? join(runDir, 'report.md'));
  await writeFile(htmlFile, html, 'utf8');
  await writeFile(mdFile, markdown, 'utf8');
  io.stdout(opening(markdown));
  if (parsed.open) {
    try {
      await openFile(io, htmlFile);
    } catch (error) {
      io.stderr(`Could not open the report: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
  return 0;
}
