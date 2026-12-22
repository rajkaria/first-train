import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, type Config } from '../config.js';
import { openContext, type Context, type ContextOptions } from '../context.js';
import { readLedger, type Entry, type Ledger } from '../ledger/ledger.js';
import { night } from '../crew/night.js';
import { byText } from '../util/text.js';
import { UsageError } from './scan.js';
import { installStopGuard, parked, writeFinalReport } from './stop.js';
import { stopChildren } from '../repair/orphans.js';

export interface NightCommandIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  open?: (options: ContextOptions) => Promise<Context>;
}

export interface ParsedNightArgs {
  config?: string;
  until?: string;
  hours?: number;
  run?: string;
  rescan?: number;
  runs?: string;
  stopWhenDone: boolean;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parsePositive(value: string | undefined, flag: string, whole: boolean): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || (whole && !Number.isInteger(number))) {
    throw new UsageError(`${flag} needs a positive ${whole ? 'whole number' : 'number'}.`);
  }
  return number;
}

function parseUntil(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!TIME_PATTERN.test(value)) throw new UsageError('--until needs a local time like 08:30.');
  return value;
}

export function parseNightArgs(args: readonly string[]): ParsedNightArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        config: { type: 'string' },
        until: { type: 'string' },
        hours: { type: 'string' },
        run: { type: 'string' },
        rescan: { type: 'string' },
        runs: { type: 'string' },
        'stop-when-done': { type: 'boolean', default: false },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'could not read the options.');
  }
  const until = parseUntil(parsed.values.until as string | undefined);
  const hours = parsePositive(parsed.values.hours as string | undefined, '--hours', false);
  if (until !== undefined && hours !== undefined) {
    throw new UsageError('Pass either --until or --hours, not both.');
  }
  const rescan = parsePositive(parsed.values.rescan as string | undefined, '--rescan', true);
  const run = parsed.values.run as string | undefined;
  if (run !== undefined && (run.trim() === '' || run.includes('/') || run.includes('\\') || run === '..')) {
    throw new UsageError('--run needs a simple run id, without slashes.');
  }
  return {
    config: parsed.values.config as string | undefined,
    ...(until === undefined ? {} : { until }),
    ...(hours === undefined ? {} : { hours }),
    ...(run === undefined ? {} : { run }),
    ...(rescan === undefined ? {} : { rescan }),
    ...(parsed.values.runs === undefined ? {} : { runs: parsed.values.runs as string }),
    stopWhenDone: parsed.values['stop-when-done'] === true,
  };
}

function nextLocalTime(text: string, now: Date): Date {
  const match = TIME_PATTERN.exec(text);
  if (match === null) throw new UsageError(`"${text}" is not a local time like 08:30.`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next;
}

export function computeUntil(parsed: ParsedNightArgs, config: Config, now: Date): Date {
  if (parsed.until !== undefined) return nextLocalTime(parsed.until, now);
  if (parsed.hours !== undefined) return new Date(now.getTime() + parsed.hours * 3_600_000);
  if (config.until !== undefined) return nextLocalTime(config.until, now);
  throw new UsageError('night needs --until or --hours, or until in the config file.');
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort(byText)) {
    if (/token|secret|apikey|api_key|^key$/i.test(key)) continue;
    out[key] = sortValue((value as Record<string, unknown>)[key]);
  }
  return out;
}

function configText(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function lastTerminalAfter(entries: readonly Entry[], startIndex: number): boolean {
  for (let index = startIndex + 1; index < entries.length; index += 1) {
    if (entries[index]!.kind === 'night.done') return true;
  }
  return false;
}

async function candidateRun(
  file: string,
  wanted: string,
  now: Date,
): Promise<{ at: number } | null> {
  let entries: Entry[];
  try {
    entries = readLedger(file);
  } catch {
    return null;
  }
  let startIndex = -1;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index]!.kind === 'night.start') {
      startIndex = index;
      break;
    }
  }
  if (startIndex === -1) return null;
  const lastStart = entries[startIndex]!;
  if (configText(lastStart.config) !== wanted) return null;
  if (lastTerminalAfter(entries, startIndex)) return null;
  const last = entries[entries.length - 1]!;
  const at = Date.parse(last.at);
  if (!Number.isFinite(at) || now.getTime() - at >= 24 * 3_600_000) return null;
  return { at };
}

