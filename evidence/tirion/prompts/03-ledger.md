Read AGENTS.md, docs/DESIGN.md (the Ledger section most of all), src/types.ts and src/util/*.ts first. Another session is writing other files in this repo at the same time: create only the files named here, and run only your own tests.

1. `src/ledger/ledger.ts`
```ts
export interface Entry { seq: number; at: string; run: string; kind: string; [fact: string]: unknown }
export interface Ledger {
  readonly run: string;
  readonly file: string;
  write(kind: string, facts?: Record<string, unknown>): Entry;   // on disk (fsync) before it returns
  entries(): readonly Entry[];
  close(): void;
}
export function openLedger(file: string, run: string, options?: { now?: () => Date }): Ledger
export function readLedger(file: string): Entry[]      // for reports. Ignores a half-written last line, throws on damage anywhere else
```
- Opens an existing file and carries on from its last `seq`. If the last line is half-written (no newline, or not JSON), cut the file back to the last good line and write a `ledger.repaired` entry with the number of bytes removed. Damage in any other line throws with the line number.
- A lock file `<file>.lock` holding the process id stops two processes writing the same ledger. A lock whose process is gone is taken over. `close()` removes it.
- `facts` must not be able to overwrite `seq`, `at`, `run` or `kind`.
- Strings that look like keys never reach the file: replace `ghp_...`, `github_pat_...`, `gho_...`, `sk-...` (20 or more characters after the prefix), `squ_...`, `sqp_...` and any value of an environment variable whose name contains TOKEN, KEY or SECRET (when 12 characters or longer) with `[hidden]`, at any depth.

2. `src/ledger/effects.ts`
```ts
export interface Effect<T> { key: string; what: string; facts?: Record<string, unknown>; find: () => Promise<T | null>; act: () => Promise<T> }
export async function effect<T>(ledger: Ledger, e: Effect<T>): Promise<T>
```
Follow the four steps in docs/DESIGN.md. Entry kinds are `effect.intent`, `effect.done` and `effect.failed`, each with `key` and `what`. `T` must be JSON. Two calls with the same key at the same time in one process share one promise.
If `act` throws an error with `retryable: true`, call `find()` once more before giving up: the action may have worked although the answer was lost. If it is found, write `done` with `found: true`.

Tests in `test/ledger.test.ts`: carry on after reopen, half-written last line, damage in the middle, lock taken over from a dead process and refused for a live one, hidden keys at depth, facts cannot overwrite fixed fields.
Tests in `test/effects.test.ts`: done is not repeated, crash between intent and act (act runs once), crash between act and done (find sees it, act does not run again), retryable error where the action did work, failed then tried again, two calls at once.
Add one test with a real child process: `test/helpers/effect-child.ts` runs an effect whose `act` appends a line to a file and then hangs. The parent kills it with SIGKILL and runs the same effect with a `find` that reads the file. The file must have exactly one line. Start the child with `process.execPath` directly on the .ts file, since Node 22.18 strips types. That means the helper and the source files it imports must be erasable TypeScript and their relative imports must resolve: if `.js` imports do not resolve that way, build to a temp folder with `tsc` first, or write the child as an `.mjs` that uses vitest-free compiled output. Choose the simplest thing that works on Node 22.18 and 24.

Finish by running `npx tsc --noEmit` and your two test files. All must pass for your files.

Work quickly: write the files first, then run the checks and fix what fails. Do not plan at length.
