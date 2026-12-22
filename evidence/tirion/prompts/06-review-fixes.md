A review of the first tasks found these. Read AGENTS.md and the files named, then fix each one with a test that fails before the fix.

1. `src/github/http.ts` `updatePullBody` sends the text itself as the JSON body. It must send `{ "body": text }`.
2. `src/util/text.ts` `quietForGitHub` misses `@name` after characters such as `[`, `"`, `,`, `>` or `*`. Remove the `@` whenever the character before it is not a letter, digit, `_`, `.`, `-` or `/`. Team names `@org/team` too. Also handle `http://www.github.com` and `GH-12` (becomes `12`).
3. `src/ledger/ledger.ts`:
   - `lastGoodEnd` counts characters but `truncateSync` wants bytes. A ledger with an accent or an emoji in it is cut in the wrong place. Work on bytes.
   - Keys are only hidden when the whole string is the key. Replace the key inside a longer string and keep the rest. The `sk-` pattern must not match in the middle of a word such as `task-...`.
   - `entries()` reads and parses the whole file on every call. Keep the entries in memory after opening and append on write. Only this process writes, the lock makes sure of that.
4. `src/github/http-transport.ts`: a request has no time limit. Give each try 60 seconds with `AbortSignal.timeout`, retried like a network error. A GraphQL answer with status 200 and an error of type `RATE_LIMITED` is retried like a rate limit.
5. Speed. `scan` of a queue with 59 pull requests takes 2 minutes 38 seconds because each of 1711 pairs starts three git processes. Add to `src/git/merge.ts`:
   `testMerges(repo, pairs: readonly { ours: string; theirs: string }[]): Promise<MergeResult[]>`, which feeds all pairs to one `git merge-tree --write-tree --name-only -z --no-messages --stdin` process and reads the answers in order. Read `git help merge-tree` for the exact output format with `-z --stdin` (each answer starts with a status), and check it on a real repo with clean and clashing pairs mixed, and with clashing file names that have spaces. Every sha must be 40 hex characters, checked before the call. If the number of answers differs from the number of pairs, or git exits with an error, throw. `mapClashes` uses it in chunks of 200 pairs, with up to `concurrency` (default 4) chunks at once, and still calls `onProgress`. Add a test that compares `testMerges` with `testMerge` on the same pairs.
6. `src/report/scan-text.ts`: when more than 15 lines are left out it says `... and 23 more.` Make it `23 more clash too. Use --json to see all of them.`

Finish by running `npm run check`. It must pass. Never weaken a test. Work quickly.
