import { trimTrailingSlashes } from '../util/text.js';

export interface Gate {
  state: 'passed' | 'failed' | 'waiting' | 'error';
  passed: boolean;
  reason: string;
  sha: string;
  analysedAt: string | null;
  url: string;
}

export interface GateDeps {
  fetch?: typeof fetch;
  token?: string;
  host: string;
  projectKey: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface GateIssue {
  rule: string;
  severity: string;
  message: string;
  file: string;
  line: number | null;
}

const MAX_RETRIES = 3;
const DEFAULT_POLL_MS = 20_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanHost(host: string): string {
  return trimTrailingSlashes(host);
}

type FetchOutcome = { ok: true; data: unknown } | { ok: false; message: string };

function scrub(text: string, token: string | undefined): string {
  if (!token) return text;
  return text.split(token).join('');
}

async function getJson(deps: GateDeps, url: string): Promise<FetchOutcome> {
  const fetchFn = deps.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const sleep = deps.sleep ?? defaultSleep;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (deps.token) headers['Authorization'] = `Bearer ${deps.token}`;
  let lastMessage = 'Sonar did not answer.';
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const response = await fetchFn(url, { headers });
      if (response.ok) {
        try {
          return { ok: true, data: await response.json() };
        } catch {
          return { ok: false, message: 'Sonar answered with something that is not JSON' };
        }
      }
      lastMessage = `Sonar answered ${response.status}`;
    } catch (error) {
      const detail = error instanceof Error && error.message ? error.message : 'the request failed';
      lastMessage = scrub(`could not reach Sonar: ${detail}`, deps.token);
    }
    if (attempt < MAX_RETRIES) {
      await sleep(1000 * (attempt + 1));
    }
  }
  return { ok: false, message: scrub(lastMessage, deps.token) };
}

function dashboardUrl(deps: GateDeps, pullRequest: number): string {
  return `${cleanHost(deps.host)}/dashboard?id=${encodeURIComponent(deps.projectKey)}&pullRequest=${pullRequest}`;
}

function errorGate(deps: GateDeps, pullRequest: number, reason: string, sha = ''): Gate {
  return {
    state: 'error',
    passed: false,
    reason,
    sha,
    analysedAt: null,
    url: dashboardUrl(deps, pullRequest),
  };
}

function numberField(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export async function readGate(deps: GateDeps, want: { pullRequest: number; sha: string }): Promise<Gate> {
  const host = cleanHost(deps.host);
  const url = `${host}/api/project_pull_requests/list?project=${encodeURIComponent(deps.projectKey)}`;
  const outcome = await getJson(deps, url);
  if (!outcome.ok) {
    return errorGate(deps, want.pullRequest, `${outcome.message}. Check Sonar and try again.`);
  }
  if (!isObject(outcome.data) || !Array.isArray(outcome.data.pullRequests)) {
    return errorGate(deps, want.pullRequest, 'Sonar answered with an unexpected response. Check the Sonar project key and host.');
  }
  const entry = outcome.data.pullRequests.find(
    (item) => isObject(item) && String(item.key) === String(want.pullRequest),
  );
  if (!isObject(entry)) {
    return {
      state: 'waiting',
      passed: false,
      reason: `Sonar has no analysis for pull request ${want.pullRequest} yet.`,
      sha: '',
      analysedAt: null,
      url: dashboardUrl(deps, want.pullRequest),
    };
  }
  const commit = isObject(entry.commit) ? entry.commit : {};
  const sha = typeof commit.sha === 'string' ? commit.sha : '';
  const analysedAt = typeof entry.analysisDate === 'string' ? entry.analysisDate : null;
  const base = { sha, analysedAt, url: dashboardUrl(deps, want.pullRequest) };
  if (sha !== want.sha) {
    return {
      ...base,
      state: 'waiting',
      passed: false,
      reason: 'Sonar has not analysed this commit yet.',
    };
  }
  const status = isObject(entry.status) ? entry.status : {};
  const gateStatus = status.qualityGateStatus;
  if (gateStatus === 'OK') {
    return { ...base, state: 'passed', passed: true, reason: 'The quality gate passed.' };
  }
  if (gateStatus === 'ERROR') {
    const bugs = numberField(status.bugs);
    const vulnerabilities = numberField(status.vulnerabilities);
    const codeSmells = numberField(status.codeSmells);
    return {
      ...base,
      state: 'failed',
      passed: false,
      reason: `The quality gate failed: ${bugs} bugs, ${vulnerabilities} vulnerabilities, ${codeSmells} code smells.`,
    };
  }
  if (gateStatus === 'NONE') {
    return {
      ...base,
      state: 'waiting',
      passed: false,
      reason: 'Sonar has no quality gate result for this analysis yet.',
    };
  }
  return {
    ...base,
    state: 'error',
    passed: false,
    reason: 'Sonar gave an unknown quality gate status.',
  };
}

export async function waitForGate(
  deps: GateDeps,
  want: { pullRequest: number; sha: string },
  options: { timeoutMs: number; pollMs?: number },
): Promise<Gate> {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const deadline = now() + options.timeoutMs;
  let gate = await readGate(deps, want);
  while (gate.state === 'waiting' && now() < deadline) {
    const wait = Math.max(0, Math.min(pollMs, deadline - now()));
    await sleep(wait);
    gate = await readGate(deps, want);
    if (gate.state === 'waiting' && now() >= deadline) break;
  }
  if (gate.state === 'waiting') {
    return {
      ...gate,
      state: 'error',
      passed: false,
      reason: 'Sonar did not answer before the timeout. Check the Sonar dashboard and try again.',
    };
  }
  return gate;
}

export async function gateIssues(deps: GateDeps, want: { pullRequest: number }): Promise<GateIssue[]> {
  const host = cleanHost(deps.host);
  const url =
    `${host}/api/issues/search?componentKeys=${encodeURIComponent(deps.projectKey)}` +
    `&pullRequest=${want.pullRequest}&resolved=false&ps=100`;
  const outcome = await getJson(deps, url);
  if (!outcome.ok) {
    throw new Error(`${outcome.message}. Check Sonar and try again.`);
  }
  if (!isObject(outcome.data) || !Array.isArray(outcome.data.issues)) {
    throw new Error('Sonar answered with an unexpected issue list. Check the Sonar project key and host.');
  }
  const prefix = `${deps.projectKey}:`;
  return outcome.data.issues.filter(isObject).map((issue) => {
    const component = typeof issue.component === 'string' ? issue.component : '';
    const file = component.startsWith(prefix) ? component.slice(prefix.length) : component;
    return {
      rule: typeof issue.rule === 'string' ? issue.rule : '',
      severity: typeof issue.severity === 'string' ? issue.severity : '',
      message: typeof issue.message === 'string' ? issue.message : '',
      file,
      line: typeof issue.line === 'number' && Number.isFinite(issue.line) ? issue.line : null,
    };
  });
}
