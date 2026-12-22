import { trimTrailingSlashes } from '../util/text.js';

export interface GateFailure {
  metric: string;
  actual: string;
  limit: string;
}

export interface Gate {
  state: 'passed' | 'failed' | 'waiting' | 'error';
  passed: boolean;
  reason: string;
  failed: GateFailure[];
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
  duplicatedLines?: number;
  newLines?: number;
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

async function getJson(deps: GateDeps, url: string, retries = MAX_RETRIES): Promise<FetchOutcome> {
  const fetchFn = deps.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const sleep = deps.sleep ?? defaultSleep;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (deps.token) headers['Authorization'] = `Bearer ${deps.token}`;
  let lastMessage = 'Sonar did not answer.';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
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
    if (attempt < retries) {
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
    failed: [],
    sha,
    analysedAt: null,
    url: dashboardUrl(deps, pullRequest),
  };
}

function numberField(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function textField(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

const RATING_LETTERS = ['A', 'B', 'C', 'D', 'E'];

function ratingLetter(value: string): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  const index = Math.round(number) - 1;
  return index >= 0 && index < RATING_LETTERS.length ? RATING_LETTERS[index]! : value;
}

function percent(value: string): string {
  return value.endsWith('%') ? value : `${value}%`;
}

function ratingWords(metric: string, actual: string, limit: string): string | null {
  const names: [string, string][] = [
    ['reliability', 'reliability'],
    ['security_rating', 'security'],
    ['sqale_rating', 'maintainability'],
  ];
  const found = names.find(([needle]) => metric.includes(needle));
  if (found === undefined) return null;
  return `the ${found[1]} rating is ${ratingLetter(actual)}, the limit is ${ratingLetter(limit)}`;
}

function countWords(metric: string, actual: string, limit: string): string | null {
  const names: [string, string][] = [
    ['vulnerab', 'vulnerabilities'],
    ['code_smell', 'code smells'],
    ['bug', 'bugs'],
  ];
  const found = names.find(([needle]) => metric.includes(needle));
  if (found === undefined) return null;
  const noun = found[1];
  const prefix = metric.startsWith('new_') ? 'new ' : '';
  return `${actual} ${prefix}${noun}, the limit is ${limit}`;
}

function coverageWords(metric: string, actual: string, limit: string): string {
  const where = metric.startsWith('new_') ? 'the new lines' : 'the code';
  return `the coverage of ${where} is ${percent(actual)}, the limit is ${percent(limit)}`;
}

export function describeFailure(failure: GateFailure): string {
  const { metric, actual, limit } = failure;
  if (metric.includes('duplicated_lines_density')) {
    const scope = metric.startsWith('new_') ? 'the new lines' : 'the lines';
    return `${percent(actual)} of ${scope} are copies, the limit is ${percent(limit)}`;
  }
  const rating = ratingWords(metric, actual, limit);
  if (rating !== null) return rating;
  if (metric.includes('hotspots_reviewed')) {
    return `${percent(actual)} of the security hotspots are reviewed, the limit is ${percent(limit)}`;
  }
  if (metric.includes('coverage')) return coverageWords(metric, actual, limit);
  const count = countWords(metric, actual, limit);
  if (count !== null) return count;
  return `${metric} is ${actual}, the limit is ${limit}`;
}

export function failureDetail(failures: readonly GateFailure[]): string {
  return failures.map(describeFailure).join('; ');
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
      failed: [],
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
      failed: [],
    };
  }
  const status = isObject(entry.status) ? entry.status : {};
  const gateStatus = status.qualityGateStatus;
  if (gateStatus === 'OK') {
    return { ...base, state: 'passed', passed: true, reason: 'The quality gate passed.', failed: [] };
  }
  if (gateStatus === 'ERROR') {
    return failedGate(deps, want.pullRequest, base, status);
  }
  if (gateStatus === 'NONE') {
    return {
      ...base,
      state: 'waiting',
      passed: false,
      reason: 'Sonar has no quality gate result for this analysis yet.',
      failed: [],
    };
  }
  return {
    ...base,
    state: 'error',
    passed: false,
    reason: 'Sonar gave an unknown quality gate status.',
    failed: [],
  };
}

