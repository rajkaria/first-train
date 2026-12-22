Read AGENTS.md and docs/DESIGN.md first. Create exactly these files and nothing else.

1. `src/types.ts`: the shared types, exactly as written in docs/DESIGN.md.

2. `src/util/run.ts`
```ts
export interface RunResult { code: number; stdout: string; stderr: string; timedOut: boolean }
export interface RunOptions { cwd?: string; env?: Record<string, string>; input?: string; timeoutMs?: number; okCodes?: number[] }
export async function run(program: string, args: readonly string[], options?: RunOptions): Promise<RunResult>
```
Uses `spawn` with `shell: false`. `env` is added on top of `process.env`. Collects output as UTF-8 (decode once at the end, so split characters survive). If the exit code is not in `okCodes` (default `[0]`), or it timed out, throw a `RunError` with `program`, `args`, `result`, and a message with the last 500 characters of stderr. On timeout kill with SIGKILL. Default timeout 10 minutes. The message must not include the environment.

3. `src/util/pool.ts`: `export async function pool<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]>`. Keeps order. Stops starting new work after the first error and rejects with it.

4. `src/util/text.ts`
- `shortHash(...parts: string[]): string`: first 12 hex characters of sha256 over the parts joined with a newline.
- `quietForGitHub(text: string): string`: makes text safe to put in a pull request or commit on GitHub without notifying anyone or linking to another repo. `@name` loses its `@`. `owner/repo#12` and bare `#12` become `owner/repo 12` and `12`. Any `http(s)://github.com/...` URL becomes its path without the host. Closing words such as `fixes 12` are harmless once the `#` is gone, so leave them.  E-mail addresses such as `a@b.com` are left alone.
- `shorten(text: string, max: number): string`: one line, whitespace collapsed, cut with `...` so the result is at most `max` long.

5. `src/git/repo.ts`
```ts
export interface Repo { dir: string; git(args: readonly string[], options?: RunOptions): Promise<RunResult> }
export function openRepo(dir: string): Repo
export async function openMirror(url: string, dir: string): Promise<Repo>   // creates a bare repo with this origin if it is not there yet
export async function fetchRefs(repo: Repo, refspecs: readonly string[]): Promise<void>   // git fetch --no-tags --force origin <refspecs>, in chunks of 100
export async function resolveSha(repo: Repo, ref: string): Promise<string>   // full commit sha, throws when missing
export function assertSafeRef(value: string): void   // throws on empty, leading '-', whitespace, control characters, '..', '~', '^', ':', '?', '*', '[', backslash
```
Every call runs `git -c core.hooksPath=/dev/null -C <dir> ...` with `GIT_TERMINAL_PROMPT=0` and `GIT_CONFIG_NOSYSTEM=1`.

6. `src/git/merge.ts`
```ts
export interface MergeResult { clean: boolean; tree: string; files: string[] }   // files = paths that clash, sorted, unique, empty when clean
export async function testMerge(repo: Repo, ours: string, theirs: string): Promise<MergeResult>
export async function commitMerge(repo: Repo, tree: string, parents: readonly string[], message: string, date?: string): Promise<string>
```
`testMerge` uses `git merge-tree --write-tree --name-only -z --no-messages <ours> <theirs>`. Exit 0 is clean, exit 1 is a clash, any other exit is thrown. Work out the `-z` output format carefully and test it with a file name that has a space and one with an accent.
`commitMerge` uses `git commit-tree` with author and committer "First Train <first-train@users.noreply.github.com>" set through the environment, and the message on stdin. When `date` is given it is used for both dates, so the same input gives the same commit sha.

Tests in `test/util.test.ts` and `test/git.test.ts`. For git, build real repositories in a temp folder with a small helper `test/helpers/repo.ts` (create repo, write files, commit on a branch, return the sha). Cover: clean merge, two edits of the same line clash and name the file, one side deletes what the other edits, both add the same new file with different content, odd file names, a missing sha throws rather than reporting a clash, commitMerge is repeatable with a date, unsafe refs are refused, run does not go through a shell (pass `$(echo hi)` and get it back unchanged), timeout.

Finish by running `npm run typecheck` and `npx vitest run`. Both must pass.

Work quickly: write the files first, then run the checks and fix what fails. Do not plan at length.
