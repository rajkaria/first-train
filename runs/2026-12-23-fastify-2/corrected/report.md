# 41 pull requests can land now.

2 pairs merge cleanly but fail tests together: 7275 with 7389 and 7275 with 7389+7450. 10 pairs need your decision. Tirion repaired 6 clashes: 7108 and 7395, 7168 and 7424, 7389 and 7450, 7414 and 7435, 7377 and 7440 and 7411 and 7453. SonarQube kept 6 pull requests out: 7139, 7321, 7332, 7361, 7385 and 7418.

**Review the train:** pull request 19, branch `first-train/12ba3783989a`

## On the train

- 7010 fix(types): allow pre-serialized reply payloads, mcollina (clean)
- 7032 fix: key the validation cache by httpPart, hktitof (clean)
- 7108 and 7395, repaired by Tirion:
  - fix: reap keep-alive connections that become idle after close(), samuelmbabhazi
  - fix: wait for in-flight onResponse hooks before running onClose, onlineopti
- 7115 fix: drop content-length when trailers force chunked encoding, Mounika2456 (clean)
- 7142 docs(reply): note stale content-encoding and content-length on a fetch Response, Mounika2456 (clean)
- 7177 docs: remove npm and Twitter links from team lists, Tony133 (clean)
- 7190 docs(ecosystem): add \@openreceive/fastify, OpenReceive (clean)
- 7193 docs: fix TypeScript reference where it disagrees with the Hooks reference and the code, vigohan95 (clean)
- 7239 fix(hooks): run onTimeout for HTTP/2 stream timeouts, mcollina (clean)
- 7240 docs(serverless): add Prisma Compute, ankur-arch (clean)
- 7244 docs(server): include FST\_ERR\_MAX\_PARAM\_LENGTH in frameworkErrors example, abdul-karim-mia (clean)
- 7254 docs: update stale references, fix dummy Wikipedia link, and point to…, Mohit-Gaur75 (clean)
- 7275 fix: use a separate error code for a non-function route errorHandler, MIbtehajNasar (clean)
- 7284 docs(typescript): use code searches for source links, buurosaaqi-dev (clean)
- 7290 fix(four-oh-four): forward URL-matching routerOptions to 404 router, mahdikarray (clean)
- 7292 fix: reject a pluginTimeout above the Node.js timer limit, hktitof (clean)
- 7291 fix(schema): handle null/undefined entries in content type maps, rdxrahul12 (clean)
- 7303 fix: stop routing a request when rewriteUrl does not return a string, Sami-Juhani (clean)
- 7307 fix(route): avoid a double slash for prefixTrailingSlash 'slash' unde…, josunghoon53 (clean)
- 7317 docs(ecosystem): list \@webdecoy/fastify, cport1 (clean)
- 7318 docs(request): fix validation function lookup examples, shashwatraajsingh (clean)
- 7319 docs: fix custom Knex and MySQL plugin examples, shashwatraajsingh (clean)
- 7330 fix(schema): reject null or undefined response schemas with FST\_ERR\_SCH\_SERIALIZATION\_BUILD, mayooreshmoodanwal (clean)
- 7326 fix(reply): watch the response once for every reply.then() call, MIbtehajNasar (clean)
- 7323 fix: handle non-object throws from custom validators, mcollina (clean)
- 7341 fix: invalidate ContentTypeParser cache on add and remove, fkalsasx (clean)
- 7342 fix: warn with FSTWRN004 when onRoute hook is added after routes, shiva-pvt (clean)
- 7355 docs(ecosystem): add \@apiprofiler/fastify, jul6art (clean)
- 7351 fix: reject requests when a custom validator returns false without errors, MIbtehajNasar (clean)
- 7352 fix: handlerTimeout must fire for requests with a body, wangentong50-cmyk (clean)
- 7362 fix: drop content headers on HEAD routes for 1xx and 204 responses, sevesiz (clean)
- 7376 fix: snapshot request socket address at request build time, mcollina (clean)
- 7382 docs: add fastify-nodecode to Ecosystem, ThomShark (clean)
- 7390 fix(reply): cancel a web stream sent with a bodyless status, HugeFanOfElon (clean)
- 7403 docs(ecosystem): add \@rapidoc/fastify, mrin9 (clean)
- 7400 fix(reply): send SharedArrayBuffer-backed TypedArrays as binary, xerxes0001 (clean)
- 7413 test(http2): destroy client before closing server in closed-response-payload, Otavio-Emanoel (clean)
- 7407 fix(types): add reusePort to listen options, nigrosimone (clean)
- 7411 and 7453, repaired by Tirion:
  - fix: treat a throwing statusCode or status getter as no status on a route error, MIbtehajNasar
  - fix: do not let error channel subscribers change the reply status, sevesiz
