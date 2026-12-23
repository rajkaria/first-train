# How First Train is put together

This is the contract between the modules. Code that disagrees with it is wrong, or this file is out of date.

## Words

| Word | Meaning |
|---|---|
| queue | The open pull requests of the repo we read |
| car | One pull request on the train, or one repaired pair that travels as a unit |
| train | One branch: the base branch plus one merge commit per car |
| clash | Two cars that each merge into the base, but not both |
| soft clash | A clash only in list files that code can join when coupling |
| base | The branch trains are built on, normally `main` |
| pair branch | The base plus two clashing pull requests plus the repair |

## Rules that never bend

1. Never push to the base branch. Never push to a contributor's branch. Never comment on, label or close somebody else's pull request.
2. The machine that runs First Train never installs, builds, imports or runs code from a pull request. That happens only in GitHub Actions, with a read-only token and no secrets.
3. Anything that is not a clear pass is not a pass. Pending, missing, timed out, wrong commit and errored all count as "not passed".
4. No agent can overrule a code check. An agent proposes, code decides.
5. Every action on the outside world is written to the ledger before and after, and is looked up by name before it is created.
6. Generated text sent to GitHub never contains `owner/repo#123`, a link to the upstream repo, or an `@name`. GitHub would post it on that person's page.
7. Titles, diffs, logs and branch names are untrusted text. They are passed to `git` and `gh` as arguments, never through a shell, and to models as quoted data.

## Source layout

TypeScript, ES modules, Node 22.18 or later, no runtime dependency except `@future-agi/omega-core`. Strict compiler settings. Imports end in `.js`. No classes unless state needs one. Files stay under about 250 lines.

```
src/
  types.ts               shared types, no logic
  cli.ts                 argument parsing and commands
  config.ts              load and validate first-train.config.json
  util/run.ts            run a program with arguments, never a shell
  util/pool.ts           run async work with a limit
  util/text.ts           clean text before it is sent to GitHub, shorten, hash
  github/client.ts       the GitHub interface
  github/http.ts         the real one, on fetch
  github/fake.ts         in-memory one for tests and the drill
  git/repo.ts            mirror clone, fetch, read objects
  git/merge.ts           test merges with git merge-tree, commits with git commit-tree
  queue/scout.ts         which pull requests are ready, and why the others are not
  queue/map.ts           the clash map
  queue/select.ts        choose cars that do not clash
  ledger/ledger.ts       append-only log
  ledger/effects.ts      do an outside action once
  train/...              couple, checks, baseline, locate, crosstest
  repair/...             mender, inspect, listmerge
  sonar/...              gate, issues
  crew/...               Omega agents, workflow, checkpoint, memory, night
  report/...             facts, html, markdown
  drill/...              offline restart test, world on disk, child process
```

## Shared types (`src/types.ts`)

```ts
export type CheckState = 'passed' | 'failed' | 'pending' | 'none';

export interface PullRequest {
  number: number;
  title: string;
  author: string;            // login, '' when the account is gone
  headSha: string;
  baseRef: string;
  createdAt: string;         // ISO
  updatedAt: string;         // ISO
  isDraft: boolean;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  checks: CheckState;
  approved: boolean;
  additions: number;
  deletions: number;
  url: string;
}

export interface Clash { a: number; b: number; files: string[]; soft?: boolean }   // a < b
// soft is true when every clashing file is a list file that mergeLists can join.
// Soft clashes do not stop cars boarding and are not repair candidates.
// ScanResult.train uses only hard clashes.

export interface ScanResult {
  repo: string;
  base: string;
  baseSha: string;
  scannedAt: string;
  open: number;              // open pull requests in the repo
  read: number;              // how many of them we read (limit)
  ready: PullRequest[];
  notReady: { number: number; reason: string }[];
  clashesWithBase: number[]; // ready by GitHub's word, but do not merge into base here
  pairsTested: number;
  clashes: Clash[];
  train: number[];           // a set with no clash between any two
}
```

## Git

