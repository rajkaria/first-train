import type { CheckRun, GitHub, OpenPull, WorkflowJob, WorkflowRun } from './client.js';
import type { PullRequest } from '../types.js';
import { isReadMethod, writeRefusal } from './guard.js';

export interface FakeCall {
  method: string;
  args: unknown[];
}

interface FakeRun {
  run: WorkflowRun;
  workflowFile: string;
  headSha: string;
  ref: string;
  inputs: Record<string, string>;
}

export interface AddRunOptions {
  workflowFile?: string;
  ref?: string;
  title?: string;
  status?: string;
  conclusion?: string | null;
  createdAt?: string;
}

export interface FakeState {
  writable: string[];
  repos: Record<string, { defaultBranch: string; private: boolean }>;
  shas: Record<string, string | null>;
  pulls: PullRequest[];
  owned: { pull: OpenPull; base: string }[];
  checkRuns: Record<string, CheckRun[]>;
  runs: FakeRun[];
  runJobs: Record<number, WorkflowJob[]>;
  runArtifacts: Record<number, { id: number; name: string; data: Uint8Array }[]>;
  jobLogs: Record<number, string>;
  setCheckRuns(sha: string, runs: CheckRun[]): void;
  addRun(sha: string, options?: AddRunOptions): WorkflowRun;
  finishRun(
    id: number,
    result: { conclusion: string | null; jobs?: WorkflowJob[]; artifacts?: { name: string; data: Uint8Array }[] },
  ): void;
}

export interface FakeGitHub {
  github: GitHub;
  state: FakeState;
  calls: FakeCall[];
  failNext(method: string, error: Error, when: 'before' | 'after'): void;
}

export interface FakeGitHubOptions {
  seed?: number;
  writable?: readonly string[];
}

