Read AGENTS.md, evidence/tirion/prompts/40-true-morning.md and 41-finish-true-morning.md. The work of both is in the tree, not committed (`git diff -- src test`). One test fails: test/report.test.ts "renders the one-round fixture in the new order and compares every number", because "Clashes with main: 26" changed and pull requests such as 1854 now read "It did not fit on this train" in a round where no train could land.

Decide what is true for that ledger and fix src: every pull request that is not ready keeps its own reason (clash with main, draft, checks failed), and when no train can land at all, ready pull requests are not listed one by one with "It did not fit on this train". Do not change expected numbers unless the old one was false; say which and why.

Then read the whole diff of src once more and make it simpler where it repeats itself. Finish with `npm run check`. Print little output.
