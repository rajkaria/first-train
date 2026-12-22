Read AGENTS.md, src/repair/repair-pair.ts, src/train/couple.ts, src/report/{sentences,markdown,html,facts*}.ts and their tests.

A clash that git cannot see (`hidden-pair`) was repaired by Tirion for the first time. Two small faults:

1. The commit message and the pull request say "Files:" with nothing after it, and `repair.done` has `files: []`, because the list holds only files with conflicts. For every repair the list is the files the repair changed compared with git's own merge. If there is none, leave the line out.
2. The report part "Clean in git, broken together" ends with "1784 was left out. 1648 is on the train." If the pair was repaired later in the same run, it says instead: "Tirion repaired it in packages/.../convertSchema.ts, and all checks and the quality gate pass: pull request 31." and, if the pair is on the current train, "Both are on the train." If the repair was refused, it says so in one sentence.

Finish with `npm run check` and `node dist/cli.js drill`. Work quickly.