Checks: unit: passed, types: passed, lint: passed.
Quality gate: passed.

## Clean in git, broken together

7275 and 7389 merge without a conflict. Together they fail 8 tests that pass for each one alone.

Tests: test should expose 98 errors, test ensure name and codes of Errors are identical, test Ensure that all errors are in Errors.md TOC, test Ensure that non-existing errors are not in Errors.md TOC, test Ensure that all errors are in Errors.md documented and 3 more.

Checks: [7275](https://github.com/rajkaria/fastify/actions/runs/51264314302), [7389](https://github.com/rajkaria/fastify/actions/runs/51262798167), [7275 and 7389](https://github.com/rajkaria/fastify/actions/runs/51264551312).

7389 was left out. 7275 is on the train.

7275 and 7389+7450 merge without a conflict. Together they fail 8 tests that pass for each one alone.

Tests: test should expose 98 errors, test ensure name and codes of Errors are identical, test Ensure that all errors are in Errors.md TOC, test Ensure that non-existing errors are not in Errors.md TOC, test Ensure that all errors are in Errors.md documented and 3 more.

Checks: [7275](https://github.com/rajkaria/fastify/actions/runs/51264314302), [7389+7450](https://github.com/rajkaria/fastify/actions/runs/51273108652), [7275 and 7389+7450](https://github.com/rajkaria/fastify/actions/runs/51274649310).

7389+7450 was left out. 7275 is on the train.

## You decide

### 7377 fix(reply): handle stream error while an onSend hook is pending and 7385 fix: release a preParsing request payload stream that is not read

7385 does not pass the quality gate by itself: 10.7% of the new lines are copies, the limit is 3%.

Ask the author of 7385 to remove the copied lines, or accept them yourself.

### 7321 fix(reply): handle write, trailer, and abort errors in sendWebStream and 7432 fix: log a failed cancel of a web stream in sendWebStream

7321 does not pass the quality gate by itself: 7.0% of the new lines are copies, the limit is 3%.

Ask the author of 7321 to remove the copied lines, or accept them yourself.

### 7411 fix: treat a throwing statusCode or status getter as no status on a route error and 7418 fix: handle synchronous reply.send throws after async hooks

7418 does not pass the quality gate by itself: 11.3% of the new lines are copies, the limit is 3%.

Ask the author of 7418 to remove the copied lines, or accept them yourself.

### 7275 fix: use a separate error code for a non-function route errorHandler and 7389 feat!: fail closed when no response schema matches a 2xx status code

They merge without a conflict, each passes alone, and each fails tests of the other. They are not the same change.

Keep both and fix the tests that fail together, or pick one.

| | tests of 7275 | tests of 7389 |
|---|---|---|
| code of 7275 | passes | fails 5 |
| code of 7389 | fails 5 | passes |

### 7307 fix(route): avoid a double slash for prefixTrailingSlash 'slash' unde… or 7391 fix: register /prefix/ and not /prefix// with prefixTrailingSlash 'slash'

Both make the same fix: 7307 and 7391 both make the same route-building fix for prefixTrailingSlash 'slash' when the prefix already ends with a slash, and both add tests covering that behavior.

Pick one and close the other.

| | tests of 7307 | tests of 7391 |
|---|---|---|
| code of 7307 | passes | passes |
| code of 7391 | passes | passes |

### 7307 fix(route): avoid a double slash for prefixTrailingSlash 'slash' unde… or 7438 fix(route): normalize slash-only routes with trailing prefixes

Both make the same fix: 7307 and 7438 both change the prefixTrailingSlash 'slash' branch in lib/route.js to avoid adding a duplicate slash when the prefix already ends with '/', using the same path normalization expression.

Pick one and close the other.

| | tests of 7307 | tests of 7438 |
|---|---|---|
| code of 7307 | passes | passes |
| code of 7438 | passes | passes |

### 7326 fix(reply): watch the response once for every reply.then() call or 7440 fix(reply): reuse completion watcher for streaming thenables

Both make the same fix: 7326 and 7440 both change Reply.prototype.then so repeated calls share a single response-completion watcher instead of adding a new eos listener for each call, as shown by their new callback/promise caches and...

Pick one and close the other.

| | tests of 7326 | tests of 7440 |
|---|---|---|
| code of 7326 | passes | passes |
| code of 7440 | passes | passes |

### 7329 fix(schema): fail with FST\_ERR\_SCH\_SERIALIZATION\_BUILD on null/undefined response schema or 7330 fix(schema): reject null or undefined response schemas with FST\_ERR\_SCH\_SERIALIZATION\_BUILD

Both make the same fix: 7329 and 7330 both fix the same null/undefined response-schema bug by adding null guards in lib/schemas.js and rejecting such schemas during serialization setup, with matching test coverage in...

Pick one and close the other.

| | tests of 7329 | tests of 7330 |
|---|---|---|
| code of 7329 | passes | passes |
| code of 7330 | passes | passes |

### 7391 fix: register /prefix/ and not /prefix// with prefixTrailingSlash 'slash' or 7438 fix(route): normalize slash-only routes with trailing prefixes

Both make the same fix: 7391 and 7438 both make the same fix in lib/route.js: when a route path is '/' and the prefix already ends with '/', they pass an empty path to addNewRoute so a duplicate slash is not registered.

Pick one and close the other.

| | tests of 7391 | tests of 7438 |
|---|---|---|
| code of 7391 | passes | passes |
| code of 7438 | passes | passes |

### 7399 fix(reply): send views backed by SharedArrayBuffer as binary or 7400 fix(reply): send SharedArrayBuffer-backed TypedArrays as binary

Both make the same fix: 7399 and 7400 both replace the same ArrayBuffer-only check in lib/reply.js with \`ArrayBuffer.isView(payload) \|\| payload.buffer instanceof ArrayBuffer\`, so both make the identical change to the same line and each...

Pick one and close the other.

| | tests of 7399 | tests of 7400 |
|---|---|---|
| code of 7399 | passes | passes |
| code of 7400 | passes | passes |

## What was repaired

- 7108 and 7395. Tirion. Files: fastify.js, test/close.test.js. Attempts: 1. Cost: $0.1029. Proof: pull request 4.
- 7168 and 7424. Tirion. Files: fastify.js. Attempts: 1. Cost: $0.0493. Proof: pull request 9.
- 7389 and 7450. Tirion. Files: test/schema-serialization.test.js. Attempts: 1. Cost: $0.0482. Proof: pull request 12.
- 7414 and 7435. Tirion. Files: lib/route.js. Attempts: 1. Cost: $0.0312. Proof: pull request 13.
- 7377 and 7440. Tirion. Files: lib/reply.js, lib/symbols.js. Attempts: 1. Cost: $0.072. Proof: pull request 16.
- 7411 and 7453. Tirion. Files: lib/error-status.js, test/diagnostics-channel/error-status.test.js. Attempts: 1. Cost: $0.0467. Proof: pull request 17.

## The crew

The Dispatcher seated 7108+7395 and 7168+7424 together. They clash, so code left 7168+7424 out. The Dispatcher chose repair 7377+7439 as well as a pair that shares one of its pull requests, so code left it out.

## Clash map

33 pairs clash. 34 of 82 ready pull requests are in at least one. 2 pairs fail only when tested together.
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

59 pull requests were left out.

<details open><summary>Did not fit on this train: 22</summary>

- 7409: fix(hooks): reject nullish errors in onReady and preClose. It did not fit on this train.
- 7412: fix(validation): walk only subschema positions for header $ref checks. It did not fit on this train.
- 7414: fix(route): validate single async route hooks for done argument. It did not fit on this train.
- 7415: fix(route): do not mutate caller options.method array. It did not fit on this train.
- 7421: docs(serverless): document in-flight HTTP/1.1 shutdown check. It did not fit on this train.
- 7425: fix: answer 400 when a preParsing body stream fails or closes early. It did not fit on this train.
- 7426: docs: qualify serialization speedup claim. It did not fit on this train.
- 7430: fix(reply): drop content headers on a 204 without a payload. It did not fit on this train.
- 7435: fix: log errors thrown by onError and onTimeout hooks. It did not fit on this train.
- 7439: fix(reply): complete hooks after server-side stream failure. It did not fit on this train.
- 7442: fix(hooks): stop request when a hook throws nullish error. It did not fit on this train.
- 7443: docs: add Rolebook to community tools. It did not fit on this train.
- 7447: fix: bind content type parser function to Fastify instance. It did not fit on this train.
- 7449: fix(content-type-parser): do not mutate the options passed to addContentTypeParser. It did not fit on this train.
- 7451: perf: compute the plugin name for the async handler error only when it is thrown. It did not fit on this train.
- 7454: types: accept numeric HTTP status codes in reply serialization helpers. It did not fit on this train.
- 7455: fix(reply): release a payload sent after the reply was sent. It did not fit on this train.
- 7457: docs(ecosystem): add fastify-proxmint. It did not fit on this train.
- 7459: fix(request): parse the body with the content-type header as it is after the hooks. It did not fit on this train.
- 7461: fix: accept an async onRequestAbort hook without arguments. It did not fit on this train.
- 7463: fix: throw at startup when genReqId, rewriteUrl or childLoggerFactory is not a function. It did not fit on this train.
- 7465: fix: throw at startup when function options are not functions. It did not fit on this train.
</details>

<details open><summary>Quality gate: 6</summary>

- 7139: fix: handle web Response in auto HEAD route. 7139 does not pass the quality gate by itself: 4.7% of the new lines are copies, the limit is 3%.
- 7321: fix(reply): handle write, trailer, and abort errors in sendWebStream. 7321 does not pass the quality gate by itself: 7.0% of the new lines are copies, the limit is 3%.
- 7332: test(content-type-parser): cover rawBody chunk coalescing. 6.6% of the new lines are copies, the limit is 3%.
- 7361: fix: allow redefining request and reply decorators in a child context. 6.6% of the new lines are copies, the limit is 3%.
- 7385: fix: release a preParsing request payload stream that is not read. 7385 does not pass the quality gate by itself: 10.7% of the new lines are copies, the limit is 3%.
- 7418: fix: handle synchronous reply.send throws after async hooks. 7418 does not pass the quality gate by itself: 11.3% of the new lines are copies, the limit is 3%.
</details>

<details open><summary>Repaired pair left out: 5</summary>

- 7168: fix: await secondary server closure before completing shutdown. Repaired with 7424, but the repaired pair clashes with 7108 and 7395, which are on the train.
- 7377: fix(reply): handle stream error while an onSend hook is pending. Repaired with 7440, but the repaired pair clashes with 7326, which is on the train.
- 7424: fix: run all preClose hooks when one of them fails. Repaired with 7168, but the repaired pair clashes with 7108 and 7395, which are on the train.
- 7440: fix(reply): reuse completion watcher for streaming thenables. Repaired with 7377, but the repaired pair clashes with 7326, which is on the train.
- 7450: fix(schema): keep custom compilers in child contexts that call addSchema. Repaired with 7389, but the repaired pair fails 8 tests together with 7275, which is on the train.
</details>

<details open><summary>Waits for a decision: 5</summary>

- 7329: fix(schema): fail with FST\_ERR\_SCH\_SERIALIZATION\_BUILD on null/undefined response schema. It waits for a decision with 7330.
- 7391: fix: register /prefix/ and not /prefix// with prefixTrailingSlash 'slash'. It waits for a decision with 7307.
- 7399: fix(reply): send views backed by SharedArrayBuffer as binary. It waits for a decision with 7400.
- 7432: fix: log a failed cancel of a web stream in sendWebStream. It waits for a decision with 7321.
- 7438: fix(route): normalize slash-only routes with trailing prefixes. It waits for a decision with 7307.
</details>

<details open><summary>Checks failed together: 1</summary>

- 7389: feat!: fail closed when no response schema matches a 2xx status code. Fails 8 tests together with 7275.
</details>

<details open><summary>Clashes with the train: 1</summary>

- 7448: fix(server): do not open the server when close() runs before listen() completes. It clashes with 7108 and 7395 on the train.
</details>

<details open><summary>Fails on its own: 1</summary>

- 7219: feat!: pass the Fastify instance to all application hooks. It fails 1 test by itself.
</details>

<details><summary>Clashes with main: 8</summary>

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

<details><summary>Changes the workflows, a person must merge it: 1</summary>

- 7172: docs: add an HTTP/3 server-factory example
</details>

<details><summary>Draft: 1</summary>

- 7130: ci: enable trusted publishing releases
</details>

## What went wrong

- The run was stopped for 53 minutes, then it was started again.
- The Dispatcher did not answer 2 times. Code decided instead.

## The numbers

- **Started:** 2026-12-23 04:39:49 UTC
- **Ended:** 2026-12-23 07:22:19 UTC
- **Hours running:** 1.83 hours
- **Gaps:** 1 gap, 3176 seconds in all. The run was not running then, and the hours running leave it out.
- **Rounds:** 4 (0 with nothing new)
- **Restarts:** 1
- **Checks run:** 64
- **Earlier results used again:** 1
- **Pull requests:** 17 opened, 7 closed
- **Questions to models:** 23
- **Cost by role:** Total $0.7115. tirion $0.6743, detective $0.0344, dispatcher $0.002, conductor $0.0008.
- **Longest silence:** 3176.401 seconds

Every number here comes from ledger.jsonl (run 2026-12-23-fastify-2).
