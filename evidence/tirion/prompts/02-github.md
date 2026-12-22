Read AGENTS.md, docs/DESIGN.md, src/types.ts and src/util/*.ts first. Another session is writing other files in this repo at the same time: create only the files named here, and run only your own tests.

1. `src/github/client.ts`
```ts
export interface OpenPull { number: number; headSha: string; headRef: string; url: string; title: string; body: string }
export interface CheckRun { name: string; app: string; headSha: string; status: 'queued' | 'in_progress' | 'completed'; conclusion: string | null; url: string; summary: string }
export interface WorkflowRun { id: number; title: string; status: string; conclusion: string | null; url: string; createdAt: string }
export interface WorkflowJob { id: number; name: string; status: string; conclusion: string | null; url: string }
export interface GitHub {
  // reading a queue
  repoInfo(repo: string): Promise<{ defaultBranch: string; private: boolean }>;
  openPullRequests(repo: string, options: { base: string; limit: number }): Promise<{ total: number; pulls: PullRequest[] }>;
  branchSha(repo: string, branch: string): Promise<string | null>;       // null when missing
  // pull requests we own
  findPull(repo: string, headBranch: string, base: string): Promise<OpenPull | null>;   // open ones only
  createPull(repo: string, pull: { head: string; base: string; title: string; body: string }): Promise<OpenPull>;
  closePull(repo: string, number: number): Promise<void>;
  updatePullBody(repo: string, number: number, body: string): Promise<void>;
  // checks
  checkRuns(repo: string, sha: string): Promise<CheckRun[]>;
  dispatchWorkflow(repo: string, workflowFile: string, ref: string, inputs: Record<string, string>): Promise<void>;
  workflowRuns(repo: string, workflowFile: string, options?: { limit?: number }): Promise<WorkflowRun[]>;   // newest first, title = display_title
  workflowJobs(repo: string, runId: number): Promise<WorkflowJob[]>;
  jobLog(repo: string, jobId: number): Promise<string>;
  artifacts(repo: string, runId: number): Promise<{ id: number; name: string; bytes: number }[]>;
  downloadArtifact(repo: string, artifactId: number, maxBytes: number): Promise<Uint8Array>;   // the zip
}
export class GitHubError extends Error { status: number; retryable: boolean }
```

2. `src/github/http.ts`: `createGitHub({ token, fetch?, sleep?, apiUrl? }): GitHub` on `fetch`, no library.
- `openPullRequests` uses GraphQL, 50 per page, ordered by UPDATED_AT descending, until `limit`. Ask for number, title, author login, headRefOid, baseRefName, createdAt, updatedAt, isDraft, mergeable, additions, deletions, url, reviewDecision and `commits(last: 1)` with `statusCheckRollup { state }`. Rollup SUCCESS is `passed`; FAILURE and ERROR are `failed`; PENDING and EXPECTED are `pending`; no rollup is `none`. `approved` is reviewDecision APPROVED. `total` is the repo's open pull request count for that base.
- If GitHub answers `mergeable: UNKNOWN` for some, ask again for only those up to 3 times with 2 seconds between, because GitHub works it out in the background.
- Everything else is REST with `X-GitHub-Api-Version: 2022-11-28`. Follow pages for check runs, jobs and artifacts.
- Retry network errors, 500, 502, 503, 504 and rate limits (429, or 403 with `x-ratelimit-remaining: 0` or `retry-after`) up to 5 times for GET and GraphQL queries. Wait for `retry-after` or the reset time when given, at most 15 minutes, otherwise 1, 2, 4, 8 seconds. Never retry a POST that creates something: throw with `retryable: true` and let the caller look it up.
- Check `repo` against `/^[\w.-]+\/[\w.-]+$/` before use. Encode branch names in URLs.
- The token must never appear in an error message. On a redirect to another host (logs and artifacts), do not send the token there.
- 401 and 403 messages tell the person what to do: which permission is needed or to run `gh auth login`.
- `downloadArtifact` stops and throws when the body is larger than `maxBytes`.

3. `src/github/token.ts`: `findToken(env?, readGhToken?): Promise<string | null>` looks at FIRST_TRAIN_GITHUB_TOKEN, GITHUB_TOKEN, GH_TOKEN, then `gh auth token` through `run`. Returns null when nothing is found.

4. `src/github/fake.ts`: `createFakeGitHub(seed?)` returning a `GitHub` plus a `state` object with everything in memory, a `calls` list of `{ method, args }`, and `failNext(method, error, when: 'before' | 'after')`, which makes the next call to that method throw either before or after it changed the state. `dispatchWorkflow` adds a queued run whose title is `inputs.title`, and `finishRun(id, { conclusion, jobs, artifacts })` completes it. `setCheckRuns(sha, runs)`.

Tests in `test/github.test.ts` with an injected fetch: paging, rollup mapping, UNKNOWN asked again, rate limit wait, POST not retried, token never in an error, token not sent after a redirect to another host, size limit, bad repo name refused, token search order. And a few for the fake, including `failNext(..., 'after')`.

Finish by running `npx tsc --noEmit` and `npx vitest run test/github.test.ts`. Both must pass for your files.

Work quickly: write the files first, then run the checks and fix what fails. Do not plan at length.
