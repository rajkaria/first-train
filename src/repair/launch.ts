import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';

interface ChildFile {
  pid: number;
  start: string;
  dir: string;
  pair: string;
  command: string;
}

interface LaunchJob {
  program: string;
  args: string[];
}

const BOOLEAN_FLAGS = new Set(['--no-subagents', '--no-memory-auto-save', '--in-process']);
const DENIED_TOOLS = [
  'shell',
  'write_stdin',
  'webfetch',
  'websearch',
  'github_read',
  'mcp__*',
  'browser_*',
  'computer_*',
  'publish_pr_review',
  'delegate*',
  'explore',
  'session_*',
  'monitor',
];

function oneOf(values: readonly string[]): (value: string) => boolean {
  return (value) => values.includes(value);
}

const VALUED_FLAGS: Record<string, (value: string) => boolean> = {
  '--prompt': oneOf(['-']),
  '--format': oneOf(['result-json']),
  '--timeout': (value) => /^[1-9][0-9]*$/.test(value),
  '--access': oneOf(['workspace']),
  '--prompt-permission-mode': oneOf(['fail-on-ask']),
  '--reasoning-effort': oneOf(['low']),
  '-C': (value) => isAbsolute(value),
  '--deny-tool': oneOf(DENIED_TOOLS),
};

function psField(pid: number, field: string, wide: boolean): string {
  const args = [...(wide ? ['-ww'] : []), '-o', `${field}=`, '-p', String(pid)];
  const result = spawnSync('/bin/ps', args, { encoding: 'utf8' });
  return (result.stdout ?? '').trim();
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

function refuse(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function checkProgram(value: unknown): string {
  if (typeof value !== 'string' || value === '') refuse('The launch job needs a program path.');
  if (!isAbsolute(value)) refuse(`The launch program must be an absolute path, not ${value}.`);
  if (basename(value) !== 'tirion') refuse(`The launch program must be named tirion, not ${basename(value)}.`);
  try {
    if (!statSync(value).isFile()) refuse(`The launch program ${value} is not a file.`);
  } catch {
    refuse(`The launch program ${value} does not exist.`);
  }
  return value;
}

function checkFlag(name: string, value: string | undefined): void {
  if (BOOLEAN_FLAGS.has(name)) {
    if (value !== undefined) refuse(`${name} takes no value.`);
    return;
  }
  const check = VALUED_FLAGS[name];
  if (check === undefined) refuse(`The launch flag ${name} is not allowed.`);
  if (value === undefined) refuse(`The launch flag ${name} needs a value.`);
  if (!check(value)) refuse(`The value ${value} is not allowed for ${name}.`);
}

function checkArgs(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    refuse('The launch job needs args as a list of strings.');
  }
  const args = value as string[];
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index]!;
    if (!name.startsWith('-')) refuse(`The launch argument ${name} is not a flag.`);
    const takesValue = VALUED_FLAGS[name] !== undefined;
    checkFlag(name, takesValue ? args[index + 1] : undefined);
    if (takesValue) index += 1;
  }
  return args;
}

function readJob(): LaunchJob {
  if (process.argv.length > 2) {
    refuse('The launcher takes nothing from its command line. Use FIRST_TRAIN_LAUNCH_JOB.');
  }
  const raw = process.env.FIRST_TRAIN_LAUNCH_JOB;
  if (raw === undefined || raw === '') refuse('The launch job is missing. Set FIRST_TRAIN_LAUNCH_JOB.');
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    refuse('The launch job is not valid JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    refuse('The launch job must be a JSON object.');
  }
  const record = value as Record<string, unknown>;
  return { program: checkProgram(record.program), args: checkArgs(record.args) };
}

function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.FIRST_TRAIN_LAUNCH_JOB;
  return env;
}

const job = readJob();
const childrenDir = process.env.FIRST_TRAIN_CHILDREN_DIR;
let childFile = '';
if (childrenDir !== undefined && childrenDir !== '') {
  mkdirSync(childrenDir, { recursive: true });
  childFile = join(childrenDir, `${process.pid}.json`);
  writeChildFile(childFile);
}

let child: ChildProcess;
try {
  child = spawn(job.program, job.args, { stdio: ['inherit', 'inherit', 'inherit'], env: childEnv() });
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
