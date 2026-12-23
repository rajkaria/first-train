import { homedir } from 'node:os';
import { join } from 'node:path';
import { openMirror } from '../git/repo.js';
import type { GitHub } from '../github/client.js';
import type { PullRequest, ScanResult } from '../types.js';
import { fetchBase, fetchPull } from './fetch.js';
import { mapClashes } from './map.js';
import { sortQueue } from './scout.js';
import { selectTrain } from './select.js';
import { filterWorkflowChanges } from './workflows.js';

export interface ScanOptions {
  repo: string;
  github: GitHub;
  base?: string;
  baseRepo?: string;
  syncBase?: boolean;
  limit?: number;
  maxCars?: number;
  cacheDir?: string;
  cloneUrl?: string;
  baseCloneUrl?: string;
  now?: () => Date;
  onStep?: (text: string) => void;
}

function defaultCacheDir(): string {
  return process.env.FIRST_TRAIN_CACHE || join(homedir(), '.cache', 'first-train');
}

function mirrorDir(repo: string, cacheDir?: string): string {
  return join(cacheDir ?? defaultCacheDir(), `${repo.replace('/', '__')}.git`);
}

export async function scan(options: ScanOptions): Promise<ScanResult> {
  const { repo, github } = options;
  const limit = options.limit ?? 100;
  const onStep = options.onStep ?? (() => {});

  onStep('Reading the repository');
  const base = options.base ?? (await github.repoInfo(repo)).defaultBranch;

  onStep('Reading open pull requests');
  const { total, pulls } = await github.openPullRequests(repo, { base, limit });
  const split = sortQueue(pulls, base);

  const mirror = await openMirror(options.cloneUrl ?? `https://github.com/${repo}.git`, mirrorDir(repo, options.cacheDir));

  onStep('Fetching the base branch');
  if (options.syncBase === true && options.baseRepo !== undefined && options.baseRepo !== repo) {
    await github.syncFork(options.baseRepo, base);
  }
  const baseSha = await fetchBase(mirror, {
    repo,
    base,
    baseRepo: options.baseRepo,
    baseCloneUrl: options.baseCloneUrl,
  });

  onStep('Fetching pull request heads');
  const fetched: PullRequest[] = [];
  const failed: { number: number; reason: string }[] = [];
  for (const pull of split.ready) {
    try {
      const sha = await fetchPull(mirror, pull.number);
      fetched.push({ ...pull, headSha: sha });
    } catch {
      failed.push({ number: pull.number, reason: 'could not be fetched' });
    }
  }
  fetched.sort((a, b) => a.number - b.number);
  const checked = await filterWorkflowChanges(mirror, baseSha, fetched);
  const notReady = [...split.notReady, ...failed, ...checked.blocked].sort((a, b) => a.number - b.number);

  onStep('Testing pull request pairs');
  const map = await mapClashes({
    repo: mirror,
    baseSha,
    cars: checked.ready.map((pull) => ({ number: pull.number, sha: pull.headSha })),
    onProgress: (done, tested) => onStep(`Tested ${done} of ${tested} pairs`),
  });

  const withBase = new Set(map.clashesWithBase.map((item) => item.number));
  const candidates = checked.ready.filter((pull) => !withBase.has(pull.number));
  const hard = map.clashes.filter((clash) => clash.soft !== true);
  const train = selectTrain(candidates, hard, options.maxCars);

  return {
    repo,
    base,
    baseSha,
    scannedAt: (options.now ?? (() => new Date()))().toISOString(),
    open: total,
    read: pulls.length,
    ready: checked.ready,
    notReady,
    clashesWithBase: map.clashesWithBase.map((item) => item.number),
    pairsTested: map.pairsTested,
    clashes: map.clashes,
    train,
  };
}
