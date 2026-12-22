import type { Repo } from '../git/repo.js';
import { openRepo } from '../git/repo.js';
import { WORKFLOW } from '../train/workflow-file.js';
import type { WorkflowJob, WorkflowRun } from '../github/client.js';
import { updateWorld, type Hook } from './world.js';

export function drillEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'First Train Drill',
    GIT_AUTHOR_EMAIL: 'first-train-drill@example.test',
    GIT_COMMITTER_NAME: 'First Train Drill',
    GIT_COMMITTER_EMAIL: 'first-train-drill@example.test',
    ...extra,
  };
}

export function withDrillEnv(repo: Repo): Repo {
  return {
    dir: repo.dir,
    git: (args, options) =>
      repo.git(args, { ...options, env: { ...drillEnv(), ...(options?.env ?? {}) } }),
  };
}

export function openDrillRepo(dir: string): Repo {
  return withDrillEnv(openRepo(dir));
}

function parsePushSpec(spec: string): { sha: string; branch: string } {
  const clean = spec.startsWith('+') ? spec.slice(1) : spec;
  const colon = clean.indexOf(':');
  const sha = colon === -1 ? clean : clean.slice(0, colon);
  const ref = colon === -1 ? '' : clean.slice(colon + 1);
  const prefix = 'refs/heads/';
  return { sha, branch: ref.startsWith(prefix) ? ref.slice(prefix.length) : ref };
}

function registerPush(
  state: import('./world.js').WorldState,
  repoName: string,
  branch: string,
  sha: string,
  checkNames: readonly string[],
): void {
  state.pushLog.push({ branch, sha });
  state.counts.pushes += 1;
  if (branch === 'main') state.counts.merges += 1;
  state.shas[`${repoName}:${branch}`] = sha;

  const runId = state.nextId;
  state.nextId += 1;
  const jobs: WorkflowJob[] = checkNames.map((name) => {
    const id = state.nextId;
    state.nextId += 1;
    return {
      id,
      name,
      status: 'completed',
      conclusion: 'success',
      url: `https://github.com/${repoName}/actions/runs/${runId}/jobs/${id}`,
    };
  });
  const run: WorkflowRun = {
    id: runId,
    title: 'First Train checks',
    headSha: sha,
    status: 'completed',
    conclusion: 'success',
    url: `https://github.com/${repoName}/actions/runs/${runId}`,
    createdAt: new Date().toISOString(),
  };
  state.runs.unshift({ workflowFile: WORKFLOW, headSha: sha, run, jobs });
}

export function createWorldRepo(
  mirror: Repo,
  originPath: string,
  worldFile: string,
  repoName: string,
  checkNames: readonly string[],
  hook: Hook,
): Repo {
  const base = withDrillEnv(mirror);
  return {
    dir: mirror.dir,
    async git(args, options) {
      if (args[0] !== 'push') return base.git(args, options);
      const rewritten = [...args];
      if (rewritten.length > 1) rewritten[1] = originPath;
      const result = await base.git(rewritten, options);
      const spec = args.length > 2 ? args[2]! : '';
      const { sha, branch } = parsePushSpec(spec);
      if (sha !== '' && branch !== '') {
        await updateWorld(worldFile, (state) => registerPush(state, repoName, branch, sha, checkNames));
        await hook(`effect:push:${branch}`);
      }
      return result;
    },
  };
}
