Read AGENTS.md, docs/DESIGN.md, src/types.ts, src/util, src/git, src/train/couple.ts, src/train/baseline.ts, src/train/checks.ts, src/repair/clash.ts, src/repair/export.ts and src/repair/inspect.ts first. Another session is writing src/repair/mender.ts, src/repair/repair-pair.ts, src/context.ts, src/train/verify.ts and changing src/train/publish.ts, src/queue/scan.ts and src/cli.ts at the same time: create only the files named here and run only your own tests plus `npx tsc --noEmit`.

1. `src/train/locate.ts`: find out why a train is red.
```ts
export type Light = 'green' | 'red' | 'unknown';
export type Probe = (cars: readonly Car[], again?: number) => Promise<{ light: Light; url: string; newFailures: string[] }>;    // builds base + cars, runs the checks; `again` 2 or 3 asks for a fresh run of the same commit
export type Located =
  | { kind: 'stale'; car: Car; runs: Evidence[] }                 // this car alone is red on today's base
  | { kind: 'pair'; a: Car; b: Car; runs: Evidence[] }            // each alone is green, together red
  | { kind: 'crowd'; cars: Car[]; runs: Evidence[] }              // only three or more together are red
  | { kind: 'flaky'; runs: Evidence[] }                           // could not be repeated
  | { kind: 'unknown'; reason: string; runs: Evidence[] };        // a check never finished
export interface Evidence { cars: string[]; light: Light; url: string; failures: string[] }
export async function locate(cars: readonly Car[], probe: Probe): Promise<Located>
```
Binary search over the train order for the first car that turns it red (base + first k cars). Then that car alone. Red alone: run it again once to confirm, stale. Green alone: binary search over the cars before it for the shortest front part that together with it is red; its last car is the partner candidate. Certify with three probes: a alone green, b alone green, a and b red. If a and b together are green, it is a crowd: the front part up to the partner plus the car. If the full train is green on a second try, it is flaky. Never probe the same set twice except to confirm: keep results by the ids in order. Count of probes for 12 cars must stay under 14 for a pair.

2. `src/train/crosstest.ts`: two pull requests that seem to fix the same thing.
```ts
export async function crossCommit(repo: Repo, input: { baseSha: string; code: Side; tests: Side }): Promise<{ sha: string; testFiles: string[]; skipped: string[] } | null>
export interface CrossResult { code: number; tests: number; light: Light; failures: string[]; url: string; testFiles: string[] }
export async function crossTest(input: { repo: Repo; baseSha: string; a: Side; b: Side; run: (sha: string, name: string) => Promise<{ light: Light; url: string; newFailures: string[] }> }): Promise<CrossResult[]>
export function crossSentence(results: readonly CrossResult[]): string
```
crossCommit: base merged with `code`, then every test file that `tests` changed (isTestFile from src/repair/inspect.ts, export it) taken exactly as it is in `tests`' own version merged into the base. Null when `tests` changed no test file. One commit, parent is the merge commit, fixed date from the base commit. Deleted test files are skipped and listed.
crossTest runs both directions. crossSentence writes for example `1845 passes the tests of 1704. 1704 fails 3 tests of 1845.` and says plainly when a run did not finish or one of them has no tests.

3. `src/crew/memory.ts`: what earlier rounds and nights already found out.
```ts
export interface Verdict { key: string; at: string; run: string; kind: 'pair' | 'solo' | 'cross' | 'train'; outcome: string; facts: Record<string, unknown> }
export function pairKey(shaA: string, shaB: string): string      // same key in either order
export function openMemory(file: string): { get(key: string): Verdict | null; put(v: Omit<Verdict, 'at'>): void; all(): Verdict[] }
```
JSON lines, append with fsync, the last line for a key wins, a half-written last line is ignored and cut off before the next append.

Tests: `test/locate.test.ts` with a simulated probe (pair at every position of a 12 car train, stale car, crowd of three, flaky, unknown, number of probes), and one on a real temp git repo where one pull request renames a function and another adds a call to the old name: no text clash, and the probe runs a tiny check on the merged tree by reading files with git, not by running code. `test/crosstest.test.ts` on a real temp repo. `test/memory.test.ts`.

Work quickly: write the files first, then run your checks and fix what fails.
