import type { Repo } from '../git/repo.js';
import type { PullRequest } from '../types.js';
import { pool } from '../util/pool.js';

export const WORKFLOW_REASON = 'changes .github/';

const CONCURRENCY = 8;
const SHA_PATTERN = /^[0-9a-f]{40}$/;

export function changesWorkflows(paths: readonly string[]): boolean {
  for (const path of paths) {
    if (path.split('/')[0] === '.github') return true;
  }
  return false;
}

async function changedFromBase(repo: Repo, baseSha: string, headSha: string): Promise<string[]> {
  const { stdout: base } = await repo.git(['merge-base', baseSha, headSha]);
  const mergeBase = base.trim();
  if (!SHA_PATTERN.test(mergeBase)) {
    throw new Error(`cannot find the merge base of ${headSha} and the base branch`);
  }
  const diff = await repo.git(['diff', '--name-only', '-z', '--no-renames', mergeBase, headSha]);
  return diff.stdout.split('\0').filter((part) => part !== '');
}

export async function filterWorkflowChanges(
  repo: Repo,
  baseSha: string,
  pulls: readonly PullRequest[],
): Promise<{ ready: PullRequest[]; blocked: { number: number; reason: string }[] }> {
  const blockedFlags = await pool(pulls, CONCURRENCY, async (pull) =>
    changesWorkflows(await changedFromBase(repo, baseSha, pull.headSha)),
  );
  const ready: PullRequest[] = [];
  const blocked: { number: number; reason: string }[] = [];
  pulls.forEach((pull, index) => {
    if (blockedFlags[index] === true) blocked.push({ number: pull.number, reason: WORKFLOW_REASON });
    else ready.push(pull);
  });
  return { ready, blocked };
}