async function findContinueRun(runsDir: string, config: Config, now: Date): Promise<string | undefined> {
  let names: string[];
  try {
    names = (await readdir(runsDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return undefined;
  }
  const wanted = configText(config);
  let best: { id: string; at: number } | null = null;
  for (const name of names) {
    const dir = join(runsDir, name);
    const candidate = await candidateRun(join(dir, 'ledger.jsonl'), wanted, now);
    if (candidate === null) continue;
    const at = Number.isFinite(candidate.at) ? candidate.at : 0;
    let mtime = 0;
    try {
      mtime = (await stat(join(dir, 'ledger.jsonl'))).mtimeMs;
    } catch {
      mtime = 0;
    }
    const score = Math.max(at, mtime);
    if (best === null || score > best.at) best = { id: name, at: score };
  }
  return best?.id;
}

function localClock(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function timeText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return localClock(value);
}

function describe(entry: Entry): string {
  switch (entry.kind) {
    case 'night.start':
      return entry.restart === true
        ? `Night restarted. It has started ${String(entry.restarts)} times before.`
        : `Night started until ${timeText(entry.until)}.`;
    case 'night.waiting':
      return `Waiting until ${timeText(entry.next)}: ${String(entry.reason ?? '')}`;
    case 'night.alive':
      return `Alive: ${String(entry.step ?? 'unknown')}, ${Math.round(Number(entry.uptimeSeconds) || 0)} seconds.`;
    case 'night.budget':
      return 'Model budget reached. Trains go on, repairs stop.';
    case 'night.done':
      return `Night done: ${String(entry.rounds ?? 0)} rounds, $${Number(entry.usd ?? 0).toFixed(2)}.`;
    case 'night.stopped':
      return 'Night stopped on a signal.';
    case 'round.looked': {
      const clashes = Array.isArray(entry.clashes) ? entry.clashes.length : 0;
      return `Looked at the queue: ${String(entry.ready ?? 0)} ready, ${clashes} clashes.`;
    }
    case 'round.same':
      return 'The queue did not change.';
    case 'round.done':
      return `Round done: ${String(entry.outcome ?? 'done')}${entry.reason ? `, ${String(entry.reason)}` : ''}.`;
    case 'round.failed':
      return `Round failed: ${String(entry.message ?? 'unknown error')}`;
    case 'agent.asked':
      return `Agent ${String(entry.role ?? '')} asked, $${Number(entry.usd ?? 0).toFixed(2)}.`;
    case 'repair.done':
      return `Pair ${String(entry.id ?? '')} ${String(entry.outcome ?? '')}.`;
    case 'train.done':
      return `Train ${String(entry.outcome ?? '')}${entry.reason ? `, ${String(entry.reason)}` : ''}.`;
    default:
      return entry.kind;
  }
}

function wrapLedger(ledger: Ledger, io: NightCommandIo): Ledger {
  return {
    run: ledger.run,
    file: ledger.file,
    get closed() {
      return ledger.closed === true;
    },
    write(kind, facts) {
      const entry = ledger.write(kind, facts);
      io.stdout(`${localClock(entry.at)} ${describe(entry)}\n`);
      return entry;
    },
    entries: () => ledger.entries(),
    close: () => ledger.close(),
  };
}

export function startCaffeinate(io: NightCommandIo): void {
  if (process.platform !== 'darwin') return;
  try {
    const child = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], {
      stdio: 'ignore',
      shell: false,
    });
    child.on('error', () => {
      io.stderr('caffeinate was not found. Going on without it.\n');
    });
    child.unref();
    io.stderr('Keeping the Mac awake with caffeinate.\n');
  } catch {
    io.stderr('caffeinate could not start. Going on without it.\n');
  }
}

export async function runNightCommand(args: readonly string[], io: NightCommandIo): Promise<number> {
  const parsed = parseNightArgs(args);
  const cwd = io.cwd ?? process.cwd();
  const configFile = parsed.config === undefined ? join(cwd, 'first-train.config.json') : resolve(cwd, parsed.config);
  const runsDir = parsed.runs === undefined ? resolve(cwd, 'runs') : resolve(cwd, parsed.runs);
  let runId = parsed.run;
  if (runId === undefined) {
    const config = await loadConfig(configFile);
    runId = await findContinueRun(runsDir, config, new Date());
  }
  const ctx = await (io.open ?? openContext)({ configFile, runsDir, ...(runId === undefined ? {} : { runId }) });
  const controller = new AbortController();
  let nightRun: Promise<Awaited<ReturnType<typeof night>>> | null = null;
  const cleanup = async (): Promise<void> => {
    await stopChildren(ctx.runDir);
    await writeFinalReport(ctx);
    await ctx.close();
  };
  const guard = installStopGuard({
    abort: () => controller.abort(),
    cleanup: async () => {
      if (nightRun !== null) {
        try {
          await nightRun;
        } catch {
          // the run already stopped
        }
      }
      await cleanup();
    },
  });
  try {
    const until = computeUntil(parsed, ctx.config, new Date());
    const rescanMinutes = parsed.rescan ?? ctx.config.rescanMinutes ?? 20;
    startCaffeinate(io);
    const ledger = wrapLedger(ctx.ledger, io);
    nightRun = night({ ...ctx, ledger }, {
      until,
      rescanMinutes,
      stopWhenDone: parsed.stopWhenDone,
      signal: controller.signal,
    });
    const result = await nightRun;
    if (guard.interrupted()) return await parked();
    guard.dispose();
    await cleanup();
    if (result.unfinished) process.exit(0);
    return 0;
  } catch (error) {
    if (guard.interrupted()) return await parked();
    guard.dispose();
    await cleanup();
    throw error;
  }
}
