Read AGENTS.md, docs/DESIGN.md, src/types.ts, src/util/*.ts, src/git/*.ts and src/github/client.ts first. Build the read-only `scan` command.

1. `src/queue/scout.ts`
```ts
export function sortQueue(pulls: readonly PullRequest[], base: string): { ready: PullRequest[]; notReady: { number: number; reason: string }[] }
```
Ready means: not a draft, targets `base`, checks `passed`, mergeable `MERGEABLE`. The reason is one plain phrase, in this order of precedence: `draft`, `targets another branch`, `checks failed`, `checks still running`, `no checks`, `GitHub says it conflicts with <base>`, `GitHub has not worked out if it merges`. Both lists in ascending number order.
Also `needsPerson(files: readonly string[]): string | null`: returns a reason when a pull request changes `.github/`, a lockfile (package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml, yarn.lock, bun.lock, bun.lockb, deno.lock), `.npmrc`, `.gitattributes`, `.gitmodules`, or agent instructions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.agents/`, `.claude/`, `.cursor/`, `.tirion/`, `tirion-settings.toml`), at any depth. Otherwise null.

2. `src/queue/map.ts`
```ts
export interface MapInput { repo: Repo; baseSha: string; cars: readonly { number: number; sha: string }[]; concurrency?: number; onProgress?: (done: number, total: number) => void }
export interface ClashMap { clashesWithBase: { number: number; files: string[] }[]; merged: Map<number, string>; pairsTested: number; clashes: Clash[] }
export async function mapClashes(input: MapInput): Promise<ClashMap>
```
Merge each car into the base with testMerge and commitMerge (fixed date `2000-01-01T00:00:00Z`, so it is repeatable). `merged` maps number to that commit. Cars that clash with the base are left out of the pairs. Then test every pair a < b: `testMerge(repo, merged(a), sha(b))`. Default concurrency 8. Result sorted by a, then b.

3. `src/queue/select.ts`
```ts
export function selectTrain(cars: readonly PullRequest[], clashes: readonly Clash[], maxCars?: number): number[]
export function isClashFree(numbers: readonly number[], clashes: readonly Clash[]): boolean
```
Pick a largest possible set with no clash between any two. Among sets of the same size prefer the better cars: approved first, then older (createdAt), then smaller (additions + deletions), then lower number. Exact search per connected group with up to 30 cars, greedy (fewest clashes first, then better car) for larger groups. Then keep the best `maxCars` (default: no limit). The same input in another order gives the same answer. Return the order the cars should board: best first.

4. `src/queue/scan.ts`
```ts
export async function scan(options: { repo: string; github: GitHub; base?: string; limit?: number; maxCars?: number; cacheDir?: string; cloneUrl?: string; now?: () => Date; onStep?: (text: string) => void }): Promise<ScanResult>
```
Default limit 100, default base the repo's default branch, clone URL `https://github.com/<repo>.git`. Fetch the base branch and the heads of the ready pull requests only. If a fetched head differs from the sha GitHub reported, use the fetched one and update `headSha`. If one pull request cannot be fetched, put it in `notReady` with the reason `could not be fetched` and carry on.

5. `src/report/scan-text.ts`: `scanText(result: ScanResult, options?: { colour?: boolean }): string`, the terminal report:
- First line: `<ready> pull requests in <repo> look ready to merge.` Second line: `<n> of them clash with at least one other.` If none clash, say `None of them clash.`
- Then the clashes grouped: for each pull request in a clash, most clashes first, at most 15, one line: number, clash count, short title, and the numbers it clashes with. Say how many more there are.
- Then `<n> can land together:` with the train.
- Last a small line: how many were read out of how many open, pairs tested, base sha (7 characters), and that no code from the pull requests was run.
Plain ASCII except the text of titles. Remove control characters and escape sequences from titles.

6. `src/cli.ts` with a `#!/usr/bin/env node` first line. Commands: `scan <owner/repo> [--base b] [--limit n] [--max-cars n] [--json]`, `help`, `--version`. Accept a full `https://github.com/owner/repo` URL too. Use `parseArgs` from `node:util`. Progress goes to stderr and only on a terminal. `--json` prints the ScanResult and nothing else on stdout. Without a token say how to get one: run `gh auth login`, or set GITHUB_TOKEN. Exit codes: 0 fine, 1 failed, 2 wrong usage. Errors print one plain line, no stack, unless FIRST_TRAIN_DEBUG is set. Keep the commands in `src/commands/scan.ts` so cli.ts stays small. Other commands will be added later in the same way.

Tests: `test/queue.test.ts` (scout, select with a brute-force comparison on 200 small random graphs from a seeded generator, order independence, never a clashing pair), `test/map.test.ts` on a real temp repo (three pull requests, one clashing pair, one that clashes with the base), `test/scan.test.ts` runs `scan` with the fake GitHub and a local repo as clone URL that has `refs/pull/N/head` refs, and checks the text and a title with an escape sequence, `test/cli.test.ts` for usage errors and the missing token.

Finish by running `npm run check`. It must pass. Work quickly: write the files first, then run the checks and fix what fails.
