import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';

export interface Entry {
  seq: number;
  at: string;
  run: string;
  kind: string;
  [fact: string]: unknown;
}

export interface Ledger {
  readonly run: string;
  readonly file: string;
  write(kind: string, facts?: Record<string, unknown>): Entry;
  entries(): readonly Entry[];
  close(): void;
}

const FIXED_FIELDS = new Set(['seq', 'at', 'run', 'kind']);

const KEY_PATTERNS: RegExp[] = [
  /ghp_[A-Za-z0-9]+/,
  /github_pat_[A-Za-z0-9_]+/,
  /gho_[A-Za-z0-9]+/,
  /sk-[A-Za-z0-9_-]{20,}/,
  /squ_[A-Za-z0-9]+/,
  /sqp_[A-Za-z0-9]+/,
];

function secretValues(): Set<string> {
  const values = new Set<string>();
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && value.length >= 12 && /(TOKEN|KEY|SECRET)/.test(name)) {
      values.add(value);
    }
  }
  return values;
}

function looksLikeKey(value: string): boolean {
  return KEY_PATTERNS.some((pattern) => pattern.test(value));
}

function redact(value: unknown, secrets: Set<string>): unknown {
  if (typeof value === 'string') {
    if (looksLikeKey(value) || secrets.has(value)) return '[hidden]';
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, secrets));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redact(v, secrets);
    return out;
  }
  return value;
}

interface ReadState {
  entries: Entry[];
  lastSeq: number;
  lastGoodEnd: number;
  halfWritten: boolean;
}

function readState(raw: string, file: string): ReadState {
  if (raw === '') return { entries: [], lastSeq: 0, lastGoodEnd: 0, halfWritten: false };

  const entries: Entry[] = [];
  let lastSeq = 0;
  let lastGoodEnd = 0;
  let halfWritten = false;

  const hasTrailingNewline = raw.endsWith('\n');
  const lines = raw.split('\n');
  const realLines = hasTrailingNewline ? lines.slice(0, -1) : lines;

  let offset = 0;
  for (let i = 0; i < realLines.length; i++) {
    const line = realLines[i]!;
    const isLastWithoutNewline = i === realLines.length - 1 && !hasTrailingNewline;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
      if (typeof entry.seq !== 'number') throw new Error('not an entry');
    } catch {
      if (isLastWithoutNewline) {
        halfWritten = true;
        break;
      }
      throw new Error(`damaged line ${i + 1} in ${file}`);
    }
    if (isLastWithoutNewline) {
      halfWritten = true;
      break;
    }
    entries.push(entry);
    lastSeq = entry.seq;
    offset += line.length + 1;
    lastGoodEnd = offset;
  }

  return { entries, lastSeq, lastGoodEnd, halfWritten };
}

function readOwner(lockFile: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(lockFile, 'utf8').trim(), 10);
    if (!Number.isInteger(pid) || pid <= 0) return null;
    return pid;
  } catch {
    return null;
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function acquireLock(file: string): void {
  const lockFile = `${file}.lock`;
  for (;;) {
    try {
      writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const owner = readOwner(lockFile);
    if (owner !== null && processAlive(owner)) {
      throw new Error(`ledger is locked by process ${owner}`);
    }
    try {
      unlinkSync(lockFile);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
}

function releaseLock(file: string): void {
  try {
    unlinkSync(`${file}.lock`);
  } catch {
    // the lock is already gone
  }
}

function makeLedger(file: string, run: string, now: () => Date, startSeq: number): Ledger {
  let seq = startSeq;

  return {
    run,
    file,
    write(kind, facts) {
      const entry: Entry = { seq, at: now().toISOString(), run, kind };
      if (facts !== undefined) {
        const cleaned = redact(facts, secretValues()) as Record<string, unknown>;
        for (const [k, v] of Object.entries(cleaned)) {
          if (FIXED_FIELDS.has(k)) continue;
          entry[k] = v;
        }
      }
      const line = `${JSON.stringify(entry)}\n`;
      const fd = openSync(file, 'a');
      try {
        writeSync(fd, line);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      seq += 1;
      return entry;
    },
    entries() {
      if (!existsSync(file)) return [];
      return readState(readFileSync(file, 'utf8'), file).entries;
    },
    close() {
      releaseLock(file);
    },
  };
}

export function openLedger(file: string, run: string, options?: { now?: () => Date }): Ledger {
  const now = options?.now ?? (() => new Date());
  acquireLock(file);
  try {
    let seq = 1;
    if (existsSync(file)) {
      const state = readState(readFileSync(file, 'utf8'), file);
      seq = state.lastSeq + 1;
      if (state.halfWritten) {
        const removed = readFileSync(file, 'utf8').length - state.lastGoodEnd;
        if (removed > 0) truncateSync(file, state.lastGoodEnd);
        const ledger = makeLedger(file, run, now, seq);
        ledger.write('ledger.repaired', { bytes: removed });
        return ledger;
      }
    }
    return makeLedger(file, run, now, seq);
  } catch (err) {
    releaseLock(file);
    throw err;
  }
}

export function readLedger(file: string): Entry[] {
  if (!existsSync(file)) return [];
  return readState(readFileSync(file, 'utf8'), file).entries;
}
