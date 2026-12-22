import { GitHubError } from './client.js';
import type { GitHub, WorkflowRun } from './client.js';
import type { PullRequest } from '../types.js';
import { createTransport, type CreateGitHubOptions } from './http-transport.js';
import {
  OPEN_PULLS_QUERY,
  PULL_BY_NUMBER_QUERY,
  mapCheckRun,
  mapOpenPull,
  mapPull,
  mapWorkflowJob,
  mapWorkflowRun,
  resolveUnknown,
} from './http-mapping.js';

export type { CreateGitHubOptions } from './http-transport.js';

export function createGitHub(options: CreateGitHubOptions): GitHub {
  const transport = createTransport(options);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const { apiUrl, assertRepo, splitRepo, request, getJson, ensureOk, allPaged, nextPageUrl } = transport;

  return {
    async repoInfo(repo: string) {
      assertRepo(repo);
      const data = (await getJson(`${apiUrl}/repos/${repo}`)) as Record<string, any>;
      return { defaultBranch: data.default_branch ?? '', private: data.private === true };
    },

    async openPullRequests(repo: string, options: { base: string; limit: number }) {
      assertRepo(repo);
      const [owner, name] = splitRepo(repo);
      const pulls: PullRequest[] = [];
      let total = 0;
      let after: string | null = null;
      let hasNext = true;
      while (pulls.length < options.limit && hasNext) {
        const first = Math.min(50, options.limit - pulls.length);
        const data = await transport.graphql(OPEN_PULLS_QUERY, { owner, name, base: options.base, first, after });
        const connection = data.repository?.pullRequests as Record<string, any> | undefined;
        if (!connection) break;
        total = connection.totalCount ?? total;
        const nodes = Array.isArray(connection.nodes) ? connection.nodes : [];
        for (const node of nodes) {
          pulls.push(mapPull(node as Record<string, any>));
          if (pulls.length >= options.limit) break;
        }
        const pageInfo = connection.pageInfo as Record<string, any> | undefined;
        after = (pageInfo?.endCursor as string | null) ?? null;
        hasNext = pageInfo?.hasNextPage === true;
      }
      await resolveUnknown(transport, owner, name, pulls, sleep);
      return { total, pulls };
    },

    async pullRequest(repo: string, number: number) {
      assertRepo(repo);
      const [owner, name] = splitRepo(repo);
      const data = await transport.graphql(PULL_BY_NUMBER_QUERY, { owner, name, number });
      const node = data.repository?.pullRequest as Record<string, any> | null | undefined;
      return node ? mapPull(node) : null;
    },

    async branchSha(repo: string, branch: string) {
      assertRepo(repo);
      const url = `${apiUrl}/repos/${repo}/branches/${encodeURIComponent(branch)}`;
      const response = await request('GET', url, { canRetry: true });
      if (response.status === 404) return null;
      await ensureOk(response, 'GET', url);
      const data = (await response.json()) as Record<string, any>;
      return (data.commit?.sha as string | null) ?? null;
    },

    async findPull(repo: string, headBranch: string, base: string) {
      assertRepo(repo);
      const [owner] = splitRepo(repo);
      const head = `${owner}:${headBranch}`;
      const url = `${apiUrl}/repos/${repo}/pulls?state=open&head=${encodeURIComponent(head)}&base=${encodeURIComponent(base)}`;
      const data = (await getJson(url)) as unknown[];
      if (data.length === 0) return null;
      return mapOpenPull(data[0] as Record<string, any>);
    },

    async createPull(repo: string, pull: { head: string; base: string; title: string; body: string }) {
      assertRepo(repo);
      const url = `${apiUrl}/repos/${repo}/pulls`;
      const response = await request('POST', url, {
        body: { head: pull.head, base: pull.base, title: pull.title, body: pull.body },
        canRetry: false,
      });
      await ensureOk(response, 'POST', url);
      const data = (await response.json()) as Record<string, any>;
      return mapOpenPull(data);
    },

    async closePull(repo: string, number: number) {
      assertRepo(repo);
      const url = `${apiUrl}/repos/${repo}/pulls/${number}`;
      const response = await request('PATCH', url, { body: { state: 'closed' }, canRetry: false });
      await ensureOk(response, 'PATCH', url);
    },

    async updatePull(repo: string, number: number, pull: { title?: string; body?: string }) {
      assertRepo(repo);
      const body: Record<string, string> = {};
      if (pull.title !== undefined) body.title = pull.title;
      if (pull.body !== undefined) body.body = pull.body;
      const url = `${apiUrl}/repos/${repo}/pulls/${number}`;
      const response = await request('PATCH', url, { body, canRetry: false });
      await ensureOk(response, 'PATCH', url);
    },

    async updatePullBody(repo: string, number: number, body: string) {
      assertRepo(repo);
      const url = `${apiUrl}/repos/${repo}/pulls/${number}`;
      const response = await request('PATCH', url, { body: { body }, canRetry: false });
      await ensureOk(response, 'PATCH', url);
    },

    async checkRuns(repo: string, sha: string) {
      assertRepo(repo);
      const items = await allPaged(`${apiUrl}/repos/${repo}/commits/${encodeURIComponent(sha)}/check-runs`);
      return items.map((item) => mapCheckRun(item as Record<string, any>));
    },

    async dispatchWorkflow(repo: string, workflowFile: string, ref: string, inputs: Record<string, string>) {
      assertRepo(repo);
      const url = `${apiUrl}/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`;
      const response = await request('POST', url, { body: { ref, inputs }, canRetry: false });
      await ensureOk(response, 'POST', url);
    },

    async workflowRuns(repo: string, workflowFile: string, options: { limit?: number } = {}) {
      assertRepo(repo);
      const runs: WorkflowRun[] = [];
      let url: string | null = `${apiUrl}/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/runs`;
      while (url) {
        const response = await request('GET', url, { canRetry: true });
        await ensureOk(response, 'GET', url);
        const data = (await response.json()) as Record<string, any>;
        const list = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
        for (const item of list) {
          runs.push(mapWorkflowRun(item as Record<string, any>));
          if (options.limit !== undefined && runs.length >= options.limit) return runs;
        }
        url = nextPageUrl(response);
      }
      return runs;
    },

    async runsForCommit(repo: string, workflowFile: string, sha: string) {
      assertRepo(repo);
      const runs: WorkflowRun[] = [];
      const base =
        `${apiUrl}/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/runs` +
        `?head_sha=${encodeURIComponent(sha)}&per_page=100`;
      let url: string | null = base;
      while (url) {
        const response = await request('GET', url, { canRetry: true });
        await ensureOk(response, 'GET', url);
        const data = (await response.json()) as Record<string, any>;
        const list = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
        for (const item of list) {
          const run = mapWorkflowRun(item as Record<string, any>);
          if (run.headSha === sha) runs.push(run);
        }
        url = nextPageUrl(response);
      }
      runs.sort((a, b) => {
        const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        return Number.isNaN(byTime) || byTime === 0 ? b.id - a.id : byTime;
      });
      return runs;
    },

    async workflowJobs(repo: string, runId: number) {
      assertRepo(repo);
      const items = await allPaged(`${apiUrl}/repos/${repo}/actions/runs/${runId}/jobs`);
      return items.map((item) => mapWorkflowJob(item as Record<string, any>));
    },

    async jobLog(repo: string, jobId: number) {
      assertRepo(repo);
      const url = `${apiUrl}/repos/${repo}/actions/jobs/${jobId}/logs`;
      const response = await request('GET', url, { canRetry: true });
      await ensureOk(response, 'GET', url);
      return response.text();
    },

    async syncFork(repo: string, branch: string) {
      assertRepo(repo);
      const url = `${apiUrl}/repos/${repo}/merge-upstream`;
      const response = await request('POST', url, {
        body: { branch },
        canRetry: false,
      });
      await ensureOk(response, 'POST', url);
    },

    async artifacts(repo: string, runId: number) {
      assertRepo(repo);
      const items = await allPaged(`${apiUrl}/repos/${repo}/actions/runs/${runId}/artifacts`);
      return items.map((item) => {
        const data = item as Record<string, any>;
        return { id: data.id, name: data.name ?? '', bytes: data.size_in_bytes ?? 0 };
      });
    },

    async downloadArtifact(repo: string, artifactId: number, maxBytes: number) {
      assertRepo(repo);
      const url = `${apiUrl}/repos/${repo}/actions/artifacts/${artifactId}/zip`;
      const response = await request('GET', url, { canRetry: true });
      await ensureOk(response, 'GET', url);
      const reader = response.body?.getReader();
      if (!reader) return new Uint8Array(0);
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new GitHubError(`artifact is larger than ${maxBytes} bytes`, 0, false);
        }
        chunks.push(value);
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out;
    },
  };
}
