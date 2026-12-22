SonarQube Cloud analysed our main branch and the quality gate failed. Fix what it found. Fix the cause. Do not silence a rule, do not add NOSONAR, do not change any SonarQube setting. Line numbers may have moved, so search for the code.

- S2871 (bug) `src/commands/night.ts` in `sortValue`, and `src/crew/round-plan.ts` (or the files split from it) twice: `.sort()` without a compare function. The order must be the same on every computer, so compare with `<` and `>`, not with `localeCompare`. One small shared helper in `src/util/text.ts`. Look for every other `.sort()` without a compare function in src and fix those too.
- S4036 (vulnerability) `src/commands/night.ts` in `startCaffeinate`: the program is looked up in PATH. Use the absolute path `/usr/bin/caffeinate`.
- S8786 (slow regular expression) `src/train/publish.ts`, `src/commands/init.ts` (both parse a repo address: put one function in one shared place and use it twice, without a regular expression that backtracks) and `src/crew/ask.ts` (finding a fenced JSON block: use indexOf).
- S3923 (bug) `src/train/probe.ts` in `resultFromChecks`: both sides of a condition are the same.

Add a test for the repo address function (https, ssh, trailing slashes, `.git`, a very long line of slashes finishes in under 100 ms) and for finding fenced JSON. Finish with `npm run check`. Work quickly.
