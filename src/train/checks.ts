import type { Config, CheckConfig } from '../config.js';
import type { GitHub, WorkflowJob } from '../github/client.js';
import { readZip } from '../util/zip.js';
import { normalizeName, readReportFile } from './report-file.js';
import { WORKFLOW } from './workflow-file.js';

export interface CheckResult {
  name: string;
  state: 'passed' | 'failed' | 'unfinished';
  failures: string[] | null;
  url: string;
}

export interface CommitChecks {
  sha: string;
  finished: boolean;
  results: CheckResult[];
  runUrl: string | null;
  startedAt?: string | null;
}

export interface CheckDeps {
  github: GitHub;
  repo: string;
  config: Config;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const REPORT_MAX_BYTES = 30 * 1024 * 1024;
const UNPACKED_MAX_BYTES = 64 * 1024 * 1024;
const REPORT_MAX_FILES = 1000;
const DEFAULT_POLL_MS = 20_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickReport(files: Map<string, Uint8Array>, reportPath: string): Uint8Array | null {
  const wanted = normalizeName(reportPath);
  const entries = [...files.entries()].map(([name, data]) => [normalizeName(name), data] as const);
  const exact = entries.find(([name]) => name === wanted);
  if (exact) return exact[1];
  const suffix = entries.find(([name]) => name.endsWith(`/${wanted}`));
  if (suffix) return suffix[1];
  const baseName = wanted.slice(wanted.lastIndexOf('/') + 1);
  const byBase = entries.filter(([name]) => name.slice(name.lastIndexOf('/') + 1) === baseName);
  if (byBase.length === 1) return byBase[0]![1];
  const jsonFiles = entries.filter(([name]) => name.endsWith('.json'));
  if (jsonFiles.length === 1) return jsonFiles[0]![1];
  return null;
}

function parseReportData(bytes: Uint8Array, reportPath: string, repo: string): string[] | null {
  try {
    const files = readZip(bytes, { maxFiles: REPORT_MAX_FILES, maxBytes: UNPACKED_MAX_BYTES });
    const report = pickReport(files, reportPath);
    if (!report) return null;
    return readReportFile(report, reportPath, repo);
  } catch {
    return null;
  }
}

async function failingTests(deps: CheckDeps, check: CheckConfig, runId: number): Promise<string[] | null> {
  if (check.report === undefined) return null;
  try {
    const artifacts = await deps.github.artifacts(deps.repo, runId);
    const artifact = artifacts.find((item) => item.name === `report-${check.name}`);
    if (!artifact) return null;
    const bytes = await deps.github.downloadArtifact(deps.repo, artifact.id, REPORT_MAX_BYTES);
    return parseReportData(bytes, check.report, deps.repo);
  } catch {
    return null;
  }
}

function jobFor(jobs: WorkflowJob[], name: string): WorkflowJob | undefined {
  return jobs.find((job) => job.name === name);
}

export async function readChecks(deps: CheckDeps, sha: string): Promise<CommitChecks> {
  const runs = await deps.github.runsForCommit(deps.repo, WORKFLOW, sha);
  const run = runs[0];
  if (!run) {
    const results: CheckResult[] = deps.config.checks.map((check) => ({
      name: check.name,
      state: 'unfinished',
      failures: null,
      url: '',
    }));
    return { sha, finished: false, results, runUrl: null, startedAt: null };
  }
  const jobs = await deps.github.workflowJobs(deps.repo, run.id);
  const results: CheckResult[] = [];
  for (const check of deps.config.checks) {
    const job = jobFor(jobs, check.name);
    if (!job) {
      results.push({ name: check.name, state: 'unfinished', failures: null, url: run.url });
      continue;
    }
    if (job.status !== 'completed') {
      results.push({ name: check.name, state: 'unfinished', failures: null, url: job.url });
      continue;
    }
    if (job.conclusion === 'success') {
      results.push({ name: check.name, state: 'passed', failures: null, url: job.url });
      continue;
    }
    if (job.conclusion === 'failure') {
      const failures = await failingTests(deps, check, run.id);
      results.push({ name: check.name, state: 'failed', failures, url: job.url });
      continue;
    }
    results.push({ name: check.name, state: 'unfinished', failures: null, url: job.url });
  }
  const finished = results.every((result) => result.state !== 'unfinished');
  return { sha, finished, results, runUrl: run.url, startedAt: run.createdAt };
}

export async function waitForChecks(
  deps: CheckDeps,
  sha: string,
  options: { timeoutMs: number; pollMs?: number },
): Promise<CommitChecks> {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const deadline = now() + options.timeoutMs;
  let checks = await readChecks(deps, sha);
  while (!checks.finished && now() < deadline) {
    const wait = Math.max(0, Math.min(pollMs, deadline - now()));
    await sleep(wait);
    checks = await readChecks(deps, sha);
    if (!checks.finished && now() >= deadline) break;
  }
  return checks;
}
