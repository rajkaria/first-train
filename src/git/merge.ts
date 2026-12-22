import { resolveSha, type Repo } from './repo.js';

export interface MergeResult {
  clean: boolean;
  tree: string;
  files: string[];
}

const MERGE_TREE_ARGS = ['merge-tree', '--write-tree', '--name-only', '-z', '--no-messages'];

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
  const files = Array.from(new Set(parts.slice(1).filter((part) => part !== ''))).sort();
  return { clean: result.code === 0, tree, files };
}

export async function commitMerge(
  repo: Repo,
  tree: string,
  parents: readonly string[],
  message: string,
  date?: string,
): Promise<string> {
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

  const result = await repo.git(args, { env, input: message });
  return result.stdout.trim();
}
