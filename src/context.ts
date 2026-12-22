import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig, type Config } from './config.js';
import { createGitHub } from './github/http.js';
import { onlyWriteTo } from './github/guard.js';
import type { GitHub } from './github/client.js';
import { findToken } from './github/token.js';
import { openMirror, type Repo } from './git/repo.js';
import { openLedger, type Ledger } from './ledger/ledger.js';
import { mend } from './repair/mender.js';
import type { GateDeps } from './sonar/gate.js';
import type { RunModel } from './crew/ask.js';

export interface Context {
  config: Config;
  github: GitHub;
  git: Repo;
  ledger: Ledger;
  token: string;
  runDir: string;
  gate: GateDeps | null;
  modelKeys: Record<string, string>;
  mend: typeof mend;
  run?: RunModel;
  close: () => Promise<void>;
}

export interface ContextOptions {
  configFile?: string;
  runId?: string;
  runsDir?: string;
}

function defaultRunId(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
}

function cacheDir(): string {
  return process.env.FIRST_TRAIN_CACHE || join(homedir(), '.cache', 'first-train');
}

function mirrorDir(repo: string): string {
  return join(cacheDir(), `${repo.replace('/', '__')}.git`);
}

function providerOf(model: string): string {
  const colon = model.indexOf(':');
  return colon === -1 ? 'deepseek' : model.slice(0, colon);
}

function modelKeysFromEnv(env: NodeJS.ProcessEnv, models: readonly string[]): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const provider of new Set(models.map(providerOf))) {
    const name = `${provider.toUpperCase()}_API_KEY`;
    const value = env[name];
    if (value !== undefined && value.trim().length > 0) keys[provider] = value.trim();
  }
  return keys;
}

export async function openContext(options: ContextOptions = {}): Promise<Context> {
  const env = process.env;
  const config = await loadConfig(options.configFile);
  const token = await findToken(env);
  if (!token) {
    throw new Error('No GitHub token found. Run gh auth login, or set GITHUB_TOKEN.');
  }
  const github = onlyWriteTo(createGitHub({ token }), config.repo);
  const runId = options.runId ?? defaultRunId(new Date());
  const runsDir = options.runsDir ?? 'runs';
  const runDir = resolve(runsDir, runId);

  const mirror = await openMirror(`https://github.com/${config.queue}.git`, mirrorDir(config.queue));

  await mkdir(runDir, { recursive: true });
  const ledger = openLedger(join(runDir, 'ledger.jsonl'), runId);

  const gate: GateDeps | null = config.sonar
    ? {
        host: config.sonar.host,
        projectKey: config.sonar.projectKey,
        token: env.SONAR_TOKEN || undefined,
      }
    : null;

  const modelKeys = modelKeysFromEnv(env, [config.models.crew, config.models.repair]);

  return {
    config,
    github,
    git: mirror,
    ledger,
    token,
    runDir,
    gate,
    modelKeys,
    mend,
    close: async () => {
      ledger.close();
    },
  };
}
