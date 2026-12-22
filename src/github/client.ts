import type { PullRequest } from '../types.js';

export interface OpenPull {
  number: number;
  headSha: string;
  headRef: string;
  url: string;
  title: string;
  body: string;
}

export interface CheckRun {
  name: string;
  app: string;
  headSha: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: string | null;
  url: string;
  summary: string;
}

export interface WorkflowRun {
  id: number;
  title: string;
  headSha: string;
  status: string;
  conclusion: string | null;
  url: string;
  createdAt: string;
}

export interface WorkflowJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  url: string;
}

export interface GitHub {
  // reading a queue
  repoInfo(repo: string): Promise<{ defaultBranch: string; private: boolean }>;
  openPullRequests(repo: string, options: { base: string; limit: number }): Promise<{ total: number; pulls: PullRequest[] }>;
  pullRequest(repo: string, number: number): Promise<PullRequest | null>; // null when missing
  branchSha(repo: string, branch: string): Promise<string | null>; // null when missing
  // pull requests we own
  findPull(repo: string, headBranch: string, base: string): Promise<OpenPull | null>; // open ones only
  createPull(repo: string, pull: { head: string; base: string; title: string; body: string }): Promise<OpenPull>;
  closePull(repo: string, number: number): Promise<void>;
  updatePull(repo: string, number: number, pull: { title?: string; body?: string }): Promise<void>;
  updatePullBody(repo: string, number: number, body: string): Promise<void>;
  // checks
  checkRuns(repo: string, sha: string): Promise<CheckRun[]>;
  dispatchWorkflow(repo: string, workflowFile: string, ref: string, inputs: Record<string, string>): Promise<void>;
  workflowRuns(repo: string, workflowFile: string, options?: { limit?: number }): Promise<WorkflowRun[]>; // newest first, title = display_title
  runsForCommit(repo: string, workflowFile: string, sha: string): Promise<WorkflowRun[]>; // newest first
  workflowJobs(repo: string, runId: number): Promise<WorkflowJob[]>;
  jobLog(repo: string, jobId: number): Promise<string>;
  artifacts(repo: string, runId: number): Promise<{ id: number; name: string; bytes: number }[]>;
  downloadArtifact(repo: string, artifactId: number, maxBytes: number): Promise<Uint8Array>; // the zip
  syncFork(repo: string, branch: string): Promise<void>;
}

export class GitHubError extends Error {
  status: number;
  retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
    this.retryable = retryable;
  }
}
