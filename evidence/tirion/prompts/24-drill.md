Read AGENTS.md, docs/DESIGN.md, src/crew/{night,round,checkpoint}.ts, src/context.ts, src/ledger, src/github/fake.ts, src/cli.ts, test/night-support.ts and test/night.test.ts.

Build `first-train drill`: a restart test that anybody can run offline, with no key, no account and no setup, in under two minutes. It proves one claim: "pull the plug at any moment, start again, and nothing is done twice."

**What it does** (`src/drill/`, small files):
1. Makes a temp folder with a real little git repository: a base and six pull requests. Two are fine alone, two clash in CHANGELOG.md, two clash in one source file.
2. Plays GitHub, the checks and SonarQube from a file on disk (`world.json`, written with write-to-temp, fsync and rename), so the outside world keeps living when the process is killed. The world counts every effect it receives: branch pushes, pull requests opened, comments, merges. Pushes are real git pushes to a bare repository in the temp folder. The file edit of the code clash is a scripted stand-in for Tirion, the answers of the agents are scripted. SAY SO in the output, on the second line: "Offline: GitHub, the checks, SonarQube and the models are stand-ins. Git, the ledger, the workflow and the restarts are the real code."
3. First runs the round once without a kill, in its own world, as the control. Notes the final tree of the train branch and the effect counts.
4. Then runs it again in a fresh world in a CHILD PROCESS (`process.execPath` with a hidden entry file `dist/drill/child.js`, through src/util/run.ts or spawn with a list of arguments, never a shell). The parent kills the child with SIGKILL at points spread over the round: right after each workflow checkpoint, and between an outside effect and its ledger line (the hardest moment: the world has the effect and the ledger does not know). A hook in the child stops at a named point, reports it on stdout and waits for the kill. After each kill a new child starts on the same run folder. At least 8 kills, each at another point, then one run to the end.
5. Compares with the control: the train branch has the same tree, no branch was pushed twice with the same commit, no second pull request for one branch, no model question that already had a recorded answer was asked again except the one interrupted, the ledger has no torn or repeated effect lines.
6. Prints a table with one line for each kill: the point, "killed", "resumed at <step>", effects so far. Then the comparison, line by line, with "ok" or "NOT OK", then one line of verdict. Exit code 0 only if every line is ok, else 1. `--keep` keeps the temp folder and prints its path, `--json` prints the result as JSON. Otherwise the temp folder is removed. Ctrl+C cleans up and stops the child.

If a kill shows a real fault in the product code, fix the product code, not the drill. Never relax a comparison so that it passes.

Works on Node 22.18 and 24, on macOS and Linux. No network. No git identity needed (set it with env for the drill's own commits). The user's git config must not matter (`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`).

Move what the tests and the drill both need out of test/night-support.ts into src/drill, and let the tests import it. No copied code.

Tests: the drill runs green; with a deliberately broken effect store (injected option in the module, not a CLI option) the drill reports NOT OK and exits 1, so we know that it can fail. Add `drill` to the help text and to docs/DESIGN.md. Add a step to .github/workflows/ci.yml after the check: `node dist/cli.js drill`.

Functions under cognitive complexity 15, files under about 250 lines. Finish with `npm run check` and `node dist/cli.js drill`, and put the drill's full output in your final answer. Work quickly: code first, then tests.
