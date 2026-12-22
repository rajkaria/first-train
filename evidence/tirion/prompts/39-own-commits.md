Read AGENTS.md, src/git/merge.ts, src/train/{couple,couple-lists,crosstest,probe,publish,board,verify,ask-again}.ts, src/repair/repair-pair.ts, src/crew/round-base.ts, src/context.ts, src/report/facts-counts.ts and their tests.

Commits and branch names come only from content, so a second run on the same queue makes the same commits. It then finds the branches and the test results of an earlier run and reports them as its own work: "Checks run: 21" although some ran hours before the run began. SonarQube also does not analyse a commit twice. Fix both:

1. Every commit First Train makes (coupling, repair, list join, cross test, probe, ask again) gets a last line in its message: `First-Train-Run: <run id>`. Every branch name that has a hash gets the run id in the hash. So a restart of the same run finds its own work, as now, and another run never does. The base branch `first-train/base-...` points at a commit of the project itself: there an earlier result may be used, see 2.
2. The report counts as "Checks run" only runs that began after the first `night.start` (or ride start) of this run. Earlier results that were used again are counted apart: "Earlier results used again: 1". Use the start time of the GitHub run, record it in `checks.done` as `startedAt` if it is not there yet. Old ledgers without it: count as now.
3. The run id is cleaned before it goes in a message: letters, digits, dot, dash and underscore only.

The drill must still show that a killed run and the control make the same tree, and that a restart makes nothing twice. Test: two runs with different ids on the same queue make different commits and branches and the same trees; the same id makes the same commits.

Finish with `npm run check` and `node dist/cli.js drill`. Work quickly: code first, then tests.
