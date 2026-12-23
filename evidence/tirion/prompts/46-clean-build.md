# Clean build

Read AGENTS.md, package.json, tsconfig.build.json and .github/workflows/ci.yml.

`npm run build` runs `tsc`, which never removes old output. When a source file is deleted, its compiled file stays in `dist` and is published. This happened: first-train 0.1.1 on npm holds `dist/repair/launch-job.js` and `dist/repair/launch-job.d.ts`, and `src/repair/launch-job.ts` no longer exists.

Make `npm run build` start from an empty `dist`.

- No new dependency. No shell command that works on only one system.
- Delete only the `dist` folder of this package, found from the place of the script, not from the current folder.
- A missing `dist` is not an error.

Add a test in `test/`: in a temp folder, a stale file in `dist` is gone after the clean step, and files outside `dist` are untouched. The test must not touch the real `dist`, because other tests run from it at the same time.

Do not change the version. Finish with `npm run check`.
