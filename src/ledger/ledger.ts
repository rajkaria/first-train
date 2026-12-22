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

export const LEDGER_CLOSED_MESSAGE =
  'The ledger is closed for writing. The run was stopped, so nothing more can be written.';

export interface Ledger {
  readonly run: string;
  readonly file: string;
  readonly closed?: boolean;
  write(kind: string, facts?: Record<string, unknown>): Entry;
  entries(): readonly Entry[];
  close(): void;
}

const FIXED_FIELDS = new Set(['seq', 'at', 'run', 'kind']);

const KEY_PATTERNS: RegExp[] = [
  /ghp_[A-Za-z0-9]+/g,
  /github_pat_[A-Za-z0-9_]+/g,
  /gho_[A-Za-z0-9]+/g,
  /(?<![A-Za-z0-9_])sk-[A-Za-z0-9_-]{20,}/g,
  /squ_[A-Za-z0-9]+/g,
  /sqp_[A-Za-z0-9]+/g,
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

function redactString(value: string, secrets: Set<string>): string {
  let out = value;
  for (const pattern of KEY_PATTERNS) out = out.replace(pattern, '[hidden]');
  for (const secret of secrets) {
    if (out.includes(secret)) out = out.split(secret).join('[hidden]');
  }
  return out;
}

function redact(value: unknown, secrets: Set<string>): unknown {
  if (typeof value === 'string') return redactString(value, secrets);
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
    offset += Buffer.byteLength(line, 'utf8') + 1;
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

function makeLedger(file: string, run: string, now: () => Date, startSeq: number, initial: Entry[]): Ledger {
  let seq = startSeq;
  let closed = false;
  const stored = [...initial];

  return {
    run,
    file,
    get closed() {
      return closed;
    },
    write(kind, facts) {
      if (closed) throw new Error(LEDGER_CLOSED_MESSAGE);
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
      stored.push(entry);
      return entry;
    },
    entries() {
      return stored;
    },
    close() {
      if (closed) return;
      closed = true;
      releaseLock(file);
    },
  };
}

export function openLedger(file: string, run: string, options?: { now?: () => Date }): Ledger {
  const now = options?.now ?? (() => new Date());
  acquireLock(file);
  try {
    let seq = 1;
    let initial: Entry[] = [];
    if (existsSync(file)) {
      const raw = readFileSync(file);
      const state = readState(raw.toString('utf8'), file);
      seq = state.lastSeq + 1;
      initial = state.entries;
      if (state.halfWritten) {
        const removed = raw.length - state.lastGoodEnd;
        if (removed > 0) truncateSync(file, state.lastGoodEnd);
        const ledger = makeLedger(file, run, now, seq, initial);
        ledger.write('ledger.repaired', { bytes: removed });
        return ledger;
      }
    }
    return makeLedger(file, run, now, seq, initial);
  } catch (err) {
    releaseLock(file);
    throw err;
  }
}

export function readLedger(file: string): Entry[] {
  if (!existsSync(file)) return [];
  return readState(readFileSync(file, 'utf8'), file).entries;
}
