import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, parseConfig, type CheckConfig, type Config } from '../config.js';
import { WORKFLOW, workflowFile } from '../train/workflow-file.js';
import { run } from '../util/run.js';
import { parseRepo, UsageError } from './scan.js';

export interface InitCommandIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

export interface ParsedInitArgs {
  repo?: string;
  config?: string;
  queue?: string;
  dryRun: boolean;
  force: boolean;
}

type Manager = 'npm' | 'pnpm' | 'yarn' | 'bun';

const PLACEHOLDER_CHECK: CheckConfig = {
  name: 'test',
  run: "echo 'Fill in the check command and remove this line'",
};

const LOCKFILES: ReadonlyArray<readonly [string, Manager]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
];

export function parseInitArgs(args: readonly string[]): ParsedInitArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        config: { type: 'string' },
        queue: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'could not read the options.');
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError('init takes at most one repository, as owner/repo.');
  }
  const result: ParsedInitArgs = {
    dryRun: parsed.values['dry-run'] === true,
    force: parsed.values.force === true,
  };
  const positional = parsed.positionals[0];
  if (positional !== undefined) result.repo = parseRepo(positional);
  const queue = parsed.values.queue as string | undefined;
  if (queue !== undefined) result.queue = parseRepo(queue);
  const config = parsed.values.config as string | undefined;
  if (config !== undefined) {
    if (config.trim().length === 0) throw new UsageError('--config needs a file path.');
    result.config = config;
  }
  return result;
}

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function writeText(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
}

