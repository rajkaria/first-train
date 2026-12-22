Read AGENTS.md, docs/DESIGN.md, src/types.ts, src/util/*.ts, src/git/*.ts, src/ledger/*.ts and src/github/client.ts first. Other sessions are writing `src/config.ts`, `src/train/checks.ts`, `src/sonar/`, `src/repair/` and changing `src/github/` at the same time: create only the files named here and run only your own tests plus `npx tsc --noEmit`.

1. `src/train/couple.ts`
```ts
export interface Car { id: string; numbers: number[]; title: string; sha: string }     // id is '1704', or '1704+1756' for a repaired pair
export interface Coupled { sha: string; boarded: Car[]; bumped: { car: Car; files: string[] }[] }
export async function couple(repo: Repo, input: { baseSha: string; cars: readonly Car[] }): Promise<Coupled>
```
Start at the base. For each car in order: testMerge the current head with the car. Clean: commitMerge with parents `[head, car.sha]`, so every author's commits stay in the history. Not clean: the car is bumped and the train goes on without it. Two cars that do not clash as a pair can still clash with a third, that is why this step checks again. If a car is already contained in the head (its sha is an ancestor), count it as boarded without a commit.
Message: `Board pull request 1704: <title>`, or `Board repaired pair 1704+1756: <title>`, cleaned with quietForGitHub and shortened to 100. Every merge commit uses the committer date of the base commit, so the same base and cars always give the same sha.
`trainBranch(baseSha: string, cars: readonly Car[]): string` and `pairBranch(baseSha: string, shas: readonly string[], attempt: number): string` follow the names in docs/DESIGN.md.

2. `src/train/publish.ts`
```ts
export interface PublishDeps { ledger: Ledger; github: GitHub; git: Repo; repo: string; token: string; pushUrl?: string }
export async function publishBranch(deps, input: { branch: string; sha: string }): Promise<{ branch: string; sha: string }>
export async function publishPull(deps, input: { branch: string; base: string; title: string; body: string }): Promise<OpenPull>
export async function closePublished(deps, input: { number: number; branch: string; why: string }): Promise<void>
```
- Every one goes through `effect` with a key made of the repo, the action and the branch (and the sha for a push). `find` asks GitHub: the branch exists at that sha, the open pull request for that branch exists, the pull request is no longer open.
- **Guard:** a branch must match `/^first-train\/[a-z0-9-]+$/`, otherwise throw before anything happens. If the branch exists at another sha, throw: names come from content, so that means something is wrong. Never use force.
- Push with `git push <url> <sha>:refs/heads/<branch>`. The url is `https://github.com/<repo>.git` without the token. Hand the token to git through the environment only: `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0=http.https://github.com/.extraheader`, `GIT_CONFIG_VALUE_0=Authorization: Basic <base64 of x-access-token:TOKEN>`, plus an empty `credential.helper` so nothing else on the machine is used. The token, and its base64 form, must not show up in an error message: run() puts stderr in the error, so clean it.
- A failed push throws with `retryable: true` when it looks like a network problem.
- Titles and bodies pass through quietForGitHub.
- closePublished closes only a pull request whose head branch passes the guard: look it up first with `findPull`.

3. `src/train/body.ts`: `trainBody(input: { cars: Car[]; bumped: Coupled['bumped']; baseSha: string; repairs: { id: string; files: string[]; summary: string }[]; needsPerson: { id: string; reason: string }[] }): string`, short Markdown for the pull request: what this is, the cars with their titles, repaired pairs with files, what was left out and why, and the line `First Train never merges. A person does.` Titles are untrusted: escape Markdown and HTML, shorten to 90. And `pairBody(...)` for a pair branch.

Tests: `test/couple.test.ts` on real temp repos (three cars board, authors stay in `git log`, a three-way clash that no pair shows is bumped, repeatable sha, a repaired pair boards as one car), `test/publish.test.ts` with the fake GitHub and a local bare repo as `pushUrl` (happy path; restart after the push but before `done` does not push again; restart after the pull request was created but the answer was lost makes no second one; bad branch names such as `main`, `first-train/../main`, `refs/heads/main` refused; branch exists at another sha refused; token never in an error or in the ledger), `test/body.test.ts` (a title with `@name`, `#12`, a link and `<script>`).
For a fake GitHub to know about a pushed branch in tests, wrap it so that `branchSha` reads the local bare repo.

Work quickly: write the files first, then run your checks and fix what fails.
