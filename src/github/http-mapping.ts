import type { CheckRun, OpenPull, WorkflowJob, WorkflowRun } from './client.js';
import type { CheckState, PullRequest } from '../types.js';
import type { Transport } from './http-transport.js';

export const OPEN_PULLS_QUERY = `
query OpenPulls($owner: String!, $name: String!, $base: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: $first, baseRefName: $base, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }, after: $after) {
      totalCount
      pageInfo { endCursor hasNextPage }
      nodes {
        number
        title
        author { login }
        headRefOid
        baseRefName
        createdAt
        updatedAt
        isDraft
        mergeable
        additions
        deletions
        url
        reviewDecision
        commits(last: 1) {
          nodes { commit { statusCheckRollup { state } } }
        }
      }
    }
  }
}`;

export const PULL_BY_NUMBER_QUERY = `
query PullByNumber($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number
      title
      author { login }
      headRefOid
      baseRefName
      createdAt
      updatedAt
      isDraft
      mergeable
      additions
      deletions
      url
      reviewDecision
      commits(last: 1) {
        nodes { commit { statusCheckRollup { state } } }
      }
    }
  }
}`;

export const SINGLE_PULL_QUERY = `
query SinglePull($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { number mergeable }
  }
}`;

function rollupToChecks(state: unknown): CheckState {
  if (state === 'SUCCESS') return 'passed';
  if (state === 'FAILURE' || state === 'ERROR') return 'failed';
  if (state === 'PENDING' || state === 'EXPECTED') return 'pending';
  return 'none';
}

export function mapPull(node: Record<string, any>): PullRequest {
  const commits = Array.isArray(node.commits?.nodes) ? node.commits.nodes : [];
  const commit = commits[0] as { commit?: { statusCheckRollup?: { state?: unknown } } } | undefined;
  return {
    number: node.number,
    title: node.title ?? '',
    author: node.author?.login ?? '',
    headSha: node.headRefOid ?? '',
    baseRef: node.baseRefName ?? '',
    createdAt: node.createdAt ?? '',
    updatedAt: node.updatedAt ?? '',
    isDraft: node.isDraft === true,
    mergeable: node.mergeable ?? 'UNKNOWN',
    checks: rollupToChecks(commit?.commit?.statusCheckRollup?.state),
    approved: node.reviewDecision === 'APPROVED',
    additions: node.additions ?? 0,
    deletions: node.deletions ?? 0,
    url: node.url ?? '',
  };
}

export async function resolveUnknown(
  transport: Transport,
  owner: string,
  name: string,
  pulls: PullRequest[],
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    const still = pulls.filter((pull) => pull.mergeable === 'UNKNOWN');
    if (still.length === 0) break;
    if (round > 0) await sleep(2000);
    for (const pull of still) {
      const data = await transport.graphql(SINGLE_PULL_QUERY, { owner, name, number: pull.number });
      const merged = data.repository?.pullRequest?.mergeable;
      if (merged && merged !== 'UNKNOWN') pull.mergeable = merged;
    }
  }
}

export function mapOpenPull(data: Record<string, any>): OpenPull {
  return {
    number: data.number,
    headSha: data.head?.sha ?? '',
    headRef: data.head?.ref ?? '',
    url: data.html_url ?? '',
    title: data.title ?? '',
    body: data.body ?? '',
  };
}

export function mapCheckRun(data: Record<string, any>): CheckRun {
  return {
    name: data.name ?? '',
    app: data.app?.slug ?? data.app?.name ?? '',
    headSha: data.head_sha ?? '',
    status: data.status ?? 'completed',
    conclusion: data.conclusion ?? null,
    url: data.html_url ?? '',
    summary: data.output?.summary ?? '',
  };
}

export function mapWorkflowRun(data: Record<string, any>): WorkflowRun {
  return {
    id: data.id,
    title: data.display_title ?? data.name ?? '',
    headSha: data.head_sha ?? '',
    status: data.status ?? '',
    conclusion: data.conclusion ?? null,
    url: data.html_url ?? '',
    createdAt: data.created_at ?? '',
  };
}

export function mapWorkflowJob(data: Record<string, any>): WorkflowJob {
  return {
    id: data.id,
    name: data.name ?? '',
    status: data.status ?? '',
    conclusion: data.conclusion ?? null,
    url: data.html_url ?? '',
  };
}