async function failedGate(
  deps: GateDeps,
  pullRequest: number,
  base: { sha: string; analysedAt: string | null; url: string },
  status: Record<string, unknown>,
): Promise<Gate> {
  const conditions = await gateConditions(deps, { pullRequest }).catch(() => [] as GateCondition[]);
  const failed: GateFailure[] = conditions
    .filter((condition) => condition.status !== 'OK' && condition.status !== '')
    .map((condition) => ({ metric: condition.metricKey, actual: condition.actual, limit: condition.limit }));
  if (failed.length > 0) {
    return {
      ...base,
      state: 'failed',
      passed: false,
      reason: `The quality gate failed: ${failureDetail(failed)}.`,
      failed,
    };
  }
  const bugs = numberField(status.bugs);
  const vulnerabilities = numberField(status.vulnerabilities);
  const codeSmells = numberField(status.codeSmells);
  return {
    ...base,
    state: 'failed',
    passed: false,
    failed: [],
    reason: `The quality gate failed: ${bugs} bugs, ${vulnerabilities} vulnerabilities, ${codeSmells} code smells.`,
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

function projectFile(projectKey: string, component: string): string {
  const prefix = `${projectKey}:`;
  return component.startsWith(prefix) ? component.slice(prefix.length) : component;
}

function issueFrom(projectKey: string, issue: Record<string, unknown>, ruleKey: string): GateIssue {
  const component = typeof issue.component === 'string' ? issue.component : '';
  return {
    rule: typeof issue.rule === 'string' ? issue.rule : ruleKey,
    severity: typeof issue.severity === 'string' ? issue.severity : '',
    message: typeof issue.message === 'string' ? issue.message : '',
    file: projectFile(projectKey, component),
    line: typeof issue.line === 'number' && Number.isFinite(issue.line) ? issue.line : null,
  };
}

async function fetchIssues(
  deps: GateDeps,
  pullRequest: number,
  types: string,
  retries = MAX_RETRIES,
): Promise<GateIssue[]> {
  const host = cleanHost(deps.host);
  const url =
    `${host}/api/issues/search?componentKeys=${encodeURIComponent(deps.projectKey)}` +
    `&pullRequest=${pullRequest}&resolved=false&types=${encodeURIComponent(types)}&ps=100`;
  const outcome = await getJson(deps, url, retries);
  if (!outcome.ok) {
    throw new Error(`${outcome.message}. Check Sonar and try again.`);
  }
  if (!isObject(outcome.data) || !Array.isArray(outcome.data.issues)) {
    throw new Error('Sonar answered with an unexpected issue list. Check the Sonar project key and host.');
  }
  return outcome.data.issues.filter(isObject).map((issue) => issueFrom(deps.projectKey, issue, ''));
}

export async function gateIssues(deps: GateDeps, want: { pullRequest: number }): Promise<GateIssue[]> {
  return fetchIssues(deps, want.pullRequest, 'BUG,VULNERABILITY');
}

export interface GateCondition {
  metricKey: string;
  status: string;
  actual: string;
  limit: string;
}

export async function gateConditions(deps: GateDeps, want: { pullRequest: number }): Promise<GateCondition[]> {
  const host = cleanHost(deps.host);
  const url =
    `${host}/api/qualitygates/project_status?projectKey=${encodeURIComponent(deps.projectKey)}` +
    `&pullRequest=${want.pullRequest}`;
  const outcome = await getJson(deps, url, 0);
  if (!outcome.ok || !isObject(outcome.data) || !isObject(outcome.data.projectStatus)) return [];
  const conditions = outcome.data.projectStatus.conditions;
  if (!Array.isArray(conditions)) return [];
  const out: GateCondition[] = [];
  for (const item of conditions) {
    if (!isObject(item)) continue;
    out.push({
      metricKey: typeof item.metricKey === 'string' ? item.metricKey : '',
      status: typeof item.status === 'string' ? item.status : '',
      actual: textField(item.actualValue),
      limit: textField(item.errorThreshold),
    });
  }
  return out;
}

export async function gateHotspots(deps: GateDeps, want: { pullRequest: number }): Promise<GateIssue[]> {
  const host = cleanHost(deps.host);
  const url =
    `${host}/api/hotspots/search?projectKey=${encodeURIComponent(deps.projectKey)}` +
    `&pullRequest=${want.pullRequest}&status=TO_REVIEW&ps=100`;
  const outcome = await getJson(deps, url, 0);
  if (!outcome.ok || !isObject(outcome.data) || !Array.isArray(outcome.data.hotspots)) return [];
  const out: GateIssue[] = [];
  for (const item of outcome.data.hotspots) {
    if (!isObject(item)) continue;
    if (typeof item.status === 'string' && item.status !== 'TO_REVIEW') continue;
    const issue = issueFrom(deps.projectKey, item, 'hotspot');
    if (issue.severity === '') {
      issue.severity = typeof item.vulnerabilityProbability === 'string' ? item.vulnerabilityProbability : 'HOTSPOT';
    }
    out.push(issue);
  }
  return out;
}

function measureValue(measure: Record<string, unknown>): number {
  let raw: unknown;
  if (isObject(measure.period)) raw = measure.period.value;
  if (raw === undefined && Array.isArray(measure.periods) && isObject(measure.periods[0])) {
    raw = measure.periods[0].value;
  }
  const value = Number(textField(raw));
  return Number.isFinite(value) ? value : 0;
}

function componentMeasures(component: Record<string, unknown>): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(component.measures)) return out;
  for (const item of component.measures) {
    if (!isObject(item) || typeof item.metric !== 'string') continue;
    out.set(item.metric, measureValue(item));
  }
  return out;
}

