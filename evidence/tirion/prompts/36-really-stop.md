Read AGENTS.md, src/cli.ts, src/commands/{night,ride,repair}.ts, src/crew/{night,night-runtime,round,night-clock}.ts, src/ledger/ledger.ts, src/repair/orphans.ts and their tests.

Seen twice tonight: `night` got SIGTERM, wrote `night.stopped`, and the process lived on. The round it had started went on in the background, pushed a branch and wrote to the ledger after `night.stopped`. Two crews could then work at once.

1. After a stop nothing more is done or written. When the night, a ride or a repair ends by a signal, the ledger is closed for writing (a later `write` throws a clear error, and `effect` checks this before it acts), children are ended, the lock is released, and the process exits within 10 seconds, with code 130 for SIGINT and 143 for SIGTERM. Use `process.exit` in the command layer only, when all of that is done. This is safe because every action can be resumed. A second signal exits at once.
2. The end time is a hard limit. If a round still runs at `until`, the night ends in the same way: `night.done` with `stopped: "time"` and `unfinished: true`, exit code 0. Look how `until` is used inside the round now and keep the soft limits there.
3. After every end the report files are written (report.md, report.html), from the ledger, before the exit. They say plainly if a round was cut off.
4. A start on a run whose ledger ends with `night.stopped` continues it, as now.

Test with a real process: a stand-in world as in the drill, SIGTERM in the middle of a round, the process is gone in 10 seconds, the last ledger line is `night.stopped`, and a start afterwards finishes the round without doing anything twice. The same for an end time that comes in the middle of a round.

Functions under cognitive complexity 15. Finish with `npm run check` and `node dist/cli.js drill`. Work quickly: code first, then tests.
