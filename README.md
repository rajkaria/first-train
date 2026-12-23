# First Train

**Every pull request passed. Together they clash.**

First Train is a night crew for maintainers. It works out which open pull requests can land together, repairs the ones that clash, and leaves one checked branch to merge in the morning. It never merges. You do.

```bash
npx first-train scan owner/repo
```

`scan` only reads. It test-merges every ready pair of open pull requests with git and tells you which ones cannot land together. It runs none of their code. It needs Node 22.18 or later, git, and a GitHub login (`gh auth login`, or `GITHUB_TOKEN`).

## What a night looks like

1. **Look.** Read the queue. Leave out drafts, red ones and those that clash with main. Test-merge all the others in pairs.
2. **Plan.** The Dispatcher agent proposes the order and which clashes to repair. Code checks the proposal.
3. **Mend.** The Detective agent looks at each clash first. Neighbours get repaired by Tirion. Two people with the same fix, or with opposite wishes, go to you.
4. **Board.** Merge commits, one for each pull request, authors kept. The project's checks and the SonarQube quality gate must pass for that exact commit. If not, the car that caused it is left out and the train is built again.
5. **Note.** A report: what you can merge, what you must decide, what went wrong.

Then it waits for the queue to change and does it again, until the time you set.

When two pull requests fix the same thing, it runs the tests of each against the code of the other and shows you the result. It does not choose.

## Try the restart yourself

```bash
npx first-train drill
```

The drill runs one round on a small built-in repo and kills the process nine times, also in the worst moment: after an action happened and before it was written down. Then it compares the result with a run that was never killed. It works offline, with no key and no account. GitHub, the checks, SonarQube and the models are stand-ins there. Git, the ledger, the workflow and the restarts are the real code.

## Set it up for your repo

You need: write access, a DeepSeek key, [Tirion](https://github.com/tirioncode/tirion) on the machine that runs the crew, and a SonarQube Cloud project (optional, but then there is no quality gate).

```bash
npx first-train init owner/repo
```

`init` writes `first-train.config.json` and `.github/workflows/first-train-checks.yml`. Read both, set the commands that check your project, commit them to the main branch.

```bash
export DEEPSEEK_API_KEY=...   # for Tirion and the agents
export SONAR_TOKEN=...        # to read the quality gate
npx first-train ride          # one round
npx first-train night --until 08:30
```

| Command | What it does | Changes anything? |
|---|---|---|
| `scan owner/repo` | Maps every clash in the open queue | No |
| `drill` | Offline restart test | No |
| `init` | Writes the config and the checks workflow | Two local files |
| `repair 12 34` | Repairs one clash and proves it | A branch and a draft pull request |
| `ride` | One round | Branches and pull requests |
| `night --until 08:30` | Rounds until the time you set. Start it again after a crash and it carries on | Same |
| `report` | Writes the report again from the ledger | A local file |

You can also work on a fork and read the queue of the original: set `repo` to the fork and `queue` to the original. First Train then writes only to the fork. We did that for the night below.

## What it never does

- merge into your main branch
- push to a contributor's branch, or comment on their pull request
- run code from a pull request on the machine that holds your keys. It runs in GitHub Actions, in a workflow without secrets
- board a pull request that changes anything in `.github/`. A pushed branch can start its own workflows, so those are for a person
- skip, delete or weaken a test. A repair that loses a test line of either side is refused
- lower the quality gate
- choose between two people's fixes

Every write goes through one guard that refuses any repository except the one in your config.

## What to know before you use it

- The code of both pull requests in a clash is sent to the model provider (DeepSeek). Do not use it on code that may not leave your company.
- List files such as changelogs are joined by code, without a model. Everything else is repaired by Tirion.
- A green train is not proof that the combined behaviour is right. It is proof that both sides' tests pass together. Read the repair commits. They are separate for that reason.
- SonarQube Cloud's automatic analysis does not measure test coverage, so the gate does not check it.
- A model can be wrong. The Inspector, the tests and the gate stand between it and you, and each refusal is in the report.

## The night

On 23 December 2026 the crew ran from 01:30 to 08:15 India time on a fork of valibot, with nobody at the keyboard: 6.75 hours, one start, no gaps.

| | |
|---|---|
| Ready pull requests in the morning | 61 |
| On the last train, all checks and the SonarQube gate passed | 43 |
| Clashing pairs found by git | 63 |
| Pairs that merge cleanly and fail tests together | 3 |
| Pairs repaired by Tirion, checks and gate passed | 7 |
| Pull requests kept out by the SonarQube gate | 6 |
| Cost of the models | $0.68 |

The best find: 1648 and 1784 merge without a conflict and each one is green alone. Together they fail 4 tests. The crew found the two inside a train, proved it with three runs, and Tirion repaired it.

Most of the work was done by 03:15. After that the queue changed only now and then: the crew built more trains at 03:53 and between 05:31 and 06:35, and the rest is looking, seeing nothing new, and waiting. The morning report also had three mistakes, and one pull request on the train changed a workflow file, which our own rules do not allow. Both are fixed since. With the rule the train would have had 42. The log, the report as it was, and the list of its mistakes are in [runs](runs), unedited.

## How it is built

- **Agents:** three agents on [Omega](https://github.com/future-agi/omega) (Dispatcher, Detective, Conductor). Each round is an Omega workflow with a checkpoint after every step.
- **Repairs:** Tirion, started by Omega's command runner in an empty copy of the files, with no shell and no network tools of its own.
- **Quality:** SonarQube Cloud, read by the exact commit. No answer, an old answer or an error all count as "not passed".
- **Memory:** `ledger.jsonl` has a line before and after every outside action. After a crash the crew asks GitHub what happened before it acts again.

More in [docs/DESIGN.md](docs/DESIGN.md).

## Who wrote this

Tirion wrote the source and the tests, one task for each session. The prompts, results and session exports are in [evidence/tirion](evidence/tirion). Claude Code planned the work, wrote the prompts, reviewed the results, ran the tests, and wrote by hand: this README, the licence, `ci.yml`, `AGENTS.md`, the config files, the first version of `docs/DESIGN.md` and of `src/types.ts`, `scripts/tirion-task.mjs`, the build order and file list in `package.json`, one merge in `src/report/view.ts`, one sort order in `src/crew/budget.ts` and one `trimEnd` in `src/util/text.ts`. DeepSeek is the model behind Tirion and the Omega agents.

Built for the WeMakeDevs Night Shift hackathon, December 2026.

## Licence

MIT
