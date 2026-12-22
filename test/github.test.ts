import { describe, expect, it, vi } from 'vitest';
import { GitHubError } from '../src/github/client.js';
import type { CheckRun } from '../src/github/client.js';
import { createGitHub } from '../src/github/http.js';
import { createFakeGitHub } from '../src/github/fake.js';
import { findToken } from '../src/github/token.js';

type MockFetch = typeof fetch;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function pullWithNumber(number: number) {
  return {
    number,
    title: `PR ${number}`,
    author: 'alice',
    headSha: `sha${number}`,
    baseRef: 'main',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-02T00:00:00Z',
    isDraft: false,
    mergeable: 'MERGEABLE',
    checks: 'passed',
    approved: false,
    additions: 1,
    deletions: 0,
    url: `https://github.com/a/b/pull/${number}`,
  } as const;
}

function makeNode(
  number: number,
  rollup: string | null,
  reviewDecision: string | null = null,
  mergeable = 'MERGEABLE',
): Record<string, unknown> {
  return {
    number,
    title: `PR ${number}`,
    author: { login: 'alice' },
    headRefOid: `sha${number}`,
    baseRefName: 'main',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-02T00:00:00Z',
    isDraft: false,
    mergeable,
    additions: 1,
    deletions: 0,
    url: `https://github.com/a/b/pull/${number}`,
    reviewDecision,
    commits: rollup === null ? { nodes: [] } : { nodes: [{ commit: { statusCheckRollup: { state: rollup } } }] },
  };
}

function makeNodes(count: number, start = 1): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  for (let i = 0; i < count; i += 1) nodes.push(makeNode(start + i, 'SUCCESS'));
  return nodes;
}

function openPullsResponse(nodes: Record<string, unknown>[], total: number, hasNext = false, endCursor: string | null = null): Response {
  return jsonResponse({
    data: { repository: { pullRequests: { totalCount: total, pageInfo: { endCursor, hasNextPage: hasNext }, nodes } } },
  });
}

describe('findToken', () => {
  it('reads env tokens in order before gh', async () => {
    const read = vi.fn(async () => 'gh-token');
    expect(await findToken({ FIRST_TRAIN_GITHUB_TOKEN: 'first' }, read)).toBe('first');
    expect(read).not.toHaveBeenCalled();
    expect(await findToken({ GITHUB_TOKEN: 'second' }, read)).toBe('second');
    expect(await findToken({ GH_TOKEN: 'third' }, read)).toBe('third');
    expect(await findToken({}, read)).toBe('gh-token');
    expect(await findToken({}, vi.fn(async () => null))).toBeNull();
  });
});

