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
