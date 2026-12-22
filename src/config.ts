import { readFile } from 'node:fs/promises';
import { trimTrailingSlashes } from './util/text.js';

export interface CheckConfig {
  name: string;
  run: string;
  report?: string;
}

export interface Config {
  repo: string;
  queue: string;
  base: string;
  syncBase: boolean;
  node: string;
  setup: string[];
  checks: CheckConfig[];
  checkMinutes: number;
  maxCars: number;
  limit: number;
  maxRepairsPerRound?: number;
  rescanMinutes?: number;
  until?: string;
  models: { crew: string; repair: string };
  budgetUsd: { night: number; repair: number };
  sonar?: { projectKey: string; host: string };
}

export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(
      problems.length === 1
        ? `The config has one problem: ${problems[0]} Fix first-train.config.json and run init again.`
        : `The config has ${problems.length} problems:\n${problems.map((p) => `- ${p}`).join('\n')}\nFix first-train.config.json and run init again.`,
    );
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
const CHECK_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,40}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const TOP_FIELDS = new Set([
  'repo',
  'queue',
  'base',
  'syncBase',
  'node',
  'setup',
  'checks',
  'checkMinutes',
  'maxCars',
  'limit',
  'maxRepairsPerRound',
  'rescanMinutes',
  'until',
  'models',
  'budgetUsd',
  'sonar',
]);
const MODEL_FIELDS = new Set(['crew', 'repair']);
const BUDGET_FIELDS = new Set(['night', 'repair']);
const SONAR_FIELDS = new Set(['projectKey', 'host']);
const CHECK_FIELDS = new Set(['name', 'run', 'report']);

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkUnknown(value: Obj, allowed: Set<string>, where: string, problems: string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      problems.push(`${where} has an unknown field "${key}".`);
    }
  }
}

function readRepoField(value: unknown, label: string, problems: string[]): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    problems.push(`${label} must be a repository name like "owner/repo".`);
    return undefined;
  }
  const repo = value.trim();
  if (!REPO_PATTERN.test(repo)) {
    problems.push(`${label} "${repo}" is not a repository name like "owner/repo".`);
    return undefined;
  }
  return repo;
}

function readPositiveNumber(value: unknown, label: string, problems: string[], integer: boolean): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    problems.push(`${label} must be a positive number.`);
    return undefined;
  }
  if (integer && !Number.isInteger(value)) {
    problems.push(`${label} must be a whole number.`);
    return undefined;
  }
  return value;
}

function readReport(value: unknown, label: string, problems: string[]): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    problems.push(`${label} must be a relative file path.`);
    return undefined;
  }
  const report = value.trim();
  if (report.startsWith('/') || /^[A-Za-z]:/.test(report)) {
    problems.push(`${label} must be a relative path, not an absolute one.`);
    return undefined;
  }
  const parts = report.split(/[\\/]/);
  if (parts.includes('..')) {
    problems.push(`${label} must not contain "..".`);
    return undefined;
  }
  return report;
}

function readChecks(value: unknown, problems: string[]): CheckConfig[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    problems.push('checks must be a list with at least one check.');
    return undefined;
  }
  const checks: CheckConfig[] = [];
  const seen = new Set<string>();
  let valid = true;
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index];
    const label = `checks[${index}]`;
    if (!isObject(raw)) {
      problems.push(`${label} must be an object with a name and a run command.`);
      valid = false;
      continue;
    }
    checkUnknown(raw, CHECK_FIELDS, label, problems);
    const name = raw.name;
    if (typeof name !== 'string' || !CHECK_NAME_PATTERN.test(name)) {
      problems.push(`${label}.name must be lowercase letters, digits and dashes, up to 41 characters, and start with a letter or digit.`);
      valid = false;
    } else if (seen.has(name)) {
      problems.push(`checks has more than one check named "${name}". Use a different name.`);
      valid = false;
    } else {
      seen.add(name);
    }
    if (typeof raw.run !== 'string' || raw.run.trim().length === 0) {
      problems.push(`${label}.run must be a command to run.`);
      valid = false;
    }
    let report: string | undefined;
    if (raw.report !== undefined) {
      report = readReport(raw.report, `${label}.report`, problems);
      if (report === undefined) valid = false;
    }
    if (typeof name === 'string' && typeof raw.run === 'string' && valid) {
      checks.push(report === undefined ? { name, run: raw.run } : { name, run: raw.run, report });
    }
  }
  return valid ? checks : undefined;
}

function readModels(value: unknown, problems: string[]): { crew: string; repair: string } {
  const defaults = { crew: 'deepseek:deepseek-flash', repair: 'deepseek-v4-pro' };
  if (value === undefined) return defaults;
  if (!isObject(value)) {
    problems.push('models must be an object with crew and repair model names.');
    return defaults;
  }
  checkUnknown(value, MODEL_FIELDS, 'models', problems);
  const out = { ...defaults };
  for (const key of ['crew', 'repair'] as const) {
    const item = value[key];
    if (item === undefined) continue;
    if (typeof item !== 'string' || item.trim().length === 0) {
      problems.push(`models.${key} must be a model name.`);
    } else {
      out[key] = item.trim();
    }
  }
  return out;
}

function readBudget(value: unknown, problems: string[]): { night: number; repair: number } {
  const defaults = { night: 20, repair: 1 };
  if (value === undefined) return defaults;
  if (!isObject(value)) {
    problems.push('budgetUsd must be an object with night and repair amounts.');
    return defaults;
  }
  checkUnknown(value, BUDGET_FIELDS, 'budgetUsd', problems);
  const out = { ...defaults };
  for (const key of ['night', 'repair'] as const) {
    const item = value[key];
    if (item === undefined) continue;
    const amount = readPositiveNumber(item, `budgetUsd.${key}`, problems, false);
    if (amount !== undefined) out[key] = amount;
  }
  return out;
}

