import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { gateDuplications, gateIssues, readGate, waitForGate, type GateDeps } from '../src/sonar/gate.js';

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

function gateResponse(
  status: Record<string, unknown>,
  sha = 'abc123',
  analysisDate: string | null = '2026-12-22T10:44:49+0000',
): Response {
  return listResponse([{ key: '7', analysisDate, commit: { sha }, status }]);
}

const want = { pullRequest: 7, sha: 'abc123' };

describe('readGate', () => {
  it('passes only when the wanted sha has status OK', async () => {
    const { fetch, calls } = makeFetch(() => gateResponse({ qualityGateStatus: 'OK' }));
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
    const { fetch } = makeFetch(() => gateResponse({ qualityGateStatus: 'OK' }, 'oldsha'));
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('waiting');
    expect(gate.sha).toBe('oldsha');
  });

  it('fails on ERROR with the counts', async () => {
    const { fetch } = makeFetch(() =>
      gateResponse({ qualityGateStatus: 'ERROR', bugs: 2, vulnerabilities: 1, codeSmells: 5 }),
    );
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('failed');
    expect(gate.reason).toContain('2 bugs');
  });

  it('names each failed condition from the project status', async () => {
    const { fetch } = makeFetch((url) => {
      if (url.includes('project_status')) {
        return new Response(
          JSON.stringify({
            projectStatus: {
              status: 'ERROR',
              conditions: [
                {
                  metricKey: 'new_duplicated_lines_density',
                  status: 'ERROR',
                  actualValue: '49.5',
                  errorThreshold: '3',
                },
                { metricKey: 'new_coverage', status: 'OK', actualValue: '90', errorThreshold: '80' },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return gateResponse({ qualityGateStatus: 'ERROR' });
    });
    const gate = await readGate(deps(fetch), want);
    expect(gate.state).toBe('failed');
    expect(gate.failed).toEqual([{ metric: 'new_duplicated_lines_density', actual: '49.5', limit: '3' }]);
    expect(gate.reason).toBe(
      'The quality gate failed: 49.5% of the new lines are copies, the limit is 3%.',
    );
  });

  it('describes ratings, hotspots, coverage and unknown metrics', async () => {
    const { fetch } = makeFetch((url) => {
      if (!url.includes('project_status')) return gateResponse({ qualityGateStatus: 'ERROR' });
      return new Response(
        JSON.stringify({
          projectStatus: {
            status: 'ERROR',
            conditions: [
              { metricKey: 'reliability_rating', status: 'ERROR', actualValue: '4.0', errorThreshold: '1.0' },
              { metricKey: 'security_rating', status: 'ERROR', actualValue: '3.0', errorThreshold: '1.0' },
              { metricKey: 'sqale_rating', status: 'ERROR', actualValue: '5.0', errorThreshold: '1.0' },
              { metricKey: 'security_hotspots_reviewed', status: 'ERROR', actualValue: '50', errorThreshold: '100' },
              { metricKey: 'new_coverage', status: 'ERROR', actualValue: '40', errorThreshold: '80' },
              { metricKey: 'custom_metric', status: 'ERROR', actualValue: '7', errorThreshold: '1' },
            ],
          },
        }),
        { status: 200 },
      );
    });
    const gate = await readGate(deps(fetch), want);
    expect(gate.reason).toContain('the reliability rating is D, the limit is A');
    expect(gate.reason).toContain('the security rating is C, the limit is A');
    expect(gate.reason).toContain('the maintainability rating is E, the limit is A');
    expect(gate.reason).toContain('50% of the security hotspots are reviewed, the limit is 100%');
    expect(gate.reason).toContain('the coverage of the new lines is 40%, the limit is 80%');
    expect(gate.reason).toContain('custom_metric is 7, the limit is 1');
    expect(gate.failed).toHaveLength(6);
  });

  it('is waiting on NONE', async () => {
    const { fetch } = makeFetch(() => gateResponse({ qualityGateStatus: 'NONE' }, 'abc123', null));
    const gate = await readGate(deps(fetch), want);
    expect(gate.passed).toBe(false);
    expect(gate.state).toBe('waiting');
  });

  it('is an error on an unknown status', async () => {
    const { fetch } = makeFetch(() =>
      gateResponse({ qualityGateStatus: 'SOMETHING_NEW' }, 'abc123', null),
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
      return gateResponse({ qualityGateStatus: 'OK' });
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

describe('gateDuplications', () => {
  it('reads new-code measures from periods and asks for the copies first', async () => {
    const fixture = await readFile(new URL('./fixtures/sonar-component-tree.json', import.meta.url), 'utf8');
    const { fetch, calls } = makeFetch(() => new Response(fixture, { status: 200 }));
    const issues = await gateDuplications(deps(fetch), { pullRequest: 10 });

    expect(issues).toHaveLength(12);
    expect(issues[0]).toMatchObject({
      file: 'library/src/actions/rfcDateTime/rfcDateTime.test.ts',
      severity: 'DUPLICATION',
      duplicatedLines: 221,
      newLines: 279,
    });
    expect(issues[0]?.message).toContain('221');
    expect(issues.some((issue) => issue.duplicatedLines === 0)).toBe(false);
    const url = calls[0]?.url ?? '';
    expect(url).toContain('metricKeys=new_duplicated_lines,new_lines');
    expect(url).toContain('qualifiers=FIL');
    expect(url).toContain('ps=500');
    expect(url).toContain('s=metricPeriod');
    expect(url).toContain('metricSort=new_duplicated_lines');
    expect(url).toContain('metricPeriodSort=1');
    expect(url).toContain('asc=false');
  });

  it('also reads the period value shape', async () => {
    const { fetch } = makeFetch(() =>
      new Response(
        JSON.stringify({
          components: [
            {
              key: 'acme_app:src/a.ts',
              path: 'src/a.ts',
              measures: [
                { metric: 'new_duplicated_lines', period: { index: 1, value: '4' } },
                { metric: 'new_lines', period: { index: 1, value: '10' } },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const issues = await gateDuplications(deps(fetch), { pullRequest: 7 });
    expect(issues).toEqual([
      expect.objectContaining({ file: 'src/a.ts', duplicatedLines: 4, newLines: 10 }),
    ]);
  });
});
