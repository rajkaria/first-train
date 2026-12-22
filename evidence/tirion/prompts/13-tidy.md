Read AGENTS.md first. SonarQube fails the gate on main for two reasons. Fix both properly. Do not add exclusions, NOSONAR comments or settings, and do not remove or weaken any test.

Another session is working at the same time on src/repair/mender.ts, src/repair/repair-pair.ts, src/context.ts, src/train/verify.ts, src/train/publish.ts, src/queue/scan.ts, src/cli.ts and test/publish.test.ts. Do not touch those.

1. S4790 at src/repair/export.ts `blobOid`: it uses SHA-1 from node:crypto to work out a git blob id. Let git work it out instead, so SHA-256 repositories work too: `git hash-object --no-filters --stdin-paths` run once for all files that need it, never once per file. Paths can hold spaces, and a path with a newline must be handled safely (hash that one alone through `--stdin`). `--stdin-paths` reads paths from the disk, so mind the folder git runs in and never follow symbolic links. Keep the behaviour of the module the same. Remove the crypto import.

2. Copied blocks in tests (new duplicated lines 3.6 percent, the limit is 3). Make shared helpers in `test/helpers/` (for example `repo.ts` for temp repositories and commits, `pulls.ts` for building pull request values) and small local helpers, and use them in:
   - test/gate.test.ts lines 96-130
   - test/git.test.ts lines 9-115, and test/repair-export.test.ts lines 9-30 which is the same setup
   - test/map.test.ts lines 5-20 and test/repair-clash.test.ts lines 7-120
   - test/repair-listmerge.test.ts lines 5-45
   - test/locate.test.ts, test/crosstest.test.ts, test/memory.test.ts if they repeat the same setup
   Every test keeps its name and its assertions.

Run the tests you touched and `npx tsc --noEmit`. Work quickly.