function readSonar(value: unknown, problems: string[]): { projectKey: string; host: string } | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) {
    problems.push('sonar must be an object with projectKey.');
    return undefined;
  }
  checkUnknown(value, SONAR_FIELDS, 'sonar', problems);
  let projectKey: string | undefined;
  if (typeof value.projectKey !== 'string' || value.projectKey.trim().length === 0) {
    problems.push('sonar.projectKey must be the Sonar project key.');
  } else {
    projectKey = value.projectKey.trim();
  }
  let host = 'https://sonarcloud.io';
  if (value.host !== undefined) {
    if (typeof value.host !== 'string' || value.host.trim().length === 0) {
      problems.push('sonar.host must be a URL.');
    } else {
      try {
        const parsed = new URL(value.host.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          problems.push('sonar.host must start with http:// or https://.');
        } else {
          host = trimTrailingSlashes(value.host.trim());
        }
      } catch {
        problems.push(`sonar.host "${value.host}" is not a valid URL.`);
      }
    }
  }
  if (projectKey === undefined) return undefined;
  return { projectKey, host };
}

export function parseConfig(value: unknown): Config {
  if (!isObject(value)) {
    throw new ConfigError(['The config must be a JSON object.']);
  }
  const problems: string[] = [];
  checkUnknown(value, TOP_FIELDS, 'The config', problems);

  const repo = value.repo === undefined ? undefined : readRepoField(value.repo, 'repo', problems);
  if (value.repo === undefined) problems.push('repo is required, for example "owner/repo".');

  let queue = repo;
  if (value.queue !== undefined) {
    queue = readRepoField(value.queue, 'queue', problems);
  }
  if (queue === undefined) queue = repo ?? '';

  let base = 'main';
  if (value.base !== undefined) {
    if (typeof value.base !== 'string' || value.base.trim().length === 0) {
      problems.push('base must be a branch name.');
    } else {
      base = value.base.trim();
    }
  }

  let syncBase = false;
  if (value.syncBase !== undefined) {
    if (typeof value.syncBase !== 'boolean') {
      problems.push('syncBase must be true or false.');
    } else {
      syncBase = value.syncBase;
    }
  }
  if (syncBase && repo !== undefined && queue !== undefined && repo === queue) {
    problems.push('syncBase is only allowed when queue is a different repository from repo.');
  }

  let node = '24';
  if (value.node !== undefined) {
    if (typeof value.node === 'number' && Number.isFinite(value.node)) {
      node = String(value.node);
    } else if (typeof value.node === 'string' && value.node.trim().length > 0) {
      node = value.node.trim();
    } else {
      problems.push('node must be a Node version such as "24".');
    }
  }

  let setup: string[] = [];
  if (value.setup !== undefined) {
    if (!Array.isArray(value.setup) || value.setup.some((line) => typeof line !== 'string')) {
      problems.push('setup must be a list of commands.');
    } else {
      setup = value.setup as string[];
    }
  }

  let checks: CheckConfig[] | undefined;
  if (value.checks === undefined) {
    problems.push('checks is required and needs at least one check.');
  } else {
    checks = readChecks(value.checks, problems);
  }

  let checkMinutes = 20;
  if (value.checkMinutes !== undefined) {
    const minutes = readPositiveNumber(value.checkMinutes, 'checkMinutes', problems, true);
    if (minutes !== undefined) checkMinutes = minutes;
  }

  let maxCars = 12;
  if (value.maxCars !== undefined) {
    const cars = readPositiveNumber(value.maxCars, 'maxCars', problems, true);
    if (cars !== undefined) maxCars = cars;
  }

  let limit = 100;
  if (value.limit !== undefined) {
    const lim = readPositiveNumber(value.limit, 'limit', problems, true);
    if (lim !== undefined) limit = lim;
  }

  let maxRepairsPerRound = 4;
  if (value.maxRepairsPerRound !== undefined) {
    const amount = readPositiveNumber(value.maxRepairsPerRound, 'maxRepairsPerRound', problems, true);
    if (amount !== undefined) maxRepairsPerRound = amount;
  }

  let rescanMinutes = 20;
  if (value.rescanMinutes !== undefined) {
    const minutes = readPositiveNumber(value.rescanMinutes, 'rescanMinutes', problems, true);
    if (minutes !== undefined) rescanMinutes = minutes;
  }

  let until: string | undefined;
  if (value.until !== undefined) {
    if (typeof value.until !== 'string' || !TIME_PATTERN.test(value.until)) {
      problems.push('until must be a time like "06:00".');
    } else {
      until = value.until;
    }
  }

  const models = readModels(value.models, problems);
  const budgetUsd = readBudget(value.budgetUsd, problems);
  const sonar = readSonar(value.sonar, problems);

  if (problems.length > 0 || repo === undefined || checks === undefined) {
    throw new ConfigError(problems.length > 0 ? problems : ['repo and checks are required.']);
  }

  const config: Config = {
    repo,
    queue,
    base,
    syncBase,
    node,
    setup,
    checks,
    checkMinutes,
    maxCars,
    limit,
    maxRepairsPerRound,
    rescanMinutes,
    models,
    budgetUsd,
  };
  if (until !== undefined) config.until = until;
  if (sonar !== undefined) config.sonar = sonar;
  return config;
}

export async function loadConfig(file = 'first-train.config.json'): Promise<Config> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new ConfigError([`Cannot read ${file}. Create it, or run first-train init.`]);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'it is not valid JSON';
    throw new ConfigError([`${file} is not valid JSON: ${detail}. Fix the file and run init again.`]);
  }
  return parseConfig(value);
}
