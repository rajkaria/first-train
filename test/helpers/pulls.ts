import type { PullRequest } from '../../src/types.js';

export function pull(number: number, overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    number,
    title: `Pull ${number}`,
    author: 'alice',
    headSha: `sha${number}`,
    baseRef: 'main',
    createdAt: `2024-01-0${Math.min(9, number)}T00:00:00Z`,
    updatedAt: '2024-01-10T00:00:00Z',
    isDraft: false,
    mergeable: 'MERGEABLE',
    checks: 'passed',
    approved: false,
    additions: number,
    deletions: 0,
    url: `https://github.com/a/b/pull/${number}`,
    ...overrides,
  };
}
