import type { Context } from '../context.js';
import type { Ledger } from '../ledger/ledger.js';
import { emptyOnTop } from './probe.js';
import { fetchBranch, publishBranch, type PublishDeps } from './publish.js';

export const ASK_AGAIN_MESSAGE = 'Ask SonarQube again. No file changed.';
export const SONAR_NO_ANSWER = 'SonarQube did not answer.';

export interface AskedResult {
  sha: string;
  asked: boolean;
  replace?: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function publishDeps(ctx: Context): PublishDeps {
  return {
    ledger: ctx.ledger,
    github: ctx.github,
    git: ctx.git,
    repo: ctx.config.repo,
    token: ctx.token,
  };
}

function askedEntry(ledger: Ledger, branch: string): { branch: string; old: string; new: string } | null {
  for (const entry of ledger.entries()) {
    if (entry.kind !== 'gate.asked-again' || entry.branch !== branch) continue;
    const old = text(entry.old);
    const next = text(entry.new);
    if (old !== '' && next !== '') return { branch, old, new: next };
  }
  return null;
}

function writeAsked(ledger: Ledger, branch: string, old: string, next: string): void {
  if (askedEntry(ledger, branch) !== null) return;
  ledger.write('gate.asked-again', { branch, old, new: next });
}

async function commitKnown(ctx: Context, sha: string): Promise<boolean> {
  const result = await ctx.git.git(['cat-file', '-e', `${sha}^{commit}`], { okCodes: [0, 1, 128] });
  return result.code === 0;
}

async function ensureLocal(ctx: Context, branch: string, sha: string): Promise<void> {
  if (await commitKnown(ctx, sha)) return;
  try {
    await fetchBranch(publishDeps(ctx), branch);
  } catch {
    return;
  }
}

async function isEmptyOnTop(ctx: Context, candidate: string, base: string): Promise<boolean> {
  try {
    const candidateTree = await ctx.git.git(['rev-parse', `${candidate}^{tree}`]);
    const baseTree = await ctx.git.git(['rev-parse', `${base}^{tree}`]);
    if (candidateTree.stdout.trim() !== baseTree.stdout.trim()) return false;
    const parents = await ctx.git.git(['rev-list', '--parents', '-n', '1', candidate]);
    const parts = parents.stdout.trim().split(/\s+/).filter((part) => part !== '');
    return parts.length === 2 && parts[1] === base;
  } catch {
    return false;
  }
}

async function isAskAgainCommit(ctx: Context, sha: string): Promise<boolean> {
  try {
    const result = await ctx.git.git(['show', '-s', '--format=%s', sha]);
    return result.stdout.trim() === ASK_AGAIN_MESSAGE;
  } catch {
    return false;
  }
}

export async function resolveAsked(ctx: Context, branch: string, sha: string): Promise<AskedResult> {
  const recorded = askedEntry(ctx.ledger, branch);
  if (recorded !== null) return { sha: recorded.new, asked: true, replace: recorded.old };
  if (await isAskAgainCommit(ctx, sha)) return { sha, asked: true };
  const onBranch = await ctx.github.branchSha(ctx.config.repo, branch);
  if (onBranch !== null && onBranch !== sha) {
    await ensureLocal(ctx, branch, onBranch);
    if (await isEmptyOnTop(ctx, onBranch, sha)) {
      writeAsked(ctx.ledger, branch, sha, onBranch);
      return { sha: onBranch, asked: true, replace: sha };
    }
  }
  return { sha, asked: false };
}

export async function askAgain(
  ctx: Context,
  input: { branch: string; old: string; baseSha: string },
): Promise<{ sha: string; replace: string }> {
  const next = await emptyOnTop(ctx, input.old, ASK_AGAIN_MESSAGE);
  writeAsked(ctx.ledger, input.branch, input.old, next);
  await publishBranch(publishDeps(ctx), { branch: input.branch, sha: next, baseSha: input.baseSha, replace: input.old });
  return { sha: next, replace: input.old };
}
