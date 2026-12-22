Read AGENTS.md, src/repair/export.ts, src/git/repo.ts, src/context.ts, test/repair-export.test.ts, test/repair-pair.test.ts and test/helpers/repo.ts.

First real run: `exportTree` fails with `fatal: this operation must be run in a work tree`. Our mirror (`openMirror`) is a bare repository, and `git checkout-index` needs a work tree. The tests passed because they use a normal repository.

1. Fix `exportTree` for bare repositories: give git the target folder as its work tree (`GIT_WORK_TREE` or `--work-tree` with a `core.bare=false` for that call) while the index stays a temporary file. Keep every safety setting that is there (no symbolic links, no filters, no attributes from outside).
2. Go through every other git call in src/repair, src/train and src/git and make sure it works in a bare repository (for example `hash-object`, `read-tree`, `update-index`, `write-tree`, `diff`, `show`).
3. Change the tests that use git for export, clash, pair repair, couple, board, crosstest and merge so that they run on a mirror made with `openMirror` from a local folder, as in real use. A helper in test/helpers/repo.ts should do it. All their assertions stay.

Run `npm run check`. Work quickly.