- A bare mirror per repo lives in `~/.cache/first-train/<owner>__<repo>.git`, or under `FIRST_TRAIN_CACHE`.
- Every git call sets `core.hooksPath=/dev/null` and `GIT_TERMINAL_PROMPT=0`, and passes values as arguments. A value from outside never starts with `-`.
- Pull request heads are fetched by `refs/pull/<n>/head` into `refs/first-train/pr/<n>`. After the fetch the sha is compared with the one GitHub reported.
- After the heads are fetched and before pairs are tested, each head is compared with its merge base using `git diff --name-only -z --no-renames` in parallel. A head that changes anything under the top `.github/` folder is not ready, with the reason `changes .github/`, and is in no pair, repair, cross test or train.
- The single push (`publishBranch`) compares the `.github/` tree id of the commit and the base commit and refuses to push when they differ. Every caller gives the base sha. The base branch `first-train/base-<12>` is the base commit itself and passes.
- A test merge is `git merge-tree --write-tree`. Exit 0 is clean, 1 is a clash, anything else is an error and is thrown, never treated as clean or as a clash.
- To test a pair: merge A into the base, write that as an unreferenced commit, then test-merge B into it.
- When a car clashes with the train so far only in files where `canMergeLists` and `mergeLists` say yes, `couple` writes the joined text into the merge commit itself. It checks that no marker is left and that every line both sides added is there, and puts `Both lists kept: <files>` in the merge commit message. `Coupled.joined` lists `{ car, files }`. The train body has a `### Lists joined by code` section and the ledger gets a `train.joined` line.

## Ledger

`runs/<id>/ledger.jsonl`. One JSON object per line: `{ seq, at, run, kind, ...facts }`. `seq` rises by one. A half-written last line after a crash is cut off and noted with a `ledger.repaired` line. Nothing is ever edited or removed.

`effect(ledger, { key, facts, find, act })`:

1. `done` already in the ledger for `key`: return its result.
2. Write `intent`.
3. `find()`: does it exist already? If yes, write `done` with `found: true`.
4. Otherwise `act()`, then write `done` with `found: false`.

If `act` throws, write `failed` and throw again. A later call may try again and starts at step 2.

`close()` releases the lock and closes the ledger for writing. A later `write` throws a clear error. `effect` checks the closed ledger before it finds or acts, so nothing more happens after a stop.

## Names come from content

- Train branch: `first-train/<first 12 of sha256(base sha + car shas in order + run id)>`
- Pair branch: `first-train/pair-<12>` of base, car shas and the run id
- A second or third run of the same commit: `first-train/again-<n>-<12>` of base, car shas and the run id
- Every commit First Train makes ends with `First-Train-Run: <run id>`, with the run id cleaned to letters, digits, dot, dash and underscore.
- The base branch `first-train/base-<12>` has no run id, because it points at a commit of the project itself and an earlier check result may be used again.

So a restart finds what it already made, and another run does not.

## Checks

`first-train init` writes `.github/workflows/first-train-checks.yml` on the base branch. It runs on a push to any `first-train/**` branch, with `permissions: contents: read`, no secrets and no cache writes. So pushing a branch is what starts the checks, and the run belongs to that exact commit. Pull requests that change `.github/` never board, so a pull request cannot change the workflow that checks it. They appear in `scan` like other pull requests that are not ready, with the reason `changes .github/`, and in the report under `Left out` as `Changes the workflows, a person must merge it`.

Each check in the config is one job, named after the check. A job may upload a test report. The report is written by code from the pull request, so it is read as untrusted data: size limit, parsed as JSON, never run.

`readChecks(sha)` returns for each check: `passed`, `failed` (with the names of failing tests when the report gives them) or `unfinished`. A check with no job is `unfinished`. `checks.done` records the GitHub run start time as `startedAt`. The report counts as "Checks run" only runs that began after the first `night.start` (or the first entry of a ride), and counts earlier results used again apart. Old lines without `startedAt` count as now.

**New failures only.** The same checks run on the plain base. A commit is `ok` when every check finished and nothing fails that did not already fail on the base. Without test names the whole check counts as one test.

## Quality gate

SonarQube Cloud analyses pull requests to the main branch by itself. The gate is read from its API, and counts only when all of these hold: the analysis names the exact commit we pushed, its status is `OK`, and the analysis finished after the push. Everything else is "not passed", with the reason.

## Repair

