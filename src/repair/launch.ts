import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface ChildFile {
  pid: number;
  start: string;
  dir: string;
  pair: string;
  command: string;
}

function psField(pid: number, field: string, wide: boolean): string {
  const args = [...(wide ? ['-ww'] : []), '-o', `${field}=`, '-p', String(pid)];
  const result = spawnSync('/bin/ps', args, { encoding: 'utf8' });
  return result.stdout.trim();
}

function exitCodeFor(signal: NodeJS.Signals): number {
  const numbers: Partial<Record<NodeJS.Signals, number>> = {
    SIGHUP: 1,
    SIGINT: 2,
    SIGQUIT: 3,
    SIGKILL: 9,
    SIGTERM: 15,
  };
  return 128 + (numbers[signal] ?? 0);
}

function writeChildFile(file: string): void {
  const record: ChildFile = {
    pid: process.pid,
    start: psField(process.pid, 'lstart', false),
    dir: process.env.FIRST_TRAIN_CHILD_DIR ?? '',
    pair: process.env.FIRST_TRAIN_CHILD_PAIR ?? '',
    command: psField(process.pid, 'command', true),
  };
  writeFileSync(file, JSON.stringify(record));
}

const program = process.argv[2];
const args = process.argv.slice(3);
if (program === undefined) {
  process.stderr.write('usage: launch.js <program> [args...]\n');
  process.exit(2);
}

const childrenDir = process.env.FIRST_TRAIN_CHILDREN_DIR;
let childFile = '';
if (childrenDir !== undefined && childrenDir !== '') {
  mkdirSync(childrenDir, { recursive: true });
  childFile = join(childrenDir, `${process.pid}.json`);
  writeChildFile(childFile);
}

let child: ChildProcess;
try {
  child = spawn(program, args, { stdio: ['inherit', 'inherit', 'inherit'], env: process.env });
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  if (childFile !== '') unlinkSync(childFile);
  process.exit(127);
}

let finished = false;
function removeFile(): void {
  if (childFile === '') return;
  try {
    unlinkSync(childFile);
  } catch {
    // the parent cleanup may have removed it already
  }
}

function finish(code: number): void {
  if (finished) return;
  finished = true;
  clearInterval(watch);
  removeFile();
  process.exit(code);
}

function stopChild(signal: NodeJS.Signals): void {
  if (finished) return;
  try {
    child.kill(signal);
  } catch {
    // child is already gone
  }
}

let grace: ReturnType<typeof setTimeout> | undefined;
function endChild(): void {
  stopChild('SIGTERM');
  if (grace === undefined) {
    grace = setTimeout(() => stopChild('SIGKILL'), 1000);
  }
}

const parentPid = process.ppid;
const watch = setInterval(() => {
  if (process.ppid !== parentPid) endChild();
}, 1000);

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const) {
  process.on(signal, () => stopChild(signal));
}

child.on('error', (error) => {
  process.stderr.write(`${error.message}\n`);
  finish(127);
});

child.on('exit', (code, signal) => {
  finish(code ?? (signal === null ? 1 : exitCodeFor(signal)));
});

process.on('exit', () => {
  removeFile();
});
