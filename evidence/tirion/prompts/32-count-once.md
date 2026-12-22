Read AGENTS.md, src/repair/repair-pair.ts, src/crew/{budget,round-mend}.ts, src/report/{facts-counts,facts-repairs}.ts, src/queue/scan text in src/report/scan-text.ts and the tests.

In the rehearsal the crew was killed after a repair had ended and before the round's checkpoint. After the restart the repair was replayed from the ledger, as it should be, but `repair.attempt` and `repair.done` were written a second time with the same cost. So the budget and the report count the money twice.

1. A replayed attempt or end writes no second `repair.attempt`, `repair.refused` or `repair.done` line for the same pair, attempt and commits. Give these lines a `key` and check the ledger first, as the effects do.
2. `spendUsd` and the report count each key once, also for old ledgers that have the double lines (there the pair id with attempt number is the key).
3. The same for `train.built` with the same try, branch and commit, and for `checks.done` and `gate.done` with the same commit, pull request and state after a replay: the report counts them once.
4. The scan prints "1 clashes". Make it "1 clash".
5. The drill compares also: no two `repair.done` lines for one pair, and the total cost equals the control's.

Finish with `npm run check` and `node dist/cli.js drill`. Work quickly: code first, then tests.
