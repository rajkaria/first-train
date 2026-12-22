import { spawn, type ChildProcess } from 'node:child_process';
import { drillEnv } from './world-git.js';

export interface ChildRunInput {
  childEntry: string;
  sideDir: string;
  stopPoint: string;
  broken: boolean;
  onSpawn?: (child: ChildProcess | null) => void;
  timeoutMs?: number;
}

export interface ChildRunResult {
  stopped: boolean;
  firstStep: string | null;
  exitCode: number | null;
  stderr: string;
  timedOut: boolean;
}

const DEFAULT_TIMEOUT_MS = 180_000;

export function runChild(input: ChildRunInput): Promise<ChildRunResult> {
  const stopArg = input.stopPoint === '' ? '-' : input.stopPoint;
  const brokenArg = input.broken ? 'broken' : 'ok';
  const child = spawn(process.execPath, [input.childEntry, input.sideDir, stopArg, brokenArg], {
    shell: false,
    cwd: input.sideDir,
    env: { ...process.env, ...drillEnv() },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  input.onSpawn?.(child);

  let buffer = '';
  let stderr = '';
  let firstStep: string | null = null;
  let stopped = false;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, input.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  function handleLine(line: string): void {
    if (line.startsWith('STEP ')) {
      const step = line.slice(5).trim();
      if (firstStep === null && step !== '') firstStep = step;
      return;
    }
    if (line.startsWith('STOP ')) {
      const point = line.slice(5).trim();
      if (input.stopPoint !== '' && point === input.stopPoint) {
        stopped = true;
        child.kill('SIGKILL');
      }
    }
  }

  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    let index = buffer.indexOf('\n');
    while (index !== -1) {
      handleLine(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf('\n');
    }
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });

  return new Promise<ChildRunResult>((resolve, reject) => {
    child.once('error', (error) => {
      clearTimeout(timer);
      input.onSpawn?.(null);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      input.onSpawn?.(null);
      resolve({ stopped, firstStep, exitCode: code, stderr, timedOut });
    });
  });
}
