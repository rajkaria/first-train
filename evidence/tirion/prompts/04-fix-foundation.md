The first three tasks were cut off by a lost network connection. Their prompts are evidence/tirion/prompts/01-foundation.md, 02-github.md and 03-ledger.md. All three are in this repo now and nobody else is editing.

Finish them: compare the prompts with what exists, write what is missing (test/effects.test.ts and test/ledger.test.ts most likely), and make `npm run typecheck`, `npx vitest run` and `npm run build` all pass. Fix the cause, never weaken a test. Tests must not depend on the network or on tokens in the environment.

src/github/http.ts is too long. Split it into two or three files by subject, without changing behaviour.

Work quickly.
