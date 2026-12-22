import type { PullRequest } from '../types.js';

export interface QueueSplit {
  ready: PullRequest[];
  notReady: { number: number; reason: string }[];
}

const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'deno.lock',
]);

const AGENT_FILES = new Set(['agents.md', 'claude.md', 'gemini.md', 'tirion-settings.toml']);
const AGENT_DIRS = new Set(['.agents', '.claude', '.cursor', '.tirion']);

function notReadyReason(pull: PullRequest, base: string): string | null {
  if (pull.isDraft) return 'draft';
  if (pull.baseRef !== base) return 'targets another branch';
  if (pull.checks === 'failed') return 'checks failed';
  if (pull.checks === 'pending') return 'checks still running';
  if (pull.checks === 'none') return 'no checks';
  if (pull.mergeable === 'CONFLICTING') return `GitHub says it conflicts with ${base}`;
  if (pull.mergeable === 'UNKNOWN') return 'GitHub has not worked out if it merges';
  return null;
}

export function sortQueue(pulls: readonly PullRequest[], base: string): QueueSplit {
  const ready: PullRequest[] = [];
  const notReady: { number: number; reason: string }[] = [];

  for (const pull of pulls) {
    const reason = notReadyReason(pull, base);
    if (reason === null) {
      ready.push(pull);
    } else {
      notReady.push({ number: pull.number, reason });
    }
  }

  ready.sort((a, b) => a.number - b.number);
  notReady.sort((a, b) => a.number - b.number);
  return { ready, notReady };
}

export function needsPerson(files: readonly string[]): string | null {
  for (const file of files) {
    const parts = file.replace(/\\/g, '/').split('/').filter((part) => part !== '' && part !== '.');
    if (parts.length === 0) continue;
    const name = parts[parts.length - 1]!.toLowerCase();
    const dirs = parts.slice(0, -1);

    if (dirs.includes('.github')) return 'changes .github/';
    if (LOCKFILES.has(name)) return 'changes a lockfile';
    if (name === '.npmrc') return 'changes .npmrc';
    if (name === '.gitattributes') return 'changes .gitattributes';
    if (name === '.gitmodules') return 'changes .gitmodules';
    if (AGENT_FILES.has(name) || dirs.some((dir) => AGENT_DIRS.has(dir))) {
      return 'changes agent instructions';
    }
  }
  return null;
}
