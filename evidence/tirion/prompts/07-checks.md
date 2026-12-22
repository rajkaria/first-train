Read AGENTS.md, docs/DESIGN.md (Checks and Quality gate), src/types.ts, src/util/*.ts, src/github/*.ts first. Other sessions are writing `src/train/couple.ts`, `src/train/publish.ts` and `src/repair/` at the same time: create or change only the files named here and run only your own tests plus `npx tsc --noEmit`.

1. `src/config.ts`
```ts
export interface CheckConfig { name: string; run: string; report?: string }     // report: path of a vitest or jest JSON report
export interface Config {
  repo: string; queue: string; base: string; syncBase: boolean;
  node: string; setup: string[]; checks: CheckConfig[]; checkMinutes: number;
  maxCars: number; limit: number; until?: string;
  models: { crew: string; repair: string }; budgetUsd: { night: number; repair: number };
  sonar?: { projectKey: string; host: string };
}
export function parseConfig(value: unknown): Config      // throws ConfigError listing every problem at once, in plain words
export async function loadConfig(file?: string): Promise<Config>   // default first-train.config.json
```
Defaults: queue = repo, base main, syncBase false, node 24, setup [], checkMinutes 20, maxCars 12, limit 100, crew `deepseek:deepseek-flash`, repair `deepseek-v4-pro`, budget 20 a night and 1 a repair, sonar host `https://sonarcloud.io`. Check names: `/^[a-z0-9][a-z0-9-]{0,40}$/`, unique, at least one. `report` must be a relative path without `..`. Unknown fields are a problem, so a typing mistake is found. `until` is `HH:MM`. syncBase is only allowed when repo differs from queue.

2. `src/train/workflow-file.ts`: `workflowFile(config: Config): string`, the YAML for `.github/workflows/first-train-checks.yml`, and `export const WORKFLOW = 'first-train-checks.yml'`.
```yaml
# Written by first-train init. Change first-train.config.json and run init again.
name: First Train checks
on:
  push:
    branches: ['first-train/**']
permissions:
  contents: read
concurrency: none, do not add any
jobs:
  <check name>:
    name: <check name>
    runs-on: ubuntu-latest
    timeout-minutes: <checkMinutes>
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1     (persist-credentials: false)
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0   (node-version, package-manager-cache: false)
      - name: Setup      (run: | block with all setup lines)
      - name: Check      (run: | block)
      - name: Keep the report     (if: always(), actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2, name report-<check>, path, if-no-files-found: ignore, retention-days: 14) only when `report` is set
```
Quote and indent so that any command text stays inside its block. No secrets anywhere.

3. `src/util/zip.ts`: `readZip(bytes: Uint8Array, limits: { maxFiles: number; maxBytes: number }): Map<string, Uint8Array>`. Small reader on `node:zlib` (stored and deflate) through the central directory. It comes from untrusted code: check every offset, cap the total unpacked size with `maxOutputLength`, throw on anything odd. Names are only map keys, nothing is written to disk.

4. `src/github/client.ts`, `http.ts`, `fake.ts`: add `runsForCommit(repo, workflowFile, sha): Promise<WorkflowRun[]>` (REST `head_sha` parameter, newest first) and `syncFork(repo, branch): Promise<void>` (POST `/repos/{repo}/merge-upstream`). In the fake, `state.runs` entries get a `headSha`, and a helper `addRun(sha, ...)`.

5. `src/train/checks.ts`
```ts
export interface CheckResult { name: string; state: 'passed' | 'failed' | 'unfinished'; failures: string[] | null; url: string }
export interface CommitChecks { sha: string; finished: boolean; results: CheckResult[]; runUrl: string | null }
export interface CheckDeps { github: GitHub; repo: string; config: Config; sleep?: (ms: number) => Promise<void>; now?: () => number }
export async function readChecks(deps: CheckDeps, sha: string): Promise<CommitChecks>
export async function waitForChecks(deps: CheckDeps, sha: string, options: { timeoutMs: number; pollMs?: number }): Promise<CommitChecks>
```
- Take the newest run for that exact sha. One result per configured check, matched to the job by name. A job that was cancelled, skipped, timed out, or is missing is `unfinished`, never passed.
- For a failed job with a report: download the artifact `report-<name>` (cap 30 MB), unpack, parse the JSON, list the failing tests as `<file relative to the checkout> > <full test name>`. The checkout root on GitHub is `/home/runner/work/<repo>/<repo>/`. A test file that failed without any failing test inside is listed as `<file> > (did not run)`. If the job failed but no failing test is found, or the report is missing or unreadable, `failures` is null.
- waitForChecks returns when finished or at the timeout, with what is known then. Default poll 20 seconds.

6. `src/train/baseline.ts`
```ts
export interface Verdict { ok: boolean; newFailures: { check: string; test: string | null }[]; unfinished: string[]; alreadyFailing: { check: string; test: string | null }[] }
export function compareChecks(base: CommitChecks, candidate: CommitChecks): Verdict
```
Follow "New failures only" in docs/DESIGN.md. When either side has no test names for a failed check, compare the whole check: if the base passed it, that is a new failure with test null; if the base failed it, it is alreadyFailing. An unfinished check on either side means `ok` is false.

7. `src/sonar/gate.ts`
```ts
export interface Gate { state: 'passed' | 'failed' | 'waiting' | 'error'; passed: boolean; reason: string; sha: string; analysedAt: string | null; url: string }
export interface GateDeps { fetch?: typeof fetch; token?: string; host: string; projectKey: string; sleep?: ...; now?: ... }
export async function readGate(deps, want: { pullRequest: number; sha: string }): Promise<Gate>
export async function waitForGate(deps, want, options: { timeoutMs: number; pollMs?: number }): Promise<Gate>    // still waiting at the timeout: state 'error', passed false, reason says so
export async function gateIssues(deps, want: { pullRequest: number }): Promise<{ rule: string; severity: string; message: string; file: string; line: number | null }[]>
```
`GET {host}/api/project_pull_requests/list?project=KEY` returns `{ pullRequests: [{ key: "1", analysisDate: "2026-12-22T10:44:49+0000", commit: { sha }, status: { qualityGateStatus: "OK" | "ERROR" | "NONE", bugs, vulnerabilities, codeSmells } }] }`. `passed` is true only when `commit.sha` is the wanted sha and the status is exactly `OK`. Another sha means `waiting`. `NONE` or an unknown word is `error`. HTTP errors: retry 3 times, then `error`. Issues come from `/api/issues/search?componentKeys=KEY&pullRequest=N&resolved=false&ps=100`. The token goes in an Authorization header and never into a message. `url` is `{host}/dashboard?id=KEY&pullRequest=N`.

Tests: `test/config.test.ts`, `test/checks.test.ts` (with the fake GitHub, a real zip made in the test, a zip bomb, a bad offset, a report from a hostile source such as `{"testResults": 5}`), `test/baseline.test.ts`, `test/gate.test.ts` (pending, missing pull request, wrong commit, NONE, ERROR, HTTP 500, timeout: all not passed; OK on the exact commit: passed), `test/workflow-file.test.ts` (no `secrets`, the read-only permission, a command with quotes and a colon survives).

Work quickly: write the files first, then run your checks and fix what fails.
