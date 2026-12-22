Read AGENTS.md, docs/DESIGN.md, src/ledger, src/train/board.ts, src/train/verify.ts, src/repair/repair-pair.ts, src/crew (agents, conductor, memory, and round and night if they are there), evidence/tirion/prompts/17-night.md (it names every ledger line the night writes) and src/cli.ts first. Another session is writing src/crew/round.ts, src/crew/night.ts and src/crew/checkpoint.ts: do not touch those.

The morning report. Everything in it comes from the ledger of a run, nothing else.

1. `src/report/facts.ts`: `readFacts(entries: Entry[], options: { queue: string; repo: string }): Facts` with, each with the `seq` of the ledger lines it came from:
   - started, ended, hours running, restarts, longest silence between two ledger lines, rounds, rounds with nothing new
   - queue numbers: open, read, ready, clashing pairs, cars that clash with at least one other
   - the train to merge now: branch, sha, pull request number and link, its cars with titles, checks passed with links, gate state and link
   - repairs: ids, titles, how (code kept both lists, or Tirion), files, attempts, proof links, branch, cost
   - rivals: pairs with verdict `same-fix`, with the cross-test sentence
   - left out: per pull request one reason in plain words
   - refused repairs of our own: which rule stopped them
   - checks run, pull requests opened and closed by us, model spend per role, tokens
   - every error the night survived
2. `src/report/markdown.ts`: `renderMarkdown(facts, words)`; `src/report/html.ts`: `renderHtml(facts, words)`: one file, no script needed to read it, no outside files, works in light and dark, readable on a phone, prints well. Order: headline; "N pull requests can land now" with one button to the train's pull request; the clash map before and after as an inline SVG (numbers on a circle, a line for a clash, lines of repaired pairs drawn differently; a text list next to it for people who cannot see it); repaired pairs; "Pick one" for rivals side by side; left out and why; what First Train itself got wrong; the numbers; how each number can be checked (the ledger line numbers). Look: a quiet railway departure board. A strong type scale, plenty of space, one accent colour, no gradients, no emoji, no card grid. Titles from strangers are escaped. Links to the queue's repo are fine here because this file is never sent to GitHub; the Markdown version has no upstream links and no `#123`, because people may paste it there.
   Words are plain: "Two pull requests were left at the platform." Each fact once.
3. `src/commands/report.ts`: `first-train report [run id] [--runs folder] [--html file] [--md file] [--open]`. The default is the newest run, and it writes `report.html` and `report.md` in the run's folder and prints the Markdown opening. With a model key it asks the Conductor for the opening words, else the template. The words are stored on the ledger as `report.words`, so the same report comes out next time.
4. `src/crew/round.ts` and night.ts will call `writeReport(ctx)`; export it from `src/report/write.ts`.

Tests in `test/report.test.ts`: a ledger built in the test with every case; every number in both outputs exists in the facts; a title with `<script>` and `](javascript:` is harmless in both; an empty night gives an honest report ("Nothing was ready to leave"); an unfinished run says it is still running.

Functions under cognitive complexity 15, files under about 250 lines. Run your tests and `npx tsc --noEmit`. Work quickly.
