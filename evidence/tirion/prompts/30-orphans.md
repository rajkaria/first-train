Read AGENTS.md, src/repair/mender.ts, src/repair/repair-pair.ts, src/crew/{night,night-lock,round-mend}.ts, src/commands/{ride,night,repair}.ts, src/report/sentences.ts, src/util/run.ts and their tests.

In the rehearsal the crew was killed with SIGKILL during a repair and started again. It carried on well, but the old Tirion process lived on without a parent for up to ten minutes: it costs money, and two repairs of the same pair ran at once. Fix it.

1. While a repair runs, `<runDir>/children/<pid>.json` holds pid, the start time of the process as `ps` or the system reports it, the temp folder it works in, and the pair id. Written right after the start, removed at the end. Omega's `CommandSubagentRunner` starts the process: if it does not give the pid, find our process by the temp folder in its command line or environment, or start Tirion through a small launcher file of our own (`dist/repair/launch.js`, no shell) that writes the file, forwards stdin, stdout, stderr, signals and exit code, and ends Tirion when its own parent is gone (check `process.ppid` every second). The launcher is the better way, because it also works when nobody starts the crew again. Choose the launcher unless you find a reason against it, and say the reason.
2. When a run starts on a folder that has children files (night, ride, repair), end each process that is still alive and really ours: the start time and the command must match, so a reused pid is never killed. First SIGTERM, after 5 seconds SIGKILL, the whole process group. Remove its temp folder if it is inside the system's temp folder and has our prefix. Write a `repair.orphan` ledger line with pid and pair.
3. A normal stop (Ctrl+C, SIGTERM, end time) also leaves no child behind.
4. In src/report/sentences.ts "Tirion repaired N clashes" must count only repairs made by Tirion (`how` tirion). Pairs joined by code count under `lists`.

Test with real processes: a stand-in program that sleeps, a parent killed with SIGKILL, and then no child is alive after 3 seconds. A reused pid with another start time is left alone. The time to run these tests stays under 20 seconds.

Functions under cognitive complexity 15. macOS and Linux. Finish with `npm run check` and `node dist/cli.js drill`. Work quickly: code first, then tests.