describe('createGitHub', () => {
  it('refuses a bad repository name', async () => {
    let called = false;
    const fetch: MockFetch = async () => {
      called = true;
      return jsonResponse({});
    };
    const github = createGitHub({ token: 't', fetch });
    await expect(github.repoInfo('not-a-repo')).rejects.toThrow(GitHubError);
    await expect(github.repoInfo('a/b/c')).rejects.toThrow(GitHubError);
    await expect(github.repoInfo('a b/c')).rejects.toThrow(GitHubError);
    expect(called).toBe(false);
  });

  it('pages through open pull requests until the limit', async () => {
    const fetch: MockFetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { variables: { after: string | null; first: number } };
      if (body.variables.after === null) {
        return openPullsResponse(makeNodes(50), 60, true, 'c1');
      }
      return openPullsResponse(makeNodes(10, 51), 60, false, null);
    };
    const github = createGitHub({ token: 't', fetch });
    const { total, pulls } = await github.openPullRequests('a/b', { base: 'main', limit: 60 });
    expect(total).toBe(60);
    expect(pulls).toHaveLength(60);
    expect(pulls[0]?.number).toBe(1);
    expect(pulls[50]?.number).toBe(51);
    expect(pulls[59]?.number).toBe(60);
  });

  it('maps rollup states and review decision', async () => {
    const nodes = [
      makeNode(1, 'SUCCESS'),
      makeNode(2, 'FAILURE'),
      makeNode(3, 'ERROR'),
      makeNode(4, 'PENDING'),
      makeNode(5, 'EXPECTED'),
      makeNode(6, null, 'APPROVED'),
    ];
    const fetch: MockFetch = async () => openPullsResponse(nodes, 6);
    const github = createGitHub({ token: 't', fetch });
    const { pulls } = await github.openPullRequests('a/b', { base: 'main', limit: 10 });
    expect(pulls.map((pull) => pull.checks)).toEqual(['passed', 'failed', 'failed', 'pending', 'pending', 'none']);
    expect(pulls.map((pull) => pull.approved)).toEqual([false, false, false, false, false, true]);
  });

  it('asks again for pulls whose mergeable is UNKNOWN', async () => {
    const queries: string[] = [];
    const fetch: MockFetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { query: string };
      queries.push(body.query);
      if (body.query.includes('OpenPulls')) {
        return openPullsResponse([makeNode(1, 'SUCCESS', null, 'UNKNOWN')], 1);
      }
      return jsonResponse({ data: { repository: { pullRequest: { number: 1, mergeable: 'MERGEABLE' } } } });
    };
    const github = createGitHub({ token: 't', fetch, sleep: async () => {} });
    const { pulls } = await github.openPullRequests('a/b', { base: 'main', limit: 10 });
    expect(pulls[0]?.mergeable).toBe('MERGEABLE');
    expect(queries.filter((query) => query.includes('SinglePull')).length).toBeGreaterThanOrEqual(1);
  });

  it('waits for retry-after on a rate limit', async () => {
    const waits: number[] = [];
    let calls = 0;
    const fetch: MockFetch = async () => {
      calls += 1;
      if (calls === 1) return new Response('', { status: 429, headers: { 'retry-after': '2' } });
      return jsonResponse({ default_branch: 'main', private: false });
    };
    const github = createGitHub({
      token: 't',
      fetch,
      sleep: async (ms: number) => {
        waits.push(ms);
      },
    });
    const info = await github.repoInfo('a/b');
    expect(info).toEqual({ defaultBranch: 'main', private: false });
    expect(waits).toContain(2000);
  });

  it('sends the pull request body as a JSON object field', async () => {
    let sent: unknown;
    const fetch: MockFetch = async (_input, init) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({});
    };
    const github = createGitHub({ token: 't', fetch });
    await github.updatePullBody('a/b', 7, 'hello world');
    expect(sent).toEqual({ body: 'hello world' });
  });

  it('updates a pull request title through updatePull', async () => {
    let sent: unknown;
    const fetch: MockFetch = async (_input, init) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({});
    };
    const github = createGitHub({ token: 't', fetch });
    await github.updatePull('a/b', 9, { title: 'First Train: 2 pull requests, ready to merge' });
    expect(sent).toEqual({ title: 'First Train: 2 pull requests, ready to merge' });
  });

  it('looks a pull request up by number', async () => {
    let variables: Record<string, unknown> | undefined;
    const fetch: MockFetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { variables: Record<string, unknown> };
      variables = body.variables;
      return jsonResponse({ data: { repository: { pullRequest: makeNode(205, 'SUCCESS') } } });
    };
    const github = createGitHub({ token: 't', fetch });
    const found = await github.pullRequest('a/b', 205);
    expect(variables).toMatchObject({ owner: 'a', name: 'b', number: 205 });
    expect(found?.number).toBe(205);
    expect(found?.title).toBe('PR 205');
  });

  it('returns null when the pull request is missing', async () => {
    const fetch: MockFetch = async () => jsonResponse({ data: { repository: { pullRequest: null } } });
    const github = createGitHub({ token: 't', fetch });
    expect(await github.pullRequest('a/b', 999)).toBeNull();
  });

  it('gives each try a signal and retries a timeout like a network error', async () => {
    let calls = 0;
    const waits: number[] = [];
    const fetch: MockFetch = async (_input, init) => {
      calls += 1;
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      if (calls === 1) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      return jsonResponse({ default_branch: 'main', private: false });
    };
    const github = createGitHub({
      token: 't',
      fetch,
      sleep: async (ms: number) => {
        waits.push(ms);
      },
    });
    const info = await github.repoInfo('a/b');
    expect(info.defaultBranch).toBe('main');
    expect(calls).toBe(2);
    expect(waits).toContain(1000);
  });

  it('retries a GraphQL answer with a RATE_LIMITED error', async () => {
    let calls = 0;
    const waits: number[] = [];
    const fetch: MockFetch = async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse({ errors: [{ type: 'RATE_LIMITED', message: 'slow down' }] });
      }
      return openPullsResponse([], 0);
    };
    const github = createGitHub({
      token: 't',
      fetch,
      sleep: async (ms: number) => {
        waits.push(ms);
      },
    });
    const { total } = await github.openPullRequests('a/b', { base: 'main', limit: 10 });
    expect(total).toBe(0);
    expect(calls).toBe(2);
    expect(waits).toContain(1000);
  });

  it('does not retry a POST that creates something', async () => {
    let calls = 0;
    const fetch: MockFetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ message: 'boom' }), { status: 500 });
    };
    const github = createGitHub({ token: 't', fetch });
    let caught: unknown;
    try {
      await github.createPull('a/b', { head: 'feat', base: 'main', title: 't', body: 'b' });
    } catch (error) {
      caught = error;
    }
    expect(calls).toBe(1);
    expect(caught).toBeInstanceOf(GitHubError);
    expect((caught as GitHubError).retryable).toBe(true);
  });

  it('keeps the method, path and GitHub message on a 403', async () => {
    const token = 'secret-token-abc';
    const fetch: MockFetch = async () =>
      new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), { status: 403 });
    const github = createGitHub({ token, fetch });
    let caught: unknown;
    try {
      await github.updatePull('a/b', 7, { title: 't' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GitHubError);
    const message = (caught as Error).message;
    expect(message).toContain('PATCH');
    expect(message).toContain('/repos/a/b/pulls/7');
    expect(message).toContain('Resource not accessible by integration');
    expect(message).not.toContain(token);
  });

  it('never puts the token in an error message', async () => {
    const token = 'secret-token-abc';
    const fetch: MockFetch = async () => new Response(JSON.stringify({ message: `failed with ${token}` }), { status: 500 });
    const github = createGitHub({ token, fetch });
    let message = '';
    try {
      await github.createPull('a/b', { head: 'feat', base: 'main', title: 't', body: 'b' });
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }
    expect(message.length).toBeGreaterThan(0);
    expect(message).not.toContain(token);
  });

  it('does not send the token after a redirect to another host', async () => {
    const seen: { host: string; authorization: string | null }[] = [];
    const fetch: MockFetch = async (input, init) => {
      const url = new URL(String(input));
      seen.push({ host: url.host, authorization: init?.headers ? new Headers(init.headers).get('authorization') : null });
      if (url.host === 'api.github.com') {
        return new Response('', { status: 302, headers: { location: 'https://logs.example.com/x' } });
      }
      return new Response('log content', { status: 200 });
    };
    const github = createGitHub({ token: 'tok', fetch, apiUrl: 'https://api.github.com' });
    const log = await github.jobLog('a/b', 7);
    expect(log).toBe('log content');
    expect(seen).toHaveLength(2);
    expect(seen[0]?.authorization).toBe('Bearer tok');
    expect(seen[1]?.authorization).toBeNull();
  });

  it('stops and throws when an artifact is larger than maxBytes', async () => {
    const fetch: MockFetch = async () => new Response(new Uint8Array(100), { status: 200 });
    const github = createGitHub({ token: 't', fetch });
    await expect(github.downloadArtifact('a/b', 1, 50)).rejects.toThrow(/larger than 50/);
  });

  it('returns artifact bytes within the limit', async () => {
    const data = new Uint8Array([1, 2, 3]);
    const fetch: MockFetch = async () => new Response(data, { status: 200 });
    const github = createGitHub({ token: 't', fetch });
    const out = await github.downloadArtifact('a/b', 1, 3);
    expect(Array.from(out)).toEqual([1, 2, 3]);
  });
});

