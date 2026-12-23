import { readdir, readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import type { Ledger } from '../ledger/ledger.js';
import { run } from '../util/run.js';
import { removeTempDir as removeTempFolder } from '../util/temp.js';

const TEMP_PREFIX = 'first-train-repair-';
const TERM_GRACE_MS = 5000;
const KILL_GRACE_MS = 1000;
const POLL_MS = 100;

interface ChildRecord {
  pid: number;
  start: string;
  dir: string;
  pair: string;
  command: string;
}

function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

async function psField(pid: number, field: string, wide: boolean): Promise<string> {
  const args = [...(wide ? ['-ww'] : []), '-o', `${field}=`, '-p', String(pid)];
  try {
    const result = await run('/bin/ps', args, { okCodes: [0, 1], timeoutMs: 5000 });
    return result.stdout.trim();
  } catch {
    return '';
  }
}

export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function parseRecord(text: string): ChildRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object') return null;
  const object = value as Record<string, unknown>;
  const pid = object.pid;
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null;
  const field = (name: string): string => (typeof object[name] === 'string' ? (object[name] as string) : '');
  return {
    pid,
    start: field('start'),
    dir: field('dir'),
    pair: field('pair'),
    command: field('command'),
  };
}

async function reallyOurs(record: ChildRecord): Promise<boolean> {
  if (!isAlive(record.pid)) return false;
  const start = squash(await psField(record.pid, 'lstart', false));
  if (start === '' || start !== squash(record.start)) return false;
  const command = squash(await psField(record.pid, 'command', true));
  if (command === '') return false;
  if (record.command !== '') return command === squash(record.command);
  return record.dir !== '' && command.includes(record.dir);
}

async function groupLeader(pid: number): Promise<boolean> {
  const pgid = Number.parseInt(await psField(pid, 'pgid', false), 10);
  return Number.isInteger(pgid) && pgid === pid;
}

async function signalProcess(pid: number, signal: NodeJS.Signals): Promise<void> {
  const target = (await groupLeader(pid)) ? -pid : pid;
  try {
    process.kill(target, signal);
  } catch {
    if (target === -pid) {
      try {
        process.kill(pid, signal);
      } catch {
        // already gone
      }
    }
  }
}

async function waitGone(pid: number, waitMs: number): Promise<boolean> {
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (!isAlive(pid)) return true;
    await new Promise((resolveWait) => setTimeout(resolveWait, POLL_MS));
  }
  return !isAlive(pid);
}

async function stopRecord(record: ChildRecord): Promise<void> {
  await signalProcess(record.pid, 'SIGTERM');
  if (await waitGone(record.pid, TERM_GRACE_MS)) return;
  await signalProcess(record.pid, 'SIGKILL');
  await waitGone(record.pid, KILL_GRACE_MS);
}

async function removeTempDir(dir: string): Promise<void> {
  if (dir === '') return;
  const root = resolve(tmpdir());
  const target = resolve(dir);
  if (target === root || !target.startsWith(`${root}${sep}`)) return;
  if (!basename(target).startsWith(TEMP_PREFIX)) return;
  await removeTempFolder(target);
}

async function childFiles(runDir: string): Promise<string[]> {
  try {
    const names = await readdir(join(runDir, 'children'));
    return names.filter((name) => name.endsWith('.json')).map((name) => join(runDir, 'children', name));
  } catch {
    return [];
  }
}

async function readRecord(file: string): Promise<ChildRecord | null> {
  try {
    return parseRecord(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function removeFile(file: string): Promise<void> {
  await unlink(file).catch(() => undefined);
}

export async function reapOrphans(ledger: Ledger, runDir: string): Promise<void> {
  for (const file of await childFiles(runDir)) {
    const record = await readRecord(file);
    if (record !== null && (await reallyOurs(record))) {
      await stopRecord(record);
      await removeTempDir(record.dir);
      ledger.write('repair.orphan', { pid: record.pid, pair: record.pair });
    }
    await removeFile(file);
  }
}

export async function stopChildren(runDir: string): Promise<void> {
  for (const file of await childFiles(runDir)) {
    const record = await readRecord(file);
    if (record !== null && (await reallyOurs(record))) {
      await stopRecord(record);
      await removeTempDir(record.dir);
    }
    await removeFile(file);
  }
}
