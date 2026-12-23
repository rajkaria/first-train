# No train can land now. The night did not find a set that passed its checks.

1 pair needs your decision. SonarQube kept 7139 out: 7139 does not pass the quality gate by itself: 4.7% of its new lines are copies, the limit is 3%.

No train is ready. The night did not find a set that passed its checks.

## You decide

### 7139 fix: handle web Response in auto HEAD route and 7362 fix: drop content headers on HEAD routes for 1xx and 204 responses

7139 does not pass the quality gate by itself: 4.7% of the new lines are copies, the limit is 3%.

Ask the author of 7139 to remove the copied lines, or accept them yourself.

## What was repaired

No pair was repaired.

## Clash map

33 pairs clash. 34 of 82 ready pull requests are in at least one.
Legend: circles show on the train, needs a person, left out, waiting. Lines show clash, code can join the lists, repaired, or fails only when tested together.

<details><summary>All 33 clashing pairs</summary>

- 7108 and 7168: fastify.js, lib/server.js and 1 more
- 7108 and 7395: fastify.js, test/close.test.js
- 7108 and 7448: test/close.test.js
- 7139 and 7362: lib/head-route.js
- 7168 and 7395: fastify.js, test/close.test.js
- 7168 and 7424: fastify.js
- 7168 and 7448: test/close.test.js
- 7219 and 7284: docs/Reference/TypeScript.md
- 7219 and 7409: lib/hooks.js
- 7219 and 7424: docs/Reference/Hooks.md, lib/hooks.js
- 7307 and 7391: lib/route.js
- 7307 and 7438: lib/route.js, test/route-prefix.test.js
- 7321 and 7432: lib/reply.js
- 7326 and 7440: lib/reply.js
- 7329 and 7330: lib/schemas.js, test/schema-feature.test.js
- 7377 and 7385: lib/hooks.js
- 7377 and 7439: lib/reply.js, lib/symbols.js
- 7377 and 7440: lib/reply.js, lib/symbols.js
- 7385 and 7418: lib/handle-request.js
- 7385 and 7425: lib/content-type-parser.js
- 7389 and 7450: test/schema-serialization.test.js
- 7391 and 7438: lib/route.js
- 7395 and 7424: fastify.js
- 7395 and 7448: test/close.test.js
- 7399 and 7400: lib/reply.js, test/internals/reply.test.js
- 7409 and 7424: lib/hooks.js
- 7411 and 7418: test/diagnostics-channel/error-status.test.js
- 7411 and 7453: lib/error-status.js, test/diagnostics-channel/error-status.test.js
- 7412 and 7450: test/schema-validation.test.js
- 7414 and 7435: lib/route.js
- 7414 and 7461: lib/route.js
- 7418 and 7453: lib/handle-request.js, lib/wrap-thenable.js and 1 more
- 7439 and 7440: lib/reply.js, lib/symbols.js and 1 more
</details>

## Left out

19 pull requests were left out.

<details open><summary>Quality gate: 1</summary>

- 7139: fix: handle web Response in auto HEAD route. 7139 does not pass the quality gate by itself: 4.7% of the new lines are copies, the limit is 3%.
</details>

<details><summary>Clashes with main: 9</summary>

- 7092: fix: stop the hook chain as soon as an async hook has replied
- 7109: fix: re-escape quoted-pairs in ContentType toString
- 7179: fix: select response serializer from content-type set on reply.raw
- 7263: docs: add fastify-multichain-address to Ecosystem.md
- 7264: fix: resolve response $ref to a Response object with content
- 7293: fix: use nullish coalescing for keepAliveTimeout to allow 0
- 7304: fix(server): stop the localhost DNS lookup callback when close() has started
- 7386: fix: Fail closed when a reply status code has no response schema
- 7416: fix(schema): fail closed on a boolean false response schema
</details>

<details><summary>Checks failed: 6</summary>

- 7255: fix: run request lifecycle and logging for router-level errors
- 7296: fix(reply): handle errors when completing a deferred onSend or preSerialization
- 7353: fix: keep handlerTimeout armed when the request body is fully read
- 7406: fix: stop the request when a hook synchronously throws a nullish value
- 7408: docs(reply): clarify behavior after premature response close
- 7428: fix(decorators): ignore constructor properties in dependency checks
</details>

<details><summary>No checks: 2</summary>

- 6359: docs(contributing): improve policy, regulate AI usage
- 7207: perf: optimize ContentType parsing and ContentTypeParser hot-path dispatch
</details>

<details><summary>Draft: 1</summary>

- 7130: ci: enable trusted publishing releases
</details>

## What went wrong