describe('createFakeGitHub', () => {
  it('records calls and mutates state', async () => {
    const { github, calls } = createFakeGitHub({ writable: ['a/b'] });
    const pull = await github.createPull('a/b', { head: 'feat', base: 'main', title: 't', body: 'b' });
    expect(await github.findPull('a/b', 'feat', 'main')).toEqual(pull);
    expect(calls.map((call) => call.method)).toEqual(['createPull', 'findPull']);
  });

  it('dispatchWorkflow queues a run and finishRun completes it', async () => {
    const { github, state } = createFakeGitHub({ writable: ['a/b'] });
    await github.dispatchWorkflow('a/b', 'ci.yml', 'main', { title: 'night build' });
    const runs = await github.workflowRuns('a/b', 'ci.yml');
    expect(runs).toHaveLength(1);
    expect(runs[0]?.title).toBe('night build');
    expect(runs[0]?.status).toBe('queued');
    const runId = runs[0]!.id;
    const jobs = [{ id: 1, name: 'test', status: 'completed', conclusion: 'success', url: 'u' }];
    const artifactData = new Uint8Array([9]);
    state.finishRun(runId, { conclusion: 'success', jobs, artifacts: [{ name: 'out', data: artifactData }] });
    const after = await github.workflowRuns('a/b', 'ci.yml');
    expect(after[0]?.status).toBe('completed');
    expect(after[0]?.conclusion).toBe('success');
    expect(await github.workflowJobs('a/b', runId)).toEqual(jobs);
    const artifacts = await github.artifacts('a/b', runId);
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]?.bytes).toBe(1);
    expect(Array.from(await github.downloadArtifact('a/b', artifacts[0]!.id, 1))).toEqual([9]);
  });

  it('finds a pull request by number in the fake beyond the first page', async () => {
    const { github, state } = createFakeGitHub();
    state.pulls.push(pullWithNumber(205));
    expect((await github.pullRequest('a/b', 205))?.number).toBe(205);
    expect(await github.pullRequest('a/b', 404)).toBeNull();
  });

  it('updates a pull request title in the fake', async () => {
    const { github, state } = createFakeGitHub({ writable: ['a/b'] });
    state.shas['a/b:feat'] = 'sha';
    const created = await github.createPull('a/b', { head: 'feat', base: 'main', title: 'old', body: 'body' });
    await github.updatePull('a/b', created.number, { title: 'new' });
    expect(state.owned[0]?.pull.title).toBe('new');
    expect(state.owned[0]?.pull.body).toBe('body');
  });

  it('setCheckRuns sets check runs for a sha', async () => {
    const { github, state } = createFakeGitHub();
    const runs: CheckRun[] = [{ name: 'lint', app: 'github-actions', headSha: 's', status: 'completed', conclusion: 'success', url: 'u', summary: '' }];
    state.setCheckRuns('s', runs);
    expect(await github.checkRuns('a/b', 's')).toEqual(runs);
  });

  it('failNext before changes nothing', async () => {
    const { github, state, failNext } = createFakeGitHub({ writable: ['a/b'] });
    failNext('createPull', new Error('nope'), 'before');
    await expect(github.createPull('a/b', { head: 'f', base: 'main', title: 't', body: 'b' })).rejects.toThrow('nope');
    expect(state.owned).toHaveLength(0);
  });

  it('failNext after still changes state', async () => {
    const { github, state, failNext } = createFakeGitHub({ writable: ['a/b'] });
    failNext('createPull', new Error('late'), 'after');
    await expect(github.createPull('a/b', { head: 'f', base: 'main', title: 't', body: 'b' })).rejects.toThrow('late');
    expect(state.owned).toHaveLength(1);
  });

  it('refuses writes to a repository that is not writable', async () => {
    const { github, state, calls } = createFakeGitHub({ writable: ['a/b'] });
    await expect(
      github.createPull('c/d', { head: 'f', base: 'main', title: 't', body: 'b' }),
    ).rejects.toThrow('First Train may only write to a/b, not c/d.');
    expect(state.owned).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(await github.repoInfo('c/d')).toEqual({ defaultBranch: 'main', private: false });
  });
});
