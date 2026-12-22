import { parseArgs } from 'node:util';
import { createGitHub } from '../github/http.js';
import type { GitHub } from '../github/client.js';
import { findToken } from '../github/token.js';
import { scan } from '../queue/scan.js';
import { scanText } from '../report/scan-text.js';

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export const USAGE = [
  'Usage:',
  '  first-train scan <owner/repo> [--base b] [--limit n] [--max-cars n] [--json]  list pull requests that can land together',
  '  first-train init [owner/repo] [--config file] [--queue owner/repo] [--dry-run] [--force]  write the config and checks workflow',
  '  first-train repair <number> <number> [--config file] [--runs dir] [--run id]  repair a clash between two pull requests',
  '  first-train night [--config file] [--until 08:30 | --hours 7] [--run id] [--rescan 20] [--stop-when-done]  work through the night',
  '  first-train ride [--config file]  run one round and print the summary',
  '  first-train report [run id] [--runs folder] [--html file] [--md file] [--open]  write the morning report',
  '  first-train drill [--keep] [--json]  offline restart test: kill the round at named points and check nothing is done twice',
  '  first-train help  show this help',
  '  first-train --version  show the version',
].join('\n');

export interface ScanCommandIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env?: NodeJS.ProcessEnv;
  readToken?: () => Promise<string | null>;
  makeGithub?: (token: string) => GitHub;
}

export function parseRepo(value: string): string {
  let text = value.trim();
  const prefix = 'https://github.com/';
  if (text.startsWith(prefix)) {
    text = text.slice(prefix.length);
  }
  if (text.endsWith('/')) text = text.slice(0, -1);
  if (text.endsWith('.git')) text = text.slice(0, -4);
  const parts = text.split('/');
  if (parts.length !== 2) {
    throw new UsageError(`"${value}" is not owner/repo. Pass owner/repo or a GitHub URL.`);
  }
  const [owner, name] = parts;
  const valid = /^[A-Za-z0-9._-]+$/;
  if (!owner || !name || !valid.test(owner) || !valid.test(name)) {
    throw new UsageError(`"${value}" is not owner/repo. Pass owner/repo or a GitHub URL.`);
  }
  return `${owner}/${name}`;
}

function parsePositiveInt(value: string | undefined, flag: string, fallback: number | undefined): number | undefined {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1) {
    throw new UsageError(`${flag} needs a positive whole number.`);
  }
  return Number(value);
}

export interface ParsedScanArgs {
  repo: string;
  base?: string;
  limit?: number;
  maxCars?: number;
  json: boolean;
}

export function parseScanArgs(args: readonly string[]): ParsedScanArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        base: { type: 'string' },
        limit: { type: 'string' },
        'max-cars': { type: 'string' },
        json: { type: 'boolean', default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'could not read the options.');
  }
  const positionals = parsed.positionals;
  if (positionals.length !== 1) {
    throw new UsageError('scan needs one repository, as owner/repo.');
  }
  const repo = parseRepo(positionals[0]!);
  return {
    repo,
    base: parsed.values.base as string | undefined,
    limit: parsePositiveInt(parsed.values.limit as string | undefined, '--limit', undefined),
    maxCars: parsePositiveInt(parsed.values['max-cars'] as string | undefined, '--max-cars', undefined),
    json: parsed.values.json === true,
  };
}

export async function runScanCommand(args: readonly string[], io: ScanCommandIo): Promise<number> {
  const parsed = parseScanArgs(args);
  const env = io.env ?? process.env;
  const token = io.readToken
    ? await io.readToken()
    : await findToken(env);
  if (!token) {
    io.stderr('No GitHub token found. Run gh auth login, or set GITHUB_TOKEN.\n');
    return 1;
  }
  const github = io.makeGithub ? io.makeGithub(token) : createGitHub({ token });
  const result = await scan({
    repo: parsed.repo,
    github,
    base: parsed.base,
    limit: parsed.limit,
    maxCars: parsed.maxCars,
    onStep: (text) => {
      if (io.isTTY) io.stderr(`${text}\n`);
    },
  });
  if (parsed.json) {
    io.stdout(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const colour = io.isTTY && !env.NO_COLOR;
    io.stdout(scanText(result, { colour }));
  }
  return 0;
}
