Read AGENTS.md, src/github/*.ts, src/context.ts, src/commands/repair.ts, src/cli.ts, src/train/publish.ts and test/mender.test.ts. The first real run found these faults. Fix each one and add a test.

1. Serious: `commands/repair.ts` calls `syncFork(config.queue, ...)`. That is the upstream repository, which we must never write to. GitHub refused it. It must be `config.repo`. The test passed because the fake accepts any repo.
   Make this impossible: `src/github/guard.ts` with `onlyWriteTo(github: GitHub, repo: string): GitHub`, which wraps a client so that every method that changes something (createPull, updatePull, updatePullBody, closePull, syncFork, and any other in the interface that is not a read) throws `First Train may only write to <repo>, not <other>.` before any request is made when the repo differs. List the read methods by name and treat every other method as a write, so that a new method is guarded by default. Compare names without case. `openContext` always returns the guarded client. `publishBranch` refuses a push to a `pushUrl` or repo other than `config.repo` the same way. `syncFork` must also never be called when `repo` and `queue` are the same.
   Make the fake GitHub client strict too: it knows which repos may be written to and throws on others.
2. `src/cli.ts` compares `process.argv[1]` with `import.meta.url`. Under `npx` and in `node_modules/.bin` argv[1] is a symbolic link, so the program would do nothing. Compare real paths (`realpathSync`). Test it by starting the built or source CLI through a symbolic link in a temp folder with `--help`.
3. A 403 answer hides GitHub's own words. The error message must hold the method, the path and GitHub's message, without the token.
4. test/mender.test.ts "stops the whole process group on timeout" gives the helper program 400 ms to start, which is too short on a busy machine. Give it 4000 ms and the test a longer limit.

Run `npm run check`. Work quickly.
