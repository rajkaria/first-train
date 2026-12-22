Read AGENTS.md, docs/DESIGN.md, then all of src/repair, src/train, src/sonar, src/git, src/config.ts, src/ledger/effects.ts, src/queue/scan.ts and src/commands/scan.ts. Connect the parts so one real clash can be repaired end to end.

1. `src/repair/mender.ts`
```ts
export interface MendInput { dir: string; prompt: string; model: string; capUsd: number; timeoutMs: number; stateDir: string; sessionFile: string; modelKeys: Record<string, string>; tirion?: string }
export interface MendResult { outcome: 'edited' | 'needs-person' | 'failed'; retryable: boolean; answer: string; usd: number; seconds: number; model: string; exit: number; tools: Record<string, number> }
export async function mend(input: MendInput): Promise<MendResult>
```
Starts Tirion as an Omega CLI worker: `createShellSubagentProfile`, `CommandSubagentRunner` and `LocalSandbox({ mode: 'local', root: dir, inheritEnv: false })` from `@future-agi/omega-core` (read the .d.ts files in node_modules/@future-agi/omega-core/dist). The task text goes to Tirion on stdin with `--prompt -`.
Arguments: `--prompt - --format result-json --timeout <seconds> --access workspace --prompt-permission-mode fail-on-ask --no-subagents --no-memory-auto-save --in-process --reasoning-effort low -C <dir>` and `--deny-tool` for each of: shell, write_stdin, webfetch, websearch, github_read, mcp__*, browser_*, computer_*, publish_pr_review, delegate*, explore, session_*, monitor.
Environment of the worker, nothing else: PATH, HOME, TMPDIR, LANG, the model keys given, TIRION_HOME=<stateDir>/tirion, TIRION_BUILD_PROVIDER_PROFILE (the part before `:` in model, default deepseek), TIRION_BUILD_BASE_MODEL, TIRION_SESSION_COST_CAP_USD, TIRION_SESSION_EXPORT_FILE. Write `<TIRION_HOME>/config/user-settings.toml` first, mode 600:
```
[provider_profiles.deepseek]
[provider_profiles.deepseek.authentication.primary]
source = "environment"
name = "DEEPSEEK_API_KEY"
```
(use the provider's name, and `<PROVIDER>_API_KEY` in capitals for others.)
Exit codes: 0 done, 75 connection lost (retryable), 143 timeout, 1 failed. The result JSON has `usage.session.estimated_usd_micros`, `tools.{calls,successes,errors,denials}` and the final answer: look at how scripts/tirion-task.mjs reads it. An answer with a line starting `NEEDS A PERSON:` means needs-person. The session export may be large, keep it where asked, gzip it, and remove the plain file and any `<file>.atif` folder. Find the program with TIRION_BIN, then ~/.local/bin/tirion, then PATH, and give a clear message with the install page https://github.com/tirioncode/tirion when it is missing.

2. `src/context.ts`: `openContext(options: { configFile?: string; runId?: string; runsDir?: string }): Promise<Context>` with config, github (createGitHub with the found token), git (the mirror of the queue repo), ledger (`<runsDir>/<runId>/ledger.jsonl`, default runsDir `runs`), token, runDir, gate deps (token from SONAR_TOKEN when set), model keys (from the environment by provider name), and `close()`. Run id default: UTC date and time such as `2026-12-22-1735`. Set `gc.auto=0` in the mirror, because our commits have no branch until they are pushed.
Everything takes a Context as its first argument, so tests can build one with fakes.

3. `src/queue/scan.ts`: add `baseRepo?: string`. When it differs from `repo`, the base branch comes from there: fetch it by URL `https://github.com/<baseRepo>.git` (a `baseCloneUrl` option for tests).

4. `src/train/verify.ts`
```ts
export interface Proof { sha: string; branch: string; pull: number; pullUrl: string; checks: CommitChecks; verdict: Verdict; gate: Gate | null; ok: boolean; reasons: string[] }
export async function baseline(ctx, baseSha): Promise<CommitChecks>        // pushes first-train/base-<12 of sha> and waits
export async function prove(ctx, input: { sha: string; branch: string; title: string; body: string; baseSha: string; baseChecks: CommitChecks }): Promise<Proof>
```
prove pushes the branch, opens the pull request to `config.base`, then waits for checks and gate at the same time (checks: checkMinutes + 15 minutes, gate: 20 minutes). `ok` needs the verdict ok and, when sonar is configured, the gate passed. Write `checks.done` and `gate.done` to the ledger with the facts and links. When the baseline or a proof with a definite answer (everything finished, gate passed or failed) for the same sha is already in the ledger, use it and do not wait again.

5. `src/repair/repair-pair.ts`
```ts
export interface PairResult { id: string; outcome: 'repaired' | 'needs-person' | 'failed'; reason: string; how: 'lists' | 'tirion' | 'lists+tirion' | null; files: string[]; car: Car | null; proof: Proof | null; attempts: AttemptFacts[]; usd: number }
export async function repairPair(ctx, input: { baseSha: string; baseChecks: CommitChecks; a: Side; b: Side }): Promise<PairResult>
```
Steps: openClash. A protected file or a clash of kind `other` goes to a person with the reason. Clashing files that canMergeLists and mergeLists accepts are merged by code first. If files are left, up to two attempts with Tirion:
- export to `<runDir>/work/<id>-<attempt>` with the list merges already written in, build the prompt (diffs with `git diff --no-ext-diff --no-textconv <merge base> <sha>`), mend, readBack, inspectRepair.
- The mend step goes through `effect` with key `mend:<hash of base, a, b>:<attempt>`; its result holds the outcome, cost, inspection and the new tree sha, so that a restart does not pay for it twice. `find` returns null.
- Refused by the inspector: the findings are the feedback for the next attempt. Every finding is logged in `repair.refused`.
- Accepted: commitMerge with parents `[mergedA, b.sha]`, the base commit's date, and a message `Repair the clash between 1704 and 1756` plus a body that names the files and says Tirion wrote it, or that code kept both lists. Then `prove` on the pair branch. If new checks fail or the gate fails, feed back the failing tests (at most 20) or the gate issues, and use the next attempt.
- A connection error or an unfinished check is not the repair's fault: outcome `failed`, reason says what was unavailable, so it can be tried again later.
Remove the work folder at the end. Log `repair.done` with the whole result except long texts. A repaired pair gives a Car with id `<a>+<b>`.
The inspection of list merges done by code also goes through inspectRepair.

6. `src/commands/repair.ts` and cli: `first-train repair <number> <number> [--config file] [--runs dir] [--run id]`. Reads both pull requests from the queue, fetches heads, base and baseline, runs repairPair, prints a short plain report with links. Exit 0 when repaired, 3 when a person must decide, 1 when it failed.

Tests: `test/mender.test.ts` with a fake tirion (a small node script given by TIRION_BIN that prints its arguments and environment into the folder it is given, edits a file, and writes the result JSON): the environment has no GitHub token even when the parent has one; exit 75 is retryable; needs-person is read; a missing program gives the clear message. `test/repair-pair.test.ts` with a real temp repo, the fake GitHub, a fake gate through injected fetch and a fake mender (`ctx.mend` can be replaced): repaired on the first try; first attempt deletes a test line and is refused, second is good; both refused goes to a person with the findings; changelog only clash needs no mender; a restart after mend does not call it again; the gate for another commit does not count.

Finish by running `npm run check`. Work quickly: write the files first, then run the checks and fix what fails.

Also: `closePublished` in src/train/publish.ts looks for pull requests to `main` only. Give it a `base` argument and pass `config.base`.
