import type { CheckRun, GitHub, OpenPull } from '../github/client.js';
import { readWorld, updateWorld, type Hook } from './world.js';

export function createWorldGitHub(worldFile: string, hook: Hook): GitHub {
  return {
    repoInfo: async () => ({ defaultBranch: 'main', private: false }),

    openPullRequests: async (_repo, options) => {
      const state = await readWorld(worldFile);
      const matching = state.pulls.filter((pull) => pull.baseRef === options.base);
      return { total: matching.length, pulls: matching.slice(0, options.limit) };
    },

    pullRequest: async (_repo, number) => {
      const state = await readWorld(worldFile);
      return state.pulls.find((pull) => pull.number === number) ?? null;
    },

    branchSha: async (repo, branch) => {
      const state = await readWorld(worldFile);
      return state.shas[`${repo}:${branch}`] ?? null;
    },

    findPull: async (_repo, headBranch, base) => {
      const state = await readWorld(worldFile);
      const entry = state.owned.find((owned) => owned.pull.headRef === headBranch && owned.base === base);
      return entry ? entry.pull : null;
    },

    createPull: async (repo, pull) => {
      const open = await updateWorld(worldFile, (state) => {
        const number = state.nextId;
        state.nextId += 1;
        const created: OpenPull = {
          number,
          headSha: state.shas[`${repo}:${pull.head}`] ?? '',
          headRef: pull.head,
          url: `https://github.com/${repo}/pull/${number}`,
          title: pull.title,
          body: pull.body,
        };
        state.owned.push({ pull: created, base: pull.base });
        state.pullLog.push({ branch: pull.head, base: pull.base, number });
        state.counts.pullsOpened += 1;
        return created;
      });
      await hook(`effect:pull:${pull.head}`);
      return open;
    },

    closePull: async (_repo, number) => {
      const branch = await updateWorld(worldFile, (state) => {
        const index = state.owned.findIndex((owned) => owned.pull.number === number);
        if (index < 0) return '';
        const found = state.owned.splice(index, 1)[0]!;
        return found.pull.headRef;
      });
      if (branch !== '') await hook(`effect:close:${branch}`);
    },

    updatePull: async (_repo, number, pull) => {
      const changed = await updateWorld(worldFile, (state) => {
        const entry = state.owned.find((owned) => owned.pull.number === number);
        if (entry === undefined) return { branch: '', title: false, body: false };
        let title = false;
        let body = false;
        if (pull.title !== undefined && entry.pull.title !== pull.title) {
          entry.pull.title = pull.title;
          title = true;
        }
        if (pull.body !== undefined && entry.pull.body !== pull.body) {
          entry.pull.body = pull.body;
          body = true;
        }
        return { branch: entry.pull.headRef, title, body };
      });
      if (changed.title) await hook(`effect:title:${changed.branch}`);
      if (changed.body) await hook(`effect:body:${changed.branch}`);
    },

    updatePullBody: async (_repo, number, body) => {
      const changed = await updateWorld(worldFile, (state) => {
        const entry = state.owned.find((owned) => owned.pull.number === number);
        if (entry === undefined || entry.pull.body === body) return { branch: '', body: false };
        entry.pull.body = body;
        return { branch: entry.pull.headRef, body: true };
      });
      if (changed.body) await hook(`effect:body:${changed.branch}`);
    },

    checkRuns: async (): Promise<CheckRun[]> => [],

    dispatchWorkflow: async () => {},

    workflowRuns: async (_repo, workflowFile, options = {}) => {
      const state = await readWorld(worldFile);
      const matching = state.runs.filter((entry) => entry.workflowFile === workflowFile).map((entry) => entry.run);
      return options.limit === undefined ? matching : matching.slice(0, options.limit);
    },

    runsForCommit: async (_repo, workflowFile, sha) => {
      const state = await readWorld(worldFile);
      return state.runs
        .filter((entry) => entry.workflowFile === workflowFile && entry.headSha === sha)
        .map((entry) => entry.run);
    },

    workflowJobs: async (_repo, runId) => {
      const state = await readWorld(worldFile);
      return state.runs.find((entry) => entry.run.id === runId)?.jobs ?? [];
    },

    jobLog: async () => '',

    artifacts: async () => [],

    downloadArtifact: async (_repo, artifactId) => {
      throw new Error(`artifact ${artifactId} not found`);
    },

    syncFork: async () => {},
  };
}