export function createFakeGitHub(
  seedOrOptions?: number | FakeGitHubOptions,
  writableArg?: readonly string[],
): FakeGitHub {
  const options: FakeGitHubOptions =
    typeof seedOrOptions === 'number'
      ? { seed: seedOrOptions, ...(writableArg === undefined ? {} : { writable: writableArg }) }
      : { ...(seedOrOptions ?? {}), ...(writableArg === undefined ? {} : { writable: writableArg }) };
  let nextId = options.seed ?? 1;
  const id = (): number => {
    const value = nextId;
    nextId += 1;
    return value;
  };

  const state: FakeState = {
    writable: [...(options.writable ?? [])],
    repos: {},
    shas: {},
    pulls: [],
    owned: [],
    checkRuns: {},
    runs: [],
    runJobs: {},
    runArtifacts: {},
    jobLogs: {},

    setCheckRuns(sha: string, runs: CheckRun[]) {
      state.checkRuns[sha] = runs;
    },

    addRun(sha: string, options: AddRunOptions = {}) {
      const run: WorkflowRun = {
        id: id(),
        title: options.title ?? '',
        headSha: sha,
        status: options.status ?? 'queued',
        conclusion: options.conclusion ?? null,
        url: `https://github.com/fake/actions/runs/${nextId - 1}`,
        createdAt: options.createdAt ?? new Date().toISOString(),
      };
      state.runs.unshift({
        run,
        workflowFile: options.workflowFile ?? 'first-train-checks.yml',
        headSha: sha,
        ref: options.ref ?? 'main',
        inputs: {},
      });
      return run;
    },

    finishRun(runId: number, result: { conclusion: string | null; jobs?: WorkflowJob[]; artifacts?: { name: string; data: Uint8Array }[] }) {
      const entry = state.runs.find((r) => r.run.id === runId);
      if (entry) {
        entry.run.status = 'completed';
        entry.run.conclusion = result.conclusion;
      }
      if (result.jobs) state.runJobs[runId] = result.jobs;
      if (result.artifacts) {
        state.runArtifacts[runId] = result.artifacts.map((artifact) => ({
          id: id(),
          name: artifact.name,
          data: artifact.data,
        }));
      }
    },
  };

  const calls: FakeCall[] = [];
  const failures: Record<string, { error: Error; when: 'before' | 'after' }[]> = {};

  function failNext(method: string, error: Error, when: 'before' | 'after'): void {
    const list = failures[method] ?? [];
    list.push({ error, when });
    failures[method] = list;
  }

  function takeFailure(method: string, when: 'before' | 'after'): Error | null {
    const list = failures[method];
    if (!list) return null;
    const index = list.findIndex((failure) => failure.when === when);
    if (index < 0) return null;
    const failure = list.splice(index, 1)[0];
    return failure ? failure.error : null;
  }

  function wrap<T extends unknown[], R>(method: string, fn: (...args: T) => Promise<R>): (...args: T) => Promise<R> {
    return async (...args: T) => {
      if (!isReadMethod(method)) {
        const repo = typeof args[0] === 'string' ? args[0] : '';
        const allowed = state.writable.some((item) => item.toLowerCase() === repo.toLowerCase());
        if (!allowed) {
          throw new Error(writeRefusal(state.writable.length === 0 ? '(none)' : state.writable.join(', '), repo));
        }
      }
      calls.push({ method, args });
      const before = takeFailure(method, 'before');
      if (before) throw before;
      const result = await fn(...args);
      const after = takeFailure(method, 'after');
      if (after) throw after;
      return result;
    };
  }

  const github: GitHub = {
    repoInfo: wrap('repoInfo', async (repo: string) => state.repos[repo] ?? { defaultBranch: 'main', private: false }),

    openPullRequests: wrap('openPullRequests', async (_repo: string, options: { base: string; limit: number }) => {
      const matching = state.pulls.filter((pull) => pull.baseRef === options.base);
      return { total: matching.length, pulls: matching.slice(0, options.limit) };
    }),

    pullRequest: wrap('pullRequest', async (_repo: string, number: number) =>
      state.pulls.find((pull) => pull.number === number) ?? null,
    ),

    branchSha: wrap('branchSha', async (repo: string, branch: string) => state.shas[`${repo}:${branch}`] ?? null),

    findPull: wrap('findPull', async (_repo: string, headBranch: string, base: string) => {
      const entry = state.owned.find((owned) => owned.pull.headRef === headBranch && owned.base === base);
      return entry ? entry.pull : null;
    }),

    createPull: wrap('createPull', async (repo: string, pull: { head: string; base: string; title: string; body: string }) => {
      const open: OpenPull = {
        number: id(),
        headSha: state.shas[`${repo}:${pull.head}`] ?? '',
        headRef: pull.head,
        url: `https://github.com/${repo}/pull/${nextId - 1}`,
        title: pull.title,
        body: pull.body,
      };
      state.owned.push({ pull: open, base: pull.base });
      return open;
    }),

    closePull: wrap('closePull', async (_repo: string, number: number) => {
      const index = state.owned.findIndex((owned) => owned.pull.number === number);
      if (index >= 0) state.owned.splice(index, 1);
    }),

    updatePull: wrap('updatePull', async (_repo: string, number: number, pull: { title?: string; body?: string }) => {
      const entry = state.owned.find((owned) => owned.pull.number === number);
      if (entry) {
        if (pull.title !== undefined) entry.pull.title = pull.title;
        if (pull.body !== undefined) entry.pull.body = pull.body;
      }
    }),

    updatePullBody: wrap('updatePullBody', async (_repo: string, number: number, body: string) => {
      const entry = state.owned.find((owned) => owned.pull.number === number);
      if (entry) entry.pull.body = body;
    }),

    checkRuns: wrap('checkRuns', async (_repo: string, sha: string) => state.checkRuns[sha] ?? []),

    dispatchWorkflow: wrap('dispatchWorkflow', async (repo: string, workflowFile: string, ref: string, inputs: Record<string, string>) => {
      const headSha = state.shas[`${repo}:${ref}`] ?? '';
      const run: WorkflowRun = {
        id: id(),
        title: inputs.title ?? workflowFile,
        headSha,
        status: 'queued',
        conclusion: null,
        url: `https://github.com/${repo}/actions/runs/${nextId - 1}`,
        createdAt: new Date().toISOString(),
      };
      state.runs.unshift({ run, workflowFile, headSha, ref, inputs });
    }),

    workflowRuns: wrap('workflowRuns', async (_repo: string, workflowFile: string, options: { limit?: number } = {}) => {
      const matching = state.runs.filter((entry) => entry.workflowFile === workflowFile);
      const runs = matching.map((entry) => entry.run);
      return options.limit === undefined ? runs : runs.slice(0, options.limit);
    }),

    runsForCommit: wrap('runsForCommit', async (_repo: string, workflowFile: string, sha: string) =>
      state.runs.filter((entry) => entry.workflowFile === workflowFile && entry.headSha === sha).map((entry) => entry.run),
    ),

    workflowJobs: wrap('workflowJobs', async (_repo: string, runId: number) => state.runJobs[runId] ?? []),

    jobLog: wrap('jobLog', async (_repo: string, jobId: number) => state.jobLogs[jobId] ?? ''),

    artifacts: wrap('artifacts', async (_repo: string, runId: number) =>
      (state.runArtifacts[runId] ?? []).map((artifact) => ({ id: artifact.id, name: artifact.name, bytes: artifact.data.byteLength })),
    ),

    downloadArtifact: wrap('downloadArtifact', async (_repo: string, artifactId: number, maxBytes: number) => {
      for (const list of Object.values(state.runArtifacts)) {
        const artifact = list.find((item) => item.id === artifactId);
        if (artifact) {
          if (artifact.data.byteLength > maxBytes) {
            throw new Error(`artifact is larger than ${maxBytes} bytes`);
          }
          return artifact.data;
        }
      }
      throw new Error(`artifact ${artifactId} not found`);
    }),

    syncFork: wrap('syncFork', async (_repo: string, _branch: string) => {}),
  };

  return { github, state, calls, failNext };
}
