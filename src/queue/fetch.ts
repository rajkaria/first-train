import { fetchRefs, resolveSha, type Repo } from '../git/repo.js';

export interface FetchBaseInput {
  repo: string;
  base: string;
  baseRepo?: string;
  baseCloneUrl?: string;
}

export async function fetchBase(git: Repo, input: FetchBaseInput): Promise<string> {
  if (input.baseRepo !== undefined && input.baseRepo !== input.repo) {
    const url = input.baseCloneUrl ?? `https://github.com/${input.baseRepo}.git`;
    await git.git(['fetch', '--no-tags', '--force', url, `refs/heads/${input.base}:refs/first-train/base`]);
  } else {
    await fetchRefs(git, [`refs/heads/${input.base}:refs/first-train/base`]);
  }
  return resolveSha(git, 'refs/first-train/base');
}

export async function fetchPull(git: Repo, number: number): Promise<string> {
  await fetchRefs(git, [`refs/pull/${number}/head:refs/first-train/pr/${number}`]);
  return resolveSha(git, `refs/first-train/pr/${number}`);
}
