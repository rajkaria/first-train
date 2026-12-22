Fix these findings. Do not silence a rule. `npm run check` at the end. Work quickly.

1. S4036: `src/repair/launch.ts` and `src/repair/orphans.ts` start `ps` through PATH. Use `/bin/ps` (it exists on macOS and Linux). Look through src for any other program started by a bare name that is a system tool and not git, gh or tirion.
2. S8786, slow regular expressions: `src/report/facts-decisions.ts` (four, near lines 22 to 31) and `src/report/format.ts` (near line 86). Use simple string functions. A test with 100,000 characters each finishes in under 100 ms.
3. Go through every regular expression in src that is used on text from outside (titles, diffs, answers of models, log lines) and has two neighbouring repeats that can match the same characters, such as `\s*...\s*`, `.*...`, `[^x]*...x`. Rewrite those the same way, so that the next analysis finds none.
