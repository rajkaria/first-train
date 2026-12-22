import { homedir } from 'node:os';
import { join } from 'node:path';
import { fetchRefs, openMirror, resolveSha } from '../git/repo.js';
import type { GitHub } from '../github/client.js';
import type { PullRequest, ScanResult } from '../types.js';
import { mapClashes } from './map.js';
import { sortQueue } from './scout.js';
import { selectTrain } from './select.js';

export interface ScanOptions {
  repo: string;
  github: GitHub;
  base?: string;
  baseRepo?: string;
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
  if (options.baseRepo !== undefined && options.baseRepo !== repo) {
    const baseUrl = options.baseCloneUrl ?? `https://github.com/${options.baseRepo}.git`;
    await mirror.git(['fetch', '--no-tags', '--force', baseUrl, `refs/heads/${base}:refs/first-train/base`]);
  } else {
    await fetchRefs(mirror, [`refs/heads/${base}:refs/first-train/base`]);
  }
  const baseSha = await resolveSha(mirror, 'refs/first-train/base');

  onStep('Fetching pull request heads');
  const fetched: PullRequest[] = [];
  const failed: { number: number; reason: string }[] = [];
  for (const pull of split.ready) {
    try {
      await fetchRefs(mirror, [`refs/pull/${pull.number}/head:refs/first-train/pr/${pull.number}`]);
      const sha = await resolveSha(mirror, `refs/first-train/pr/${pull.number}`);
      fetched.push({ ...pull, headSha: sha });
    } catch {
      failed.push({ number: pull.number, reason: 'could not be fetched' });
    }
  }
  fetched.sort((a, b) => a.number - b.number);
  const notReady = [...split.notReady, ...failed].sort((a, b) => a.number - b.number);

  onStep('Testing pull request pairs');
  const map = await mapClashes({
    repo: mirror,
    baseSha,
    cars: fetched.map((pull) => ({ number: pull.number, sha: pull.headSha })),
    onProgress: (done, tested) => onStep(`Tested ${done} of ${tested} pairs`),
  });

  const withBase = new Set(map.clashesWithBase.map((item) => item.number));
  const candidates = fetched.filter((pull) => !withBase.has(pull.number));
  const train = selectTrain(candidates, map.clashes, options.maxCars);

  return {
    repo,
    base,
    baseSha,
    scannedAt: (options.now ?? (() => new Date()))().toISOString(),
    open: total,
    read: pulls.length,
    ready: fetched,
    notReady,
    clashesWithBase: map.clashesWithBase.map((item) => item.number),
    pairsTested: map.pairsTested,
    clashes: map.clashes,
    train,
  };
}