- Repair of 7108 and 7168, attempt 1, was refused: test/close.test.js \> test reaps a connection of a secondary binding once it becomes idle after close() was called.
- The run reported an error: ENOTEMPTY: directory not empty, rmdir '/var/folders/h2/6sglbb193fj0pnyn081\_v2cm0000gn/T/first-train-tirion-home-kBgzzu/telemetry'.
- A round failed: ENOTEMPTY: directory not empty, rmdir '/var/folders/h2/6sglbb193fj0pnyn081\_v2cm0000gn/T/first-train-tirion-home-kBgzzu/telemetry'.
- The run reported an error: push to first-train/23dada315c5c failed: git -c core.hooksPath=/dev/null -c gc.auto=0 -c maintenance.auto=false -C /Users/rajkaria/.cache/first-train/fastify\_\_fastify.git push https://github.com/rajkaria/fastify.git 00e475d51e4ee094c426dd4820b30bf6a884d6bc:refs/heads/first-train/23dada315c5c exited with code 1: To https://github.com/rajkaria/fastify.git  ! \[remote rejected\]   00e475d51e4ee094c426dd4820b30bf6a884d6bc -\> first-train/23dada315c5c (refusing to allow a Personal Access Token to create or update workflow \`.github/workflows/http3-example.yml\` without \`workflow\` scope) error: failed to push some refs to 'https://github.com/rajkaria/fastify.git' . Check the repository access and run again.
- A round failed: push to first-train/23dada315c5c failed: git -c core.hooksPath=/dev/null -c gc.auto=0 -c maintenance.auto=false -C /Users/rajkaria/.cache/first-train/fastify\_\_fastify.git push https://github.com/rajkaria/fastify.git 00e475d51e4ee094c426dd4820b30bf6a884d6bc:refs/heads/first-train/23dada315c5c exited with code 1: To https://github.com/rajkaria/fastify.git  ! \[remote rejected\]   00e475d51e4ee094c426dd4820b30bf6a884d6bc -\> first-train/23dada315c5c (refusing to allow a Personal Access Token to create or update workflow \`.github/workflows/http3-example.yml\` without \`workflow\` scope) error: failed to push some refs to 'https://github.com/rajkaria/fastify.git' . Check the repository access and run again.
- The run reported an error: push to first-train/23dada315c5c failed: git -c core.hooksPath=/dev/null -c gc.auto=0 -c maintenance.auto=false -C /Users/rajkaria/.cache/first-train/fastify\_\_fastify.git push https://github.com/rajkaria/fastify.git 00e475d51e4ee094c426dd4820b30bf6a884d6bc:refs/heads/first-train/23dada315c5c exited with code 1: To https://github.com/rajkaria/fastify.git  ! \[remote rejected\]   00e475d51e4ee094c426dd4820b30bf6a884d6bc -\> first-train/23dada315c5c (refusing to allow a Personal Access Token to create or update workflow \`.github/workflows/http3-example.yml\` without \`workflow\` scope) error: failed to push some refs to 'https://github.com/rajkaria/fastify.git' . Check the repository access and run again.
- A round failed: push to first-train/23dada315c5c failed: git -c core.hooksPath=/dev/null -c gc.auto=0 -c maintenance.auto=false -C /Users/rajkaria/.cache/first-train/fastify\_\_fastify.git push https://github.com/rajkaria/fastify.git 00e475d51e4ee094c426dd4820b30bf6a884d6bc:refs/heads/first-train/23dada315c5c exited with code 1: To https://github.com/rajkaria/fastify.git  ! \[remote rejected\]   00e475d51e4ee094c426dd4820b30bf6a884d6bc -\> first-train/23dada315c5c (refusing to allow a Personal Access Token to create or update workflow \`.github/workflows/http3-example.yml\` without \`workflow\` scope) error: failed to push some refs to 'https://github.com/rajkaria/fastify.git' . Check the repository access and run again.
- The run reported an error: push to first-train/23dada315c5c failed: git -c core.hooksPath=/dev/null -c gc.auto=0 -c maintenance.auto=false -C /Users/rajkaria/.cache/first-train/fastify\_\_fastify.git push https://github.com/rajkaria/fastify.git 00e475d51e4ee094c426dd4820b30bf6a884d6bc:refs/heads/first-train/23dada315c5c exited with code 1: To https://github.com/rajkaria/fastify.git  ! \[remote rejected\]   00e475d51e4ee094c426dd4820b30bf6a884d6bc -\> first-train/23dada315c5c (refusing to allow a Personal Access Token to create or update workflow \`.github/workflows/http3-example.yml\` without \`workflow\` scope) error: failed to push some refs to 'https://github.com/rajkaria/fastify.git' . Check the repository access and run again.
- A round failed: push to first-train/23dada315c5c failed: git -c core.hooksPath=/dev/null -c gc.auto=0 -c maintenance.auto=false -C /Users/rajkaria/.cache/first-train/fastify\_\_fastify.git push https://github.com/rajkaria/fastify.git 00e475d51e4ee094c426dd4820b30bf6a884d6bc:refs/heads/first-train/23dada315c5c exited with code 1: To https://github.com/rajkaria/fastify.git  ! \[remote rejected\]   00e475d51e4ee094c426dd4820b30bf6a884d6bc -\> first-train/23dada315c5c (refusing to allow a Personal Access Token to create or update workflow \`.github/workflows/http3-example.yml\` without \`workflow\` scope) error: failed to push some refs to 'https://github.com/rajkaria/fastify.git' . Check the repository access and run again.

## The numbers

- **Started:** 2026-12-23 03:48:02 UTC
- **Ended:** 2026-12-23 04:17:56 UTC
- **Hours running:** 0.5 hours
- **Gaps:** 0 gaps, 0 seconds in all.
- **Rounds:** 0 (0 with nothing new)
- **Restarts:** 0
- **Checks run:** 5
- **Earlier results used again:** 0
- **Pull requests:** 2 opened, 0 closed
- **Questions to models:** 4
- **Cost by role:** Total $0.4438. tirion $0.4392, detective $0.003, dispatcher $0.0016.
- **Longest silence:** 294.513 seconds

Every number here comes from ledger.jsonl (run 2026-12-23-fastify).
