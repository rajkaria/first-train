# Real runs

## 2026-12-23-valibot

One unattended night on our fork of a public library. It ran from 01:30 to 08:15 India time on 23 December 2026: 6.75 hours, one start, no restarts, no gaps. It was set to end at 08:30. The crew starts nothing new in the last 15 minutes, so it stopped at 08:15.

| File | What it is |
|---|---|
| `ledger.jsonl` | The log. Every line as it was written during the night |
| `report.md`, `report.html` | The morning report as the night left it |
| `console.txt` | What the terminal showed |
| `sessions/` | Every Tirion repair session, compressed |
| `corrected/` | The report made again from the same log on the morning of 23 December, after we fixed the mistakes below |

Nothing in the files of the night was changed. `ledger.jsonl` has the SHA-256 `8df75905166efe4f19f54693d33384116021a55e382318c7152f0e8f72ce94f3`. The internal file `checkpoint.json` is not here: it only holds the state for a restart.

### What the morning report got wrong

The log is right. The report made from it had three mistakes:

- It says SonarQube kept 9 pull requests out. The log shows 6: 1520, 1714, 1799, 1819, 1829 and 1864. When a repair of two pull requests failed the gate, the report blamed both, so 1648, 1741, 1838 and 1855 were named too, and 1714 was not in the list of left out pull requests.
- It asks for 11 decisions. The true number is 10. The other one was about 1651, which was not ready any more since the fourth look at the queue.
- It does not say why three repaired pairs are not on the last train.

The corrected report still leaves out two things that we found later, after the fastify run: 1741 also failed the types check by itself, and the Dispatcher gave no answer three times. The code says both now.

### What the night showed that we had to fix

Pull request 1614 was on the train, and it changes a workflow file (`.github/workflows/publish.yml`). Our design says such pull requests never board, because a pushed branch can start its own workflows. The code did not follow the design. No harm was done: GitHub shows only our own checks workflow for the whole night, 99 runs, and the fork has no secrets. Since version 0.1.1 they are left out, and a second guard refuses the push. With that rule the last train would have had 42 pull requests, not 43.

## 2026-12-23-fastify-stopped

The first run on a second project, from 09:18 to 09:47. It left no train and we stopped it. This is how we found the fault above: a pull request with a new workflow file was on the train, and GitHub refused the push every time. It also showed that two repairs had run out of time without saying so, and that a temp folder that could not be deleted ended a round. All three are fixed in 0.1.1. The files are as the run left them.

## 2026-12-22-rehearsal-1 and 2026-12-22-rehearsal-3

Two rehearsals on the evening before the night, on the same fork, with the real agents, GitHub and SonarQube. We killed the crew with `kill -9` four times and started it again. These are the logs only, as they were written. They are not part of the 6.75 hours.

A killed process cannot write that it was killed. In the log you see a line, then a new `night.start` with `"restart":true`, and no `night.stopped` between them. Times are UTC.

| Log | Last line before | Start again | What the crew was doing | What it did after |
|---|---|---|---|---|
| rehearsal-1 | 7, 15:17:50 | 8, 15:18:04 | Tirion had just started a repair | Started that repair again |
| rehearsal-1 | 28, 15:24:20 | 29, 15:24:29 | Opening a pull request on GitHub, not yet written down | Found the pull request (`"found":true`) and did not open a second one |
| rehearsal-1 | 46, 15:33:34 | 47, 15:33:40 | Pushing a train branch, not yet written down | Found the branch (`"found":true`) and did not push it again |
| rehearsal-3 | 144, 17:28:07 | 145, 17:28:15 | Tirion had just started the repair of 1648 and 1784 | Started that repair again and finished it |

A repair that was cut off starts from its beginning. No action that was written down as done was done again: no `effect.done` key is in a log twice.

Both rehearsals ended before their set time. The first was stopped by a signal. The log of the third has no end line.

SHA-256 of the logs: `62896ee9954ceac20e514eac051ef5cea8021cfde72e66b638066f26a821872d` (rehearsal-1) and `e6f53087a988f20c68b4d9a76eaf37e948106f48f8c01783f3b454e4c477092b` (rehearsal-3).

## 2026-12-23-fastify-2

The second run on fastify, with 0.1.1. It started at 10:09 India time on 23 December. We stopped it at 10:24 because the disk of the laptop was full, and started it again at 11:17. It ended at 12:52. It is a daytime run with one restart, not an unattended night.

| File | What it is |
|---|---|
| `ledger.jsonl` | The log of both parts, in one file |
| `report.md`, `report.html` | The report as the run left it |
| `console-1.txt`, `console-2.txt` | What the terminal showed before the stop and after the restart |
| `sessions/` | All 9 Tirion repair sessions, compressed |
| `corrected/` | The report made again from the same log on the afternoon of 23 December, after we fixed the mistakes below |

Nothing in the files of the run was changed. `ledger.jsonl` has the SHA-256 `bafe61a099a606b9fbf2a8b10455d2698f34e87273ff38d540d5a272c7b2c81e`.

The last train has 41 pull requests of the 82 that were ready. Unit tests, types, lint and SonarQube all passed. It is pull request 19 on our fork. The run cost $0.71.

Eight trains were built. Four were ready and four failed:

| Fork pull request | Pull requests on the train | Result |
|---|---|---|
| 5 | 41 | Failed: unit tests, and 9.9% copied lines where SonarQube allows 3% |
| 6 | 40 | Failed: unit tests, and 6.2% copied lines |
| 7 | 39 | Failed: 6.6% copied lines |
| 8 | 37 | Ready |
| 11 | 40 | Ready |
| 15 | 41 | Ready |
| 18 | 43 | Failed: unit tests |
| 19 | 41 | Ready, the last train |

Tirion worked on 9 clashes. It repaired 6. In the other 3, one of the two pull requests does not pass SonarQube by itself. Only 2 of the 6 repairs are on the last train: 7108 with 7395, and 7411 with 7453.

7275 and 7389 merge without a conflict and pass their tests alone. Together they fail 8 tests. Each one adds an error code and changes the expected number of errors from 97 to 98. Together there are 99.

After the restart the run went on from its last saved step. No finished push or pull request was done a second time: the log has 102 outside actions, each with its own key.

### What the report got wrong

The log is right. The report made from it had four mistakes. The code is fixed, and `corrected/` shows the result:

- It says nothing went wrong and that there were no gaps. The run was stopped for 53 minutes, and its 2.71 hours include that time. The Dispatcher also gave no answer in 90 seconds, twice.
- It says 7275 and 7389 make the same fix and asks for one of them to be closed. They are different changes. A person can keep both and correct the expected number of errors.
- It says 7450 did not fit on the train. The log shows it was left out with 7389, because the two together clash with 7275.
- It says 7219 clashes with 7284. That is true, but it does not say that 7219 also fails a logger test by itself.
