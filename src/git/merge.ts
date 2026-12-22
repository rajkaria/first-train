import { byText, withRunLine } from '../util/text.js';
import { resolveSha, type Repo } from './repo.js';

export interface MergeResult {
  clean: boolean;
  tree: string;
  files: string[];
}

const MERGE_TREE_ARGS = ['-c', 'merge.conflictStyle=diff3', 'merge-tree', '--write-tree', '--name-only', '-z', '--no-messages'];
const SHA_PATTERN = /^[0-9a-f]{40}$/;

const IDENT = {
  name: 'First Train',
  email: 'first-train@users.noreply.github.com',
};

export async function testMerge(repo: Repo, ours: string, theirs: string): Promise<MergeResult> {
  const oursSha = await resolveSha(repo, ours);
  const theirsSha = await resolveSha(repo, theirs);
  const result = await repo.git([...MERGE_TREE_ARGS, oursSha, theirsSha], { okCodes: [0, 1] });
  const parts = result.stdout.split('\0');
  const tree = parts[0] ?? '';
  const files = Array.from(new Set(parts.slice(1).filter((part) => part !== ''))).sort(byText);
  return { clean: result.code === 0, tree, files };
}

function assertSha(sha: string): void {
  if (!SHA_PATTERN.test(sha)) {
    throw new Error(`merge-tree needs a full 40 character commit sha, got "${sha}"`);
  }
}

export async function testMerges(
  repo: Repo,
  pairs: readonly { ours: string; theirs: string }[],
): Promise<MergeResult[]> {
  for (const pair of pairs) {
    assertSha(pair.ours);
    assertSha(pair.theirs);
  }
  if (pairs.length === 0) return [];

  const input = `${pairs.map((pair) => `${pair.ours} ${pair.theirs}`).join('\n')}\n`;
  const result = await repo.git([...MERGE_TREE_ARGS, '--stdin'], { input });
  const tokens = result.stdout.split('\0');
  const answers: MergeResult[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (i === tokens.length - 1 && tokens[i] === '') break;
    const status = tokens[i]!;
    i += 1;
    if (status !== '0' && status !== '1') {
      throw new Error(`unexpected merge-tree status "${status}"`);
    }
    const tree = tokens[i];
    i += 1;
    if (tree === undefined) {
      throw new Error('merge-tree output ended before the tree');
    }
    const files: string[] = [];
    while (i < tokens.length && tokens[i] !== '') {
      files.push(tokens[i]!);
      i += 1;
    }
    if (i >= tokens.length) {
      throw new Error('merge-tree output ended inside a record');
    }
    i += 1;
    answers.push({
      clean: status === '1',
      tree,
      files: Array.from(new Set(files)).sort(byText),
    });
  }
  if (answers.length !== pairs.length) {
    throw new Error(`merge-tree answered ${answers.length} merges for ${pairs.length} pairs`);
  }
  return answers;
}

export async function commitMerge(
  repo: Repo,
  tree: string,
  parents: readonly string[],
  message: string,
  date?: string,
  runId?: string,
): Promise<string> {
  const fullMessage = runId === undefined ? message : withRunLine(message, runId);
  const args = ['commit-tree', tree];
  for (const parent of parents) {
    args.push('-p', parent);
  }

  const env: Record<string, string> = {
    GIT_AUTHOR_NAME: IDENT.name,
    GIT_AUTHOR_EMAIL: IDENT.email,
    GIT_COMMITTER_NAME: IDENT.name,
    GIT_COMMITTER_EMAIL: IDENT.email,
  };
  if (date !== undefined) {
    env.GIT_AUTHOR_DATE = date;
    env.GIT_COMMITTER_DATE = date;
  }

  const result = await repo.git(args, { env, input: fullMessage });
  return result.stdout.trim();
}
