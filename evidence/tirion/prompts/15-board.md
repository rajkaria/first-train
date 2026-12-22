Read AGENTS.md, docs/DESIGN.md, src/context.ts, src/train/*.ts, src/sonar/gate.ts, src/ledger, src/crew/memory.ts, src/git and test/helpers first. Other sessions are writing other files at the same time (src/repair, src/crew/agents and friends, src/cli.ts, src/commands): create only the files named here, plus small additions to src/train/publish.ts and src/github if you need them. Run only your own tests plus `npx tsc --noEmit`.

Write `src/train/board.ts`: build a train, prove it, and when it is not good find out which car is the reason, leave that car out and build again.

```ts
export interface BoardInput { baseSha: string; baseChecks: CommitChecks; cars: Car[]; repairs: RepairSummary[]; needsPerson: { id: string; reason: string }[]; maxTries?: number; again?: boolean }
export type DroppedWhy =
  | { kind: 'text'; files: string[] }                                   // does not merge onto the train
  | { kind: 'stale'; failures: string[]; url: string }                  // red alone on today's base
  | { kind: 'hidden-pair'; with: string; failures: string[]; runs: Evidence[] }   // green alone, red with that car
  | { kind: 'crowd'; with: string[]; failures: string[] }
  | { kind: 'gate'; issues: string[] }                                  // SonarQube found something in files this car changed
export interface Boarded { outcome: 'ready' | 'not-ready' | 'empty'; reason: string; train: Proof | null; cars: Car[]; dropped: { car: Car; why: DroppedWhy }[]; flaky: string[]; tries: number }
export async function board(ctx: Context, input: BoardInput): Promise<Boarded>
```

Steps, at most `maxTries` times (default 4):
1. `couple` the cars. Bumped cars are dropped with kind `text`.
2. No car left: `empty`.
3. `prove` the commit with branch `trainBranch(...)`, a title such as `First Train: 9 pull requests, ready together`, and `trainBody(...)`.
4. `ok`: `ready`.
5. New test failures: `locate` with a probe that couples the given cars on the base, pushes a branch `first-train/try-<12>` (from base sha and car shas; `first-train/again-<n>-<12>` when `again` is given, and because GitHub starts no new run for a commit it already checked, make that a new empty commit on top with the same tree and a fixed date), waits for the checks and compares with the base. No pull request for a probe. Read a finished result for the same commit from the ledger instead of running again. Then drop: `stale` the car; `pair` the later car `b` with kind `hidden-pair`; `crowd` the last car; `flaky`: note the failing test names in `flaky` and prove the same tree once more as a new empty commit before giving up as `not-ready`; `unknown`: `not-ready`, reason that the checks did not finish. Go to 1 with the cars that are left.
6. Checks fine but the gate refused with state `failed`: get the issues of that pull request from SonarQube (extend src/sonar/gate.ts: issues of types bug and vulnerability plus hotspots to review, and for duplication the files with new duplicated lines through `measures/component_tree` with `metricKeys=new_duplicated_lines`; read the conditions to know which of them failed). A file points at the cars that changed it (`git diff --name-only` between the merge base and the car). Drop the car that has the most of those issues; on a tie the one later in the order. Keep up to 10 lines `file:line severity: message`. If no car can be blamed: `not-ready` with the gate's own reason. A gate that is pending, missing or in error is `not-ready`, never a reason to drop a car.
7. A checks run that did not finish is `not-ready`.

Write ledger lines: `train.built` (try, branch, sha, ids), `train.dropped` (id, why), `train.done` (outcome, reason, branch, sha, pull, pullUrl, ids, tries). When a train is rebuilt or the round makes a newer one, close the older open train pull request through `closePublished`, but only after the new one is open. Export `closeOldTrains(ctx, keepBranch)` that closes the train pull requests this run opened, found in the ledger, except the one to keep. Never touch any other pull request. Remember in memory (`openMemory` file given as `ctx.runDir/../memory.jsonl`, through a `memory` parameter): `solo` verdicts for stale cars by `solo:<baseSha>:<carSha>`, `pair` verdicts for hidden pairs. A car already known stale on this base is left out before step 1.

Tests in `test/board.test.ts` on real temp git repositories with the fake GitHub client (src/github/fake.ts; extend it if needed so that pushing is recorded and a function decides which test names fail for a commit by looking at the merged tree) and a gate stub: all good first time; a stale car; a hidden pair (one renames a function, the other calls the old name); a flaky first run; the gate blames one car; the gate is pending; checks never finish; stopping after each outside action and running again makes no second branch or pull request.
Keep each function short: SonarQube refuses functions with cognitive complexity above 15. Put attribution in `src/train/blame.ts` and the probe in `src/train/probe.ts`.

Work quickly: write the files, then run your checks and fix what fails.
