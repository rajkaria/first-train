import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  CommandSubagentRunner,
  LocalSandbox,
  createShellSubagentProfile,
} from '@future-agi/omega-core';

export interface MendInput {
  dir: string;
  prompt: string;
  model: string;
  capUsd: number;
  timeoutMs: number;
  stateDir: string;
  sessionFile: string;
  modelKeys: Record<string, string>;
  tirion?: string;
}

export interface MendResult {
  outcome: 'edited' | 'needs-person' | 'failed';
  retryable: boolean;
  answer: string;
  usd: number;
  seconds: number;
  model: string;
  exit: number;
  tools: Record<string, number>;
}

const INSTALL_PAGE = 'https://github.com/tirioncode/tirion';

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

function providerOf(model: string): string {
  const colon = model.indexOf(':');
  return colon === -1 ? 'deepseek' : model.slice(0, colon);
}

function baseModelOf(model: string): string {
  const colon = model.indexOf(':');
  return colon === -1 ? model : model.slice(colon + 1);
}

function keyNameOf(provider: string): string {
  return `${provider.toUpperCase()}_API_KEY`;
}

function findOnPath(program: string): string | null {
  const path = process.env.PATH ?? '';
  for (const dir of path.split(':').filter((part) => part !== '')) {
    const full = join(dir, program);
    if (existsSync(full)) return full;
  }
  return null;
}

function missingProgram(where: string): Error {
  return new Error(
    `Tirion was not found at ${where}. Set TIRION_BIN to the tirion program, or install it from ${INSTALL_PAGE}.`,
  );
}

function findTirion(override?: string): string {
  if (override !== undefined && override !== '') {
    if (!existsSync(override)) throw missingProgram(override);
    return override;
  }
  const bin = process.env.TIRION_BIN;
  if (bin !== undefined && bin !== '') {
    if (!existsSync(bin)) throw missingProgram(bin);
    return bin;
  }
  const local = join(homedir(), '.local', 'bin', 'tirion');
  if (existsSync(local)) return local;
  const onPath = findOnPath('tirion');
  if (onPath !== null) return onPath;
  throw new Error(
    `Tirion was not found on this machine. Install it from ${INSTALL_PAGE}, or set TIRION_BIN to the tirion program.`,
  );
}

function numberField(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readTools(value: unknown): Record<string, number> {
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return {
      calls: numberField(object.calls),
      successes: numberField(object.successes),
      errors: numberField(object.errors),
      denials: numberField(object.denials),
    };
  }
  return { calls: 0, successes: 0, errors: 0, denials: 0 };
}

function readAnswer(value: unknown): string {
  if (value === null || typeof value !== 'object') return '';
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string' && /message|answer|text|output/.test(key)) return item;
  }
  return '';
}

function needsPersonAnswer(answer: string): boolean {
  return answer.split(/\r?\n/).some((line) => line.startsWith('NEEDS A PERSON:'));
}

async function keepSessionExport(file: string): Promise<void> {
  try {
    if (existsSync(file)) {
      const text = await readFile(file);
      await writeFile(`${file}.gz`, gzipSync(text));
    }
  } catch {
    // the session export is evidence, not the answer; never break the repair for it
  }
  await rm(file, { force: true });
  await rm(`${file}.atif`, { recursive: true, force: true });
}

export async function mend(input: MendInput): Promise<MendResult> {
  const started = Date.now();
  const program = findTirion(input.tirion);
  const provider = providerOf(input.model);
  const model = baseModelOf(input.model);
  const secondsArg = Math.max(1, Math.round(input.timeoutMs / 1000));

  const env: Record<string, string> = {};
  const lang = process.env.LANG;
  if (lang !== undefined && lang !== '') env.LANG = lang;
  for (const [name, key] of Object.entries(input.modelKeys)) {
    env[keyNameOf(name)] = key;
  }
  env.TIRION_BUILD_PROVIDER_PROFILE = provider;
  env.TIRION_BUILD_BASE_MODEL = model;
  env.TIRION_SESSION_COST_CAP_USD = String(input.capUsd);
  env.TIRION_SESSION_EXPORT_FILE = input.sessionFile;

  const tirionHome = join(input.stateDir, 'tirion');
  env.TIRION_HOME = tirionHome;
  await mkdir(join(tirionHome, 'config'), { recursive: true });
  await writeFile(
    join(tirionHome, 'config', 'user-settings.toml'),
    `[provider_profiles.${provider}]\n[provider_profiles.${provider}.authentication.primary]\nsource = "environment"\nname = "${keyNameOf(provider)}"\n`,
    { mode: 0o600 },
  );

  const args = [
    '--prompt', '-',
    '--format', 'result-json',
    '--timeout', String(secondsArg),
    '--access', 'workspace',
    '--prompt-permission-mode', 'fail-on-ask',
    '--no-subagents',
    '--no-memory-auto-save',
    '--in-process',
    '--reasoning-effort', 'low',
    '-C', input.dir,
    ...DENIED_TOOLS.flatMap((tool) => ['--deny-tool', tool]),
  ];

  const profile = createShellSubagentProfile({
    id: 'tirion-repair',
    name: 'tirion',
    command: program,
    args,
    cwd: input.dir,
    env,
    timeoutMs: input.timeoutMs,
  });

  const sandbox = new LocalSandbox({ mode: 'local', root: input.dir, inheritEnv: false });
  const runner = new CommandSubagentRunner({ defaultTimeoutMs: input.timeoutMs });

  let exit: number;
  let timedOut: boolean;
  let stdout: string;
  try {
    const result = await runner.run({
      task: 'Repair the clashing pull requests in this folder.',
      profile,
      sandbox,
      stdin: input.prompt,
      timeoutMs: input.timeoutMs,
    });
    exit = result.exitCode;
    timedOut = result.timedOut;
    stdout = result.stdout;
  } finally {
    await sandbox.dispose();
  }

  await keepSessionExport(input.sessionFile);

  let parsed: unknown = {};
  try {
    parsed = JSON.parse(stdout);
  } catch {
    parsed = {};
  }

  const answer = readAnswer(parsed);
  const usage = (parsed as { usage?: { session?: Record<string, unknown> } }).usage?.session ?? {};
  const usd = numberField(usage.estimated_usd_micros) / 1_000_000;
  const tools = readTools((parsed as { tools?: unknown }).tools);

  let outcome: MendResult['outcome'];
  let retryable: boolean;
  if (timedOut || exit === 143) {
    outcome = 'failed';
    retryable = true;
  } else if (exit === 75) {
    outcome = 'failed';
    retryable = true;
  } else if (exit === 0) {
    outcome = needsPersonAnswer(answer) ? 'needs-person' : 'edited';
    retryable = false;
  } else {
    outcome = 'failed';
    retryable = false;
  }

  return {
    outcome,
    retryable,
    answer,
    usd,
    seconds: Math.round((Date.now() - started) / 1000),
    model,
    exit,
    tools,
  };
}
