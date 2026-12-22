# Working on First Train

Read `docs/DESIGN.md` first. It is the contract between the modules.

- TypeScript, ES modules, Node 22.18 or later. Imports of local files end in `.js`.
- Runtime dependencies: only `@future-agi/omega-core`. Do not add another.
- Never run a program through a shell. Use `run()` from `src/util/run.ts` with an argument list.
- Tests use vitest and live in `test/`. Git behaviour is tested on real repositories made in a temp folder, not on mocks.
- Write short functions with plain names. Comment only what the code cannot say.
- User-facing text: plain words, short sentences, no exclamation marks, no dashes used as pauses.
- Errors say what happened and what to do next.
- Never weaken, skip or delete a test to make it pass.