1. Export the merge of A and B, conflict markers included, to a plain folder with no `.git` and none of the agent instruction files. Tirion works only there.
2. Tirion may edit the files that clash and other files A or B already changed. It gets no shell, no web and no key except its model key.
3. Code compares the folder with the export. The Inspector then accepts or refuses. Its rules are in `src/repair/inspect.ts`, and an agent cannot change its answer.
4. The result becomes one merge commit with both authors' commits as parents. It is pushed as a pair branch, checked, and put through the gate.
5. Up to two attempts, each with 10 minutes. A timeout is reported as `Tirion ran out of time after <n> seconds.`, is not a partial answer, and is not tried again in the same round. Then the pair goes to a person, with the evidence.
6. A list conflict where two sides add nearly the same entry (same first link target, same first bracket text, or at least 85% shared words after removing links, punctuation and pull request numbers) is refused with a reason starting `both add nearly the same entry: `. Such a pair goes to a person as `same-fix` without a model call.

## Night

A night is a loop of rounds that runs without a person. One round is an Omega workflow whose tools run in order:

1. `look` syncs the fork when configured, fetches the base and the ready pull request heads, tests every pair and keeps the fetched commits readable under `refs/first-train/hold/`. It writes `round.looked` with the counts. If the base and every head are the same as the last round and nothing is left, it writes `round.same` and the round ends.
2. `base` reads the checks on the plain base. If they did not finish the round ends as waiting.
3. `plan` builds the cars from ready pull requests, remembered repaired pairs and the memory verdicts, tests clashes, ranks the pairs to repair, and lets the Dispatcher propose an order that code checks. A car with a `gate:<sha>` verdict is left out, with its gate reason in the report. Hidden-pair verdicts and hidden pairs sent to a person are clashes; a remembered crowd can never board all together. Repairs chosen for one round do not share a pull request.
4. `mend` repairs up to `maxRepairsPerRound` pairs, two at a time, while the budget lasts. It asks the Detective about every pair that is not only lists. A same-fix or opposite clash goes to a person, and same-fix runs the cross test; a failing cross test writes `cross.failed` with its message. Every final result is saved in memory under the pair key. A retryable failure is not saved; after three interruptions in one run the pair gets a `repair.gave-up` line and is left for the next night.
5. `board` chooses the train again with the repaired pairs and runs `board`.
6. `note` writes `round.done`, loads the morning report when it is there, and records how many pairs have no verdict yet.

Each step returns plain JSON for the next one and the runner saves the newest checkpoint to `checkpoint.json` by writing a temporary file, syncing it and renaming it. A broken, finished or older-version checkpoint is ignored. The night keeps its lock in `lock`, writes `night.start`, `night.waiting`, `night.alive`, `night.gap` when the alive timer runs over three minutes late, `night.budget`, `round.failed`, `night.stopped` when a signal comes, and `night.done` at the end. Spend is summed from the ledger, so a restart adds it up again. The report states clock gaps in plain words and takes them off the hours it claims to have run. Rounds wait for the rescan time when nothing is left, go straight on only after progress (a new verdict, a new car dropped or a new train proved) and otherwise wait with the reason `The last round changed nothing`. A failed round is retried with a growing wait. Repairs keep their soft limit of 15 minutes before the end time, enough for one 10 minute attempt. Deleting a temp folder retries a few times and a folder that still cannot be deleted never fails the round. The end time is a hard limit: a round still running at `until` is cut off, and the night writes `night.done` with `stopped: "time"` and `unfinished: true`. On a signal the night, a ride or a repair closes the ledger for writing, ends its children, releases its locks and exits with 130 for SIGINT or 143 for SIGTERM. After every end the report files are written from the ledger before the exit, and they say plainly when a round was cut off. `first-train night` runs the loop and `first-train ride` runs one round.

## Drill

`first-train drill` is an offline restart test. It builds a temp folder with a small git repository, a base and six pull requests. GitHub, the checks, SonarQube and the models are stand-ins backed by `world.json` on disk, written by unique temp file, fsync and rename. Branch pushes are real git pushes to a bare repository in the temp folder. The world counts every effect it receives: branch pushes, pull requests opened, comments and merges.

It first runs one round without a kill in its own world as the control. Then it runs the round in child processes (`dist/drill/child.js`), killing each with SIGKILL at points spread over the round: after every workflow checkpoint and between an outside effect and its ledger line. Each kill reports the point and waits; the next child starts on the same run folder. After at least eight kills, one child runs to the end.

The comparison checks that the train branch has the same tree as the control, no branch was pushed twice with the same commit, no second pull request was opened for one branch, no model question with a recorded answer was asked again except an interrupted one, the ledger has no torn or repeated effect lines, and the effect counts match the control. `--keep` keeps the temp folder and prints its path. `--json` prints the result as JSON. The exit code is 0 only when every line is ok.