function repoFromRemote(url: string): string | null {
  let text = url.trim();
  if (text.length === 0) return null;
  const looksLikeSsh = text.startsWith('git@') || (/^[^/]+:/.test(text) && !text.includes('://'));
  if (looksLikeSsh) {
    const colon = text.indexOf(':');
    if (colon !== -1) text = text.slice(colon + 1);
  } else if (text.includes('://')) {
    try {
      text = new URL(text).pathname;
    } catch {
      return null;
    }
  }
  text = text.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '');
  const parts = text.split('/').filter((part) => part.length > 0);
  if (parts.length < 2) return null;
  const candidate = `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
  return /^[\w.-]+\/[\w.-]+$/.test(candidate) ? candidate : null;
}

async function gitOutput(cwd: string, args: string[]): Promise<string | null> {
  try {
    const result = await run('git', args, { cwd });
    return result.stdout.trim();
  } catch {
    return null;
  }
}

async function originRepo(cwd: string): Promise<string | null> {
  const url = await gitOutput(cwd, ['remote', 'get-url', 'origin']);
  return url === null ? null : repoFromRemote(url);
}

async function remoteBase(cwd: string): Promise<string> {
  const head = await gitOutput(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (head !== null && head.length > 0) {
    return head.startsWith('origin/') ? head.slice('origin/'.length) : head;
  }
  const current = await gitOutput(cwd, ['symbolic-ref', '--short', 'HEAD']);
  if (current !== null && current.length > 0) return current;
  return 'main';
}

async function readPackageJson(cwd: string): Promise<Record<string, unknown> | null> {
  const text = await readText(join(cwd, 'package.json'));
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('package.json is not valid JSON. Fix it and run init again.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('package.json must contain a JSON object. Fix it and run init again.');
  }
  return value as Record<string, unknown>;
}

function managerFromField(pkg: Record<string, unknown> | null): Manager | null {
  const value = pkg?.packageManager;
  if (typeof value !== 'string') return null;
  const name = value.split('@')[0]?.trim();
  if (name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun') return name;
  return null;
}

async function detectManager(
  cwd: string,
  pkg: Record<string, unknown> | null,
): Promise<{ manager: Manager; locked: boolean }> {
  let lockedManager: Manager | null = null;
  for (const [file, manager] of LOCKFILES) {
    if (await exists(join(cwd, file))) {
      lockedManager = manager;
      break;
    }
  }
  const manager = managerFromField(pkg) ?? lockedManager ?? 'npm';
  return { manager, locked: lockedManager === manager };
}

function setupCommands(manager: Manager, locked: boolean): string[] {
  if (manager === 'npm') return [locked ? 'npm ci --ignore-scripts' : 'npm install --ignore-scripts'];
  const frozen = locked ? ' --frozen-lockfile' : '';
  return [`${manager} install${frozen} --ignore-scripts`];
}

function runScript(manager: Manager, script: string, extra: readonly string[] = []): string {
  const base = `${manager} run ${script}`;
  if (extra.length === 0) return base;
  return manager === 'yarn' ? `${base} ${extra.join(' ')}` : `${base} -- ${extra.join(' ')}`;
}

function runnerOf(command: string): 'vitest' | 'jest' | null {
  if (/\bvitest\b/.test(command)) return 'vitest';
  if (/\bjest\b/.test(command)) return 'jest';
  return null;
}

function testCheck(command: string, manager: Manager): CheckConfig {
  const runner = runnerOf(command);
  if (runner === 'vitest') {
    return {
      name: 'test',
      run: runScript(manager, 'test', ['--reporter=default', '--reporter=json', '--outputFile=first-train.json']),
      report: 'first-train.json',
    };
  }
  if (runner === 'jest') {
    return {
      name: 'test',
      run: runScript(manager, 'test', ['--json', '--outputFile=first-train.json']),
      report: 'first-train.json',
    };
  }
  return { name: 'test', run: runScript(manager, 'test') };
}

function scriptsOf(pkg: Record<string, unknown> | null): Record<string, unknown> {
  const raw = pkg?.scripts;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

function checksFromScripts(scripts: Record<string, unknown>, manager: Manager): CheckConfig[] {
  const checks: CheckConfig[] = [];
  const test = scripts.test;
  if (typeof test === 'string' && test.trim().length > 0) checks.push(testCheck(test, manager));
  for (const name of ['typecheck', 'type-check', 'tsc']) {
    const value = scripts[name];
    if (typeof value === 'string' && value.trim().length > 0) {
      checks.push({ name, run: runScript(manager, name) });
      break;
    }
  }
  if (typeof scripts.lint === 'string' && scripts.lint.trim().length > 0) {
    checks.push({ name: 'lint', run: runScript(manager, 'lint') });
  }
  return checks;
}

interface Generated {
  config: Config;
  text: string;
  note: string | null;
}

async function generateConfig(cwd: string, args: ParsedInitArgs): Promise<Generated> {
  const repo = args.repo ?? (await originRepo(cwd));
  if (repo === null) {
    throw new UsageError('Could not read owner/repo from the origin remote. Pass owner/repo on the command line.');
  }
  const base = await remoteBase(cwd);
  const queue = args.queue ?? repo;
  const pkg = await readPackageJson(cwd);
  const { manager, locked } = await detectManager(cwd, pkg);
  const setup = setupCommands(manager, locked);
  let checks = checksFromScripts(scriptsOf(pkg), manager);
  let note: string | null = null;
  if (pkg === null) {
    checks = [PLACEHOLDER_CHECK];
    note = 'No package.json was found. The config has one check to fill in.';
  } else if (checks.length === 0) {
    checks = [PLACEHOLDER_CHECK];
    note = 'No test, typecheck or lint script was found in package.json. The config has one check to fill in.';
  }
  const object = {
    repo,
    queue,
    base,
    syncBase: queue !== repo,
    node: '24',
    setup,
    checks,
  };
  const config = parseConfig(object);
  return { config, text: `${JSON.stringify(object, null, 2)}\n`, note };
}

function differenceLines(older: string, newer: string): string[] {
  const a = older.split('\n');
  const b = newer.split('\n');
  const lines: string[] = [];
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length && lines.length < 12; i += 1) {
    if (a[i] === b[i]) continue;
    if (a[i] !== undefined) lines.push(`- ${a[i]}`);
    if (b[i] !== undefined) lines.push(`+ ${b[i]}`);
  }
  if (lines.length > 0) lines.unshift('Lines that differ:');
  return lines;
}

async function applyWorkflow(
  workflowAbs: string,
  rendered: string,
  force: boolean,
  dryRun: boolean,
): Promise<string[]> {
  const rel = `.github/workflows/${WORKFLOW}`;
  const existing = await readText(workflowAbs);
  if (existing === rendered) return [`${rel} is already up to date.`];
  if (existing === null) {
    if (!dryRun) await writeText(workflowAbs, rendered);
    return [dryRun ? `Would write ${rel}.` : `Wrote ${rel}.`];
  }
  if (force) {
    if (!dryRun) await writeText(workflowAbs, rendered);
    return [dryRun ? `Would replace ${rel}.` : `Replaced ${rel}.`];
  }
  return [
    `${rel} exists and differs from the workflow init would write. It was not changed.`,
    'Run init with --force to replace it.',
    ...differenceLines(existing, rendered),
  ];
}

function nextSteps(base: string, configPath: string): string[] {
  return [
    'Next steps:',
    `1. Read .github/workflows/${WORKFLOW} and ${configPath}.`,
    `2. Commit both files to the base branch (${base}).`,
    '3. Set up SonarQube Cloud automatic analysis (optional). Add the sonar project key to the config if you use it.',
    '4. Set GITHUB_TOKEN, or run gh auth login. Set the model key, for example DEEPSEEK_API_KEY. Set SONAR_TOKEN for private SonarQube projects.',
    '5. Install Tirion for repairs.',
    '6. Run npx first-train ride.',
    'Pull request code is sent to the model provider you choose.',
  ];
}

export async function runInitCommand(args: readonly string[], io: InitCommandIo): Promise<number> {
  const parsed = parseInitArgs(args);
  const cwd = io.cwd ?? process.cwd();
  const configPath = parsed.config ?? 'first-train.config.json';
  const configAbs = join(cwd, configPath);
  const workflowAbs = join(cwd, '.github', 'workflows', WORKFLOW);
  const existingConfig = await readText(configAbs);
  const lines: string[] = [];
  if (parsed.dryRun) lines.push('Dry run. Nothing was written.');
  let config: Config;
  let note: string | null = null;
  if (existingConfig !== null) {
    config = await loadConfig(configAbs);
    lines.push(`Kept ${configPath} as it is.`);
  } else {
    const generated = await generateConfig(cwd, parsed);
    config = generated.config;
    note = generated.note;
    if (!parsed.dryRun) await writeText(configAbs, generated.text);
    lines.push(parsed.dryRun ? `Would write ${configPath}.` : `Wrote ${configPath}.`);
  }
  if (note !== null) lines.push(note);
  lines.push(...(await applyWorkflow(workflowAbs, workflowFile(config), parsed.force, parsed.dryRun)));
  lines.push(...nextSteps(config.base, configPath));
  io.stdout(`${lines.join('\n')}\n`);
  return 0;
}
