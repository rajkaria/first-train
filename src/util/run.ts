import { spawn } from 'node:child_process';

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string>;
  input?: string | Buffer;
  timeoutMs?: number;
  okCodes?: number[];
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export class RunError extends Error {
  readonly program: string;
  readonly args: readonly string[];
  readonly result: RunResult;

  constructor(program: string, args: readonly string[], result: RunResult) {
    const tail = result.stderr.slice(-500);
    const timedOut = result.timedOut ? ' (timed out)' : '';
    super(
      `${program} ${args.join(' ')} exited with code ${result.code}${timedOut}${tail ? `: ${tail}` : ''}`,
    );
    this.name = 'RunError';
    this.program = program;
    this.args = args;
    this.result = result;
  }
}

export async function run(
  program: string,
  args: readonly string[],
  options?: RunOptions,
): Promise<RunResult> {
  const okCodes = options?.okCodes ?? [0];
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const child = spawn(program, [...args], {
    shell: false,
    cwd: options?.cwd,
    env: options?.env ? { ...process.env, ...options.env } : process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout!.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr!.on('data', (chunk: Buffer) => stderr.push(chunk));
  child.stdin!.on('error', () => {});

  let timedOut = false;

  const exited = new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code ?? -1));
  });

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, timeoutMs);

  if (options?.input !== undefined) {
    child.stdin!.write(options.input);
  }
  child.stdin!.end();

  let code: number;
  try {
    code = await exited;
  } finally {
    clearTimeout(timer);
  }

  const result: RunResult = {
    code,
    stdout: Buffer.concat(stdout).toString('utf8'),
    stderr: Buffer.concat(stderr).toString('utf8'),
    timedOut,
  };

  if (timedOut || !okCodes.includes(code)) {
    throw new RunError(program, args, result);
  }

  return result;
}
