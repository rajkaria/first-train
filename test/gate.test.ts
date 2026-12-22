import { describe, expect, it } from 'vitest';
import { gateIssues, readGate, waitForGate, type GateDeps } from '../src/sonar/gate.js';

interface Call {
  url: string;
  headers: Record<string, string>;
}

function makeFetch(handler: (url: string) => Response): { fetch: typeof globalThis.fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, headers });
    return handler(url);
  };
  return { fetch: fetchFn as typeof globalThis.fetch, calls };
}

function deps(fetch: typeof globalThis.fetch, overrides: Partial<GateDeps> = {}): GateDeps {
  return {
    fetch,
    token: 'secret-token',
    host: 'https://sonarcloud.io',
    projectKey: 'acme_app',
    sleep: async () => {},
    ...overrides,
  };
}

function listResponse(pullRequests: unknown[]): Response {
  return new Response(JSON.stringify({ pullRequests }), { status: 200 });
}

const want = { pullRequest: 7, sha: 'abc123' };

describe('readGate', () => {
  it('passes only when the wanted sha has status OK', async () => {
    const { fetch, calls } = makeFetch(() =>
      listResponse([
        {
          key: '7',
          analysisDate: '2026-12-22T10:44:49+0000',
          commit: { sha: 'abc123' },
          status: { qualityGateStatus: 'OK' },
        },
      ]),
    );
    const gate = await readGate(deps(fetch), want);
    expect(gate).toMatchObject({ state: 'passed', passed: true, sha: 'abc123' });
    expect(gate.analysedAt).toBe('2026-12-22T10:44:49+0000');
    expect(gate.url).toBe('https://sonarcloud.io/dashboard?id=acme_app&pullRequest=7');
    expect(calls[0]?.headers['Authorization']).toContain('secret-token');
    expect(calls[0]?.url).toContain('project=acme_app');
  });

  it('is waiting when there is no analysis for the pull request', async () => {
    const { fetch } = makeFetch(() => listResponse([]));
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('waiting');
  });

  it('is waiting when the analysis is for another commit', async () => {
    const { fetch } = makeFetch(() =>
      listResponse([
        {
          key: '7',
          analysisDate: '2026-12-22T10:44:49+0000',
          commit: { sha: 'oldsha' },
          status: { qualityGateStatus: 'OK' },
        },
      ]),
    );
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('waiting');
    expect(gate.sha).toBe('oldsha');
  });

  it('fails on ERROR with the counts', async () => {
    const { fetch } = makeFetch(() =>
      listResponse([
        {
          key: '7',
          analysisDate: '2026-12-22T10:44:49+0000',
          commit: { sha: 'abc123' },
          status: { qualityGateStatus: 'ERROR', bugs: 2, vulnerabilities: 1, codeSmells: 5 },
        },
      ]),
    );
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('failed');
    expect(gate.reason).toContain('2 bugs');
  });

  it('is waiting on NONE', async () => {
    const { fetch } = makeFetch(() =>
      listResponse([
        {
          key: '7',
          analysisDate: null,
          commit: { sha: 'abc123' },
          status: { qualityGateStatus: 'NONE' },
        },
      ]),
    );
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('waiting');
  });

  it('is an error on an unknown status', async () => {
    const { fetch } = makeFetch(() =>
      listResponse([
        {
          key: '7',
          analysisDate: null,
          commit: { sha: 'abc123' },
          status: { qualityGateStatus: 'SOMETHING_NEW' },
        },
      ]),
    );
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('error');
  });

  it('retries three times on HTTP 500, then errors without the token', async () => {
    const { fetch, calls } = makeFetch(() => new Response('upstream broke secret-token', { status: 500 }));
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('error');
    expect(calls).toHaveLength(4);
    expect(gate.reason).not.toContain('secret-token');
  });
});

describe('waitForGate', () => {
  it('returns passed once the exact commit passes', async () => {
    let round = 0;
    let time = 0;
    const { fetch } = makeFetch(() => {
      round += 1;
      if (round === 1) return listResponse([]);
      return listResponse([
        {
          key: '7',
          analysisDate: '2026-12-22T10:44:49+0000',
          commit: { sha: 'abc123' },
          status: { qualityGateStatus: 'OK' },
        },
      ]);
    });
    const gate = await waitForGate(
      deps(fetch, {
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
      }),
      want,
      { timeoutMs: 10_000, pollMs: 1000 },
    );
    expect(gate.passed).toBe(true);
    expect(gate.state).toBe('passed');
  });

  it('returns an error at the timeout when still waiting', async () => {
    let time = 0;
    const { fetch } = makeFetch(() => listResponse([]));
    const gate = await waitForGate(
      deps(fetch, {
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
      }),
      want,
      { timeoutMs: 3000, pollMs: 1000 },
    );
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('error');
    expect(gate.reason.toLowerCase()).toContain('time');
  });
});

describe('gateIssues', () => {
  it('lists unresolved issues with files relative to the project', async () => {
    const { fetch, calls } = makeFetch(
      () =>
        new Response(
          JSON.stringify({
            issues: [
              {
                rule: 'typescript:S1234',
                severity: 'MAJOR',
                message: 'Fix this',
                component: 'acme_app:src/app.ts',
                line: 12,
              },
              {
                rule: 'typescript:S0001',
                severity: 'MINOR',
                message: 'No line',
                component: 'acme_app:src/other.ts',
              },
            ],
          }),
          { status: 200 },
        ),
    );
    const issues = await gateIssues(deps(fetch), { pullRequest: 7 });
    expect(issues).toEqual([
      { rule: 'typescript:S1234', severity: 'MAJOR', message: 'Fix this', file: 'src/app.ts', line: 12 },
      { rule: 'typescript:S0001', severity: 'MINOR', message: 'No line', file: 'src/other.ts', line: null },
    ]);
    expect(calls[0]?.url).toContain('componentKeys=acme_app');
    expect(calls[0]?.url).toContain('pullRequest=7');
    expect(calls[0]?.url).toContain('resolved=false');
  });

  it('throws a plain error after retries and hides the token', async () => {
    const { fetch } = makeFetch(() => new Response('secret-token leaked', { status: 503 }));
    const error = await gateIssues(deps(fetch), { pullRequest: 7 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain('secret-token');
  });
});
