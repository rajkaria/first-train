SonarQube's quality gate fails on our main branch. Fix the cause of each finding. Never use NOSONAR, never exclude a file, never change the gate. Another session may be finishing src/train/couple.ts, publish.ts and body.ts: do not touch those.

- typescript:S2871 src/git/merge.ts, `.sort()` without a compare function. Look for the same thing everywhere in src/ and test/. File paths and shas must sort the same on every machine, so add `byText(a, b)` to src/util/text.ts (plain code unit comparison with `<` and `>`) and use it, also in place of `localeCompare` in src/repair/.
- typescript:S8786 src/github/http-transport.ts lines 32 and 175, regular expressions with super-linear run time. Use plain string code. Check the other regular expressions in src/ that read text from outside for the same problem.
- typescript:S6324 src/report/scan-text.ts lines 10 and 12, control characters in a regular expression. Write a small function that removes control characters and escape sequences by character code. src/git/repo.ts and others may have the same, look.
- javascript:S4036 scripts/tirion-task.mjs line 33, a program is started through PATH. Take the full path of tirion from the environment variable TIRION_BIN, or else `~/.local/bin/tirion`, check that it exists, and start that.

One more, from a review: `readGate` in src/sonar/gate.ts returns state `error` for the status `NONE`. SonarQube uses NONE before a result exists, so return `waiting`. waitForGate still ends in `error` at the timeout. Update the test for that.

Finish by running `npm run check`. Work quickly.