async function duplicationFiles(deps: GateDeps, want: { pullRequest: number }): Promise<GateIssue[]> {
  const host = cleanHost(deps.host);
  const url =
    `${host}/api/measures/component_tree?component=${encodeURIComponent(deps.projectKey)}` +
    `&pullRequest=${want.pullRequest}` +
    '&metricKeys=new_duplicated_lines,new_lines&qualifiers=FIL&ps=500' +
    '&s=metricPeriod&metricSort=new_duplicated_lines&metricPeriodSort=1&asc=false';
  const outcome = await getJson(deps, url, 0);
  if (!outcome.ok || !isObject(outcome.data) || !Array.isArray(outcome.data.components)) return [];
  const out: GateIssue[] = [];
  for (const component of outcome.data.components) {
    if (!isObject(component)) continue;
    const measures = componentMeasures(component);
    const duplicated = measures.get('new_duplicated_lines') ?? 0;
    const newLines = measures.get('new_lines') ?? 0;
    if (duplicated <= 0 && newLines <= 0) continue;
    const key = typeof component.key === 'string' ? component.key : '';
    const file = typeof component.path === 'string' && component.path !== '' ? component.path : projectFile(deps.projectKey, key);
    out.push({
      rule: 'duplication',
      severity: 'DUPLICATION',
      message: `${duplicated} new duplicated lines`,
      file,
      line: null,
      duplicatedLines: duplicated,
      newLines,
    });
  }
  return out;
}

export async function gateDuplications(deps: GateDeps, want: { pullRequest: number }): Promise<GateIssue[]> {
  const files = await duplicationFiles(deps, want);
  return files.filter((issue) => (issue.duplicatedLines ?? 0) > 0);
}

export function duplicationLimit(failures: readonly GateFailure[]): number | null {
  const failed = failures.find((failure) => failure.metric.includes('duplicated_lines_density'));
  if (failed === undefined) return null;
  const limit = Number(failed.limit);
  return Number.isFinite(limit) ? limit : null;
}

function conditionWants(conditions: readonly GateCondition[], needle: string): boolean {
  const failed = conditions.filter((condition) => condition.status !== 'OK' && condition.status !== '');
  if (failed.length === 0) return true;
  return failed.some((condition) => condition.metricKey.toLowerCase().includes(needle));
}

function wantsBugs(conditions: readonly GateCondition[]): boolean {
  const failed = conditions.filter((condition) => condition.status !== 'OK' && condition.status !== '');
  if (failed.length === 0) return true;
  return failed.some((condition) => condition.metricKey.toLowerCase().includes('bug'));
}

export async function gateBlameIssues(deps: GateDeps, want: { pullRequest: number }): Promise<GateIssue[]> {
  const conditions = await gateConditions(deps, want).catch(() => [] as GateCondition[]);
  const issues: GateIssue[] = [];
  const bugs = wantsBugs(conditions);
  const vulnerabilities = conditionWants(conditions, 'vulnerab');
  if (bugs || vulnerabilities) {
    const types: string[] = [];
    if (bugs) types.push('BUG');
    if (vulnerabilities) types.push('VULNERABILITY');
    const found = await fetchIssues(deps, want.pullRequest, types.join(','), 1).catch(() => [] as GateIssue[]);
    issues.push(...found);
  }
  if (conditionWants(conditions, 'hotspot') || conditionWants(conditions, 'security')) {
    issues.push(...(await gateHotspots(deps, want).catch(() => [] as GateIssue[])));
  }
  if (conditionWants(conditions, 'duplicat')) {
    issues.push(...(await duplicationFiles(deps, want).catch(() => [] as GateIssue[])));
  }
  return issues;
}
