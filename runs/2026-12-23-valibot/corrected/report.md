# 43 pull requests can land now.

3 pairs merge cleanly but fail tests together: 1648 with 1784, 1648+1784 with 1860, and 1846 with 1872. 10 pairs need your decision. Tirion repaired 7 clashes: 1740 and 1837, 1852 and 1853, 1648 and 1784, 1715 and 1862, 1716 and 1838, 1704 and 1858 and 1839 and 1855. SonarQube kept 6 pull requests out: 1520, 1714, 1799, 1819, 1829 and 1864.

**Review the train:** pull request 69, branch `first-train/c22ae0f7a3e3`

## On the train

- 1754 feat(i18n): add Tajik (tg) locale, ismoil77 (clean)
- 1528 fix(codemod): handle zod/v4-mini imports in zod-to-valibot transform, uttam12331 (clean)
- 1614 ci: use staged publishing for package releases, yslpn (clean)
- 1704 and 1858, repaired by Tirion:
  - fix(to-json-schema): preserve repeated multipleOf constraints, YIOYIOIOI
  - fix(to-json-schema): require finite positive multipleOf requirements, sevenv1
- 1715 and 1862, lists joined by code:
  - feat(to-json-schema): flatten nested unions and intersections, princejain756
  - fix(to-json-schema): convert default through wrapped schema in output mode, arnavsharma93
- 1740 and 1837, repaired by Tirion:
  - fix(to-json-schema): do not require optional items at the end of tuples, yxshee
  - fix(to-json-schema): emit valid JSON Schema for empty tuple schemas, Nafay-0
- 1755 feat: package the official Valibot agent skill, VIOLETee0 (clean)
- 1758 docs(website): add AllSwap Multichain Address Validator to ecosystem, zhangglnuo-art (clean)
- 1783 fix(to-json-schema): allow additional items of tuple for openapi-3.0, itisrmk (clean)
- 1793 feat: support stateless MCP protocol version 2026-07-28, fabian-hiller (clean)
- 1800 fix(to-json-schema): emit { not: {} } for empty enum and picklist, SHANNWD (clean)
- 1801 docs: add valibot-crypto-address to ecosystem, naonao7k7k-cloud (clean)
- 1805 chore: remove CLAUDE.md symlink, yslpn (clean)
- 1809 docs: add dynotable-orm to ecosystem page, dynotable-user (clean)
- 1810, lists joined by code:
  - docs: add \@paymos/valibot to ecosystem page, paymos-dev
- 1814 fix(getTitle, getDescription): use breadth-first search in \_getLastMetadata, cosmoh8sgrass (clean)
- 1822 fix(i18n): describe a time with seconds in en and pt isoTimeSecond messages, filipelinemburger (clean)
- 1818 docs(isoWeek): use a passing example for the week 53 limitation, ChinesePrince07 (clean)
- 1821 fix(sortItems): avoid mutating input array in place, yxshee (clean)
- 1820, lists joined by code:
  - fix(types): use type aliases for internal shape types to allow declaration emit, jan-kubica
- 1824 fix(email): allow equal sign in the local part, FullStraing (clean)
- 1826 fix(everyItem, someItem): check empty slots in sparse arrays, waw666waw666 (clean)
- 1828 fix(to-json-schema): support gt\_value and lt\_value for openapi-3.0, SIMPLE-25CSGOD (clean)
- 1831, lists joined by code:
  - docs: add mcp-config-schema to ecosystem utilities, TaroSchenker
- 1830 fix: preserve this in function validation wrappers, JohnAdib (clean)
- 1849 perf(minCodePoints): skip settled length checks, dashitongzhi (clean)
- 1850 fix(standard-schema): omit value from failure results, dashitongzhi (clean)
- 1848 fix(to-json-schema): support picklist record keys, dashitongzhi (clean)
- 1840, lists joined by code:
  - fix(decimal): accept scientific notation, Blaxk-C137
- 1846 fix(to-json-schema): preserve overlapping variant options, dashitongzhi (clean)
- 1847 fix(filterItems): narrow output for type predicates, dashitongzhi (clean)
- 1854 fix(i18n): make Korean error messages read naturally, bonjin-app (clean)
- 1852 and 1853, lists joined by code:
  - feat(to-json-schema): preserve all pattern constraints in string pipelines, yslpn
  - feat(to-json-schema): add support for ip action, Blaxk-C137
- 1867 fix: accept float multiples in multipleOf, Iceland26 (clean)
- 1865 fix(zod-to-valibot): apply object modifiers only to their own schema, baggelisp (clean)
- 1860, lists joined by code:
  - fix(to-json-schema): omit empty required array of objects for openapi-3.0, arnavsharma93
- 1866, lists joined by code:
  - fix(intersect): merge \`Map\` and \`Set\` outputs, PedroHenrique0713
- 1870 fix: respect derived entries in config, message, cache and fallback wrappers, neelamsanthoshkumar (clean)
- 1857, lists joined by code:
  - fix(to-json-schema): stop input conversion before value transforms, sevenv1
Checks: library: passed, to-json-schema: passed, types: passed.
Quality gate: passed.

## Clean in git, broken together

1648 and 1784 merge without a conflict. Together they fail 4 tests that pass for each one alone.

Tests: convertSchema complex schemas should convert record schema with empty picklist keys for draft-07, convertSchema complex schemas should convert record schema with empty picklist keys for draft-2020-12, convertSchema complex schemas should convert record schema with piped empty picklist keys for draft-07 and convertSchema complex schemas should convert record schema with piped empty picklist keys for draft-2020-12.

Checks: [1648](https://github.com/rajkaria/valibot/actions/runs/51160358534), [1784](https://github.com/rajkaria/valibot/actions/runs/51159129486), [1648 and 1784](https://github.com/rajkaria/valibot/actions/runs/51160586858).

Tirion repaired it in packages/to-json-schema/src/converters/convertSchema/convertSchema.ts, and all checks and the quality gate pass: pull request 48.

1648+1784 and 1860 merge without a conflict. Together they fail 1 test that passes for each one alone.

Tests: toJsonSchema should convert schema for optional empty picklist definition with openapi-3.0.

Checks: [1648+1784](https://github.com/rajkaria/valibot/actions/runs/51169344324), [1860](https://github.com/rajkaria/valibot/actions/runs/51167874984), [1648+1784 and 1860](https://github.com/rajkaria/valibot/actions/runs/51169583519).

1860 was left out. 1648+1784 is not on the train.

1846 and 1872 merge without a conflict. Together they fail 1 test that passes for each one alone.

Tests: convertSchema special schemas should convert nullable schema with composition for openapi-3.0.

Checks: [1846](https://github.com/rajkaria/valibot/actions/runs/51203071488), [1872](https://github.com/rajkaria/valibot/actions/runs/51212610373), [1846 and 1872](https://github.com/rajkaria/valibot/actions/runs/51213760686).

1872 was left out. 1846 is on the train.

## You decide

### 1648 fix(to-json-schema): convert records with string picklist keys and 1741 feat: add recursive and mutually recursive schemas

The quality gate failed: 28.5% of the new lines are copies, the limit is 3%.

Ask the author to remove the copied lines, or accept them yourself.

### 1714 fix(to-json-schema): write overlapping variants as anyOf and 1838 fix(to-json-schema): emit impossible schema for empty union, variant, and intersect

1714 does not pass the quality gate by itself: 6.6% of the new lines are copies, the limit is 3%.

Ask the author of 1714 to remove the copied lines, or accept them yourself.

### 1716 feat(to-json-schema): flatten nested variants and 1846 fix(to-json-schema): preserve overlapping variant options

NEEDS A PERSON: 1716 keeps \`oneOf\` (flattening nested variants only when branches are disjoint, so the strict exactly-one-match semantics hold), while 1846 changes the same \`case 'variant'\` output ...

### 1741 feat: add recursive and mutually recursive schemas and 1855 fix(to-json-schema): emit impossible schema for empty enum and picklist

The quality gate failed: 28.3% of the new lines are copies, the limit is 3%.

Ask the author to remove the copied lines, or accept them yourself.

### 1704 fix(to-json-schema): preserve repeated multipleOf constraints or 1756 fix(to-json-schema): keep every multipleOf constraint through allOf

Both make the same fix: 1704 and 1756 both fix convertAction's multiple\_of handling so an existing multipleOf is not overwritten; additional repeated requirements are appended under allOf and duplicates are avoided.

Pick one and close the other.

| | tests of 1704 | tests of 1756 |
|---|---|---|
| code of 1704 | passes | fails 5 |
| code of 1756 | fails 2 | passes |

### 1704 fix(to-json-schema): preserve repeated multipleOf constraints or 1845 fix(to-json-schema): preserve repeated multipleOf constraints

Both make the same fix: 1704 and 1845 both fix repeated multipleOf constraints in the same multiple\_of branch by appending constraints to allOf; they differ only in whether the first or latest multipleOf remains on the top-level schema.

Pick one and close the other.

| | tests of 1704 | tests of 1845 |
|---|---|---|
| code of 1704 | passes | fails 3 |
| code of 1845 | fails 12 | passes |

### 1756 fix(to-json-schema): keep every multipleOf constraint through allOf or 1845 fix(to-json-schema): preserve repeated multipleOf constraints

They make opposite changes: 1756 keeps the first multipleOf as the primary keyword and appends later distinct values to allOf, while 1845 replaces the current multipleOf with the latest value and moves the previous value into allOf.

Pick one and close the other.

### 1758 docs(website): add AllSwap Multichain Address Validator to ecosystem or 1781 docs(website): add AllSwap Multichain Address Validator to ecosystem

Both add nearly the same entry: - \[AllSwap Multichain Address Validator\]\(https://allswap.io/tools/address-validator): Valibot schemas for validating multi-chain crypto addresses and mandatory custodial Memo / Destination Tag fields...

Pick one and close the other.

### 1800 fix(to-json-schema): emit { not: {} } for empty enum and picklist or 1827 fix(to-json-schema): convert empty picklist and enum schemas to never

They make opposite changes: 1800 and 1827 both special-case empty enum/picklist options, but they require incompatible JSON Schema output: 1800 emits a string type together with not: {}, while 1827 treats empty schemas as never and...

Pick one and close the other.

### 1846 fix(to-json-schema): preserve overlapping variant options or 1872 fix(to-json-schema): emit valid OpenAPI 3.0 schemas for nullable and nullish

They make opposite changes: PR 1846 changes variant schemas to emit \`anyOf\` instead of \`oneOf\`, while PR 1872 adds an OpenAPI 3.0 composition test that expects a nested variant to retain \`oneOf\`.

Pick one and close the other.

## What was repaired

- 1740 and 1837. Tirion. Files: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts. Attempts: 1. Cost: $0.0175. Proof: pull request 40.
- 1852 and 1853. Tirion. Files: packages/to-json-schema/src/converters/convertAction/convertAction.ts. Attempts: 1. Cost: $0.0317. Proof: pull request 41.
- 1648 and 1784. Tirion. Files: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts. Attempts: 1. Cost: $0.0586. Proof: pull request 48.
- 1715 and 1862. Tirion. Files: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts. Attempts: 1. Cost: $0.031. Proof: pull request 53.
- 1716 and 1838. Tirion. Files: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts. Attempts: 1. Cost: $0.0185. Proof: pull request 56.
- 1704 and 1858. Tirion. Files: packages/to-json-schema/src/converters/convertAction/convertAction.test.ts, packages/to-json-schema/src/converters/convertAction/convertAction.ts. Attempts: 1. Cost: $0.0253. Proof: pull request 57.
- 1839 and 1855. Tirion. Files: packages/to-json-schema/src/converters/convertAction/convertAction.ts. Attempts: 1. Cost: $0.0228. Proof: pull request 61.

## The crew

The Dispatcher chose repair 1648+1784 as well as a pair that shares one of its pull requests, so code left it out. The Dispatcher chose repair 1648+1848 as well as a pair that shares one of its pull requests, so code left it out. Code made 12 more corrections.

## Clash map

63 pairs clash. 39 of 61 ready pull requests are in at least one. 3 pairs fail only when tested together.
Legend: circles show on the train, needs a person, left out, waiting. Lines show clash, code can join the lists, repaired, or fails only when tested together.

<details><summary>All 63 clashing pairs</summary>

- 1520 and 1829: library/src/actions/index.ts
- 1648 and 1741: packages/to-json-schema/README.md
- 1648 and 1848: packages/to-json-schema/src/converters/convertSchema/convertSchema.test.ts, packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1704 and 1756: packages/to-json-schema/src/converters/convertAction/convertAction.test.ts, packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1704 and 1845: packages/to-json-schema/src/converters/convertAction/convertAction.test.ts, packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1704 and 1858: packages/to-json-schema/src/converters/convertAction/convertAction.test.ts, packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1714 and 1716: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1714 and 1838: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1714 and 1846: packages/to-json-schema/src/converters/convertSchema/convertSchema.test.ts, packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1715 and 1838: packages/to-json-schema/src/converters/convertSchema/convertSchema.test.ts, packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1715 and 1862: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1716 and 1838: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1716 and 1846: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1716 and 1855: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1740 and 1837: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1741 and 1799: packages/to-json-schema/src/functions/toJsonSchema/toJsonSchema.ts, packages/to-json-schema/src/functions/toJsonSchemaDefs/toJsonSchemaDefs.test.ts and 1 more
- 1741 and 1855: packages/to-json-schema/src/converters/convertSchema/convertSchema.test.ts
- 1756 and 1845: packages/to-json-schema/src/converters/convertAction/convertAction.test.ts, packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1756 and 1858: packages/to-json-schema/src/converters/convertAction/convertAction.test.ts, packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1758 and 1781: website/src/routes/guides/(get-started)/ecosystem/index.mdx
- 1758 and 1810: website/src/routes/guides/(get-started)/ecosystem/index.mdx
- 1758 and 1831: website/src/routes/guides/(get-started)/ecosystem/index.mdx
- 1781 and 1810: website/src/routes/guides/(get-started)/ecosystem/index.mdx
- 1781 and 1831: website/src/routes/guides/(get-started)/ecosystem/index.mdx
- 1784 and 1800: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts, packages/to-json-schema/src/functions/toJsonSchema/toJsonSchema.test.ts
- 1784 and 1827: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1784 and 1855: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1799 and 1855: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1799 and 1862: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1799 and 1872: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1800 and 1827: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1800 and 1855: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1810 and 1831: website/src/routes/guides/(get-started)/ecosystem/index.mdx
- 1814 and 1820: library/CHANGELOG.md
- 1814 and 1864: library/CHANGELOG.md
- 1814 and 1866: library/CHANGELOG.md
- 1819 and 1864: library/src/schemas/variant/variant.ts, library/src/schemas/variant/variantAsync.ts
- 1820 and 1864: library/CHANGELOG.md
- 1820 and 1866: library/CHANGELOG.md
- 1829 and 1839: packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1829 and 1840: library/CHANGELOG.md
- 1838 and 1846: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1839 and 1855: packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1845 and 1858: packages/to-json-schema/src/converters/convertAction/convertAction.test.ts, packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1852 and 1853: packages/to-json-schema/src/converters/convertAction/convertAction.ts
- 1852 and 1857: packages/to-json-schema/CHANGELOG.md
- 1852 and 1858: packages/to-json-schema/CHANGELOG.md
- 1852 and 1860: packages/to-json-schema/CHANGELOG.md
- 1852 and 1862: packages/to-json-schema/CHANGELOG.md
- 1852 and 1872: packages/to-json-schema/CHANGELOG.md
- 1855 and 1872: packages/to-json-schema/src/converters/convertSchema/convertSchema.ts
- 1857 and 1858: packages/to-json-schema/CHANGELOG.md
- 1857 and 1860: packages/to-json-schema/CHANGELOG.md
- 1857 and 1862: packages/to-json-schema/CHANGELOG.md
- 1857 and 1872: packages/to-json-schema/CHANGELOG.md
- 1858 and 1860: packages/to-json-schema/CHANGELOG.md
- 1858 and 1862: packages/to-json-schema/CHANGELOG.md
- 1858 and 1872: packages/to-json-schema/CHANGELOG.md
- 1860 and 1862: packages/to-json-schema/CHANGELOG.md
- 1860 and 1872: packages/to-json-schema/CHANGELOG.md
- 1862 and 1872: packages/to-json-schema/CHANGELOG.md
- 1864 and 1866: library/CHANGELOG.md
- 1864 and 1870: library/src/methods/cache/cache.ts, library/src/methods/cache/cacheAsync.ts
</details>

## Left out

57 pull requests were left out.

No longer needed: 1651 and 1849, because 1651 is not ready any more: it is not in the last look

<details open><summary>Quality gate: 6</summary>

- 1520: Add rfc3339Duration validation action. 3.8% of the new lines are copies, the limit is 3%.
- 1714: fix(to-json-schema): write overlapping variants as anyOf. 1714 does not pass the quality gate by itself: 6.6% of the new lines are copies, the limit is 3%.
- 1799: fix: handle declared \_\_proto\_\_ keys consistently. 14.7% of the new lines are copies, the limit is 3%.
- 1819: perf(variant): use arrays for discriminator keys. 14.7% of the new lines are copies, the limit is 3%.
- 1829: feat: add \`rfcDateTime\` (RFC 3339 date-time) validation action. 14.7% of the new lines are copies, the limit is 3%.
- 1864: fix(variant): run wrapped nested variant schemas. The reliability rating is D, the limit is A; 4.4% of the new lines are copies, the limit is 3%.
</details>

<details open><summary>Repaired pair left out: 6</summary>

- 1648: fix(to-json-schema): convert records with string picklist keys. Repaired with 1784, but the repaired pair clashes with 1800 and 1848, which are on the train.
- 1716: feat(to-json-schema): flatten nested variants. Repaired with 1838, but the repaired pair clashes with 1715 and 1846, which are on the train.
- 1784: fix(to-json-schema): emit impossible schema for empty picklist and enum. Repaired with 1648, but the repaired pair clashes with 1800 and 1848, which are on the train.
- 1838: fix(to-json-schema): emit impossible schema for empty union, variant, and intersect. Repaired with 1716, but the repaired pair clashes with 1715 and 1846, which are on the train.
- 1839: fix(to-json-schema): report conflicting format actions. Repaired with 1855, but the repaired pair clashes with 1800, which is on the train.
- 1855: fix(to-json-schema): emit impossible schema for empty enum and picklist. Repaired with 1839, but the repaired pair clashes with 1800, which is on the train.
</details>

<details open><summary>Waits for a decision: 5</summary>

- 1741: feat: add recursive and mutually recursive schemas. It waits for a decision with 1648.
- 1756: fix(to-json-schema): keep every multipleOf constraint through allOf. It waits for a decision with 1704.
- 1781: docs(website): add AllSwap Multichain Address Validator to ecosystem. It waits for a decision with 1758.
- 1827: fix(to-json-schema): convert empty picklist and enum schemas to never. It waits for a decision with 1800.
- 1845: fix(to-json-schema): preserve repeated multipleOf constraints. It waits for a decision with 1704.
</details>

<details open><summary>Checks failed together: 1</summary>

- 1872: fix(to-json-schema): emit valid OpenAPI 3.0 schemas for nullable and nullish. Fails 1 test together with 1846.
</details>

<details><summary>Clashes with main: 24</summary>

- 1364: Use \`eslint-plugin-redos\`
- 1526: feat: add \`rfcDuration\` (RFC 3339 duration) validation action
- 1610: feat(valibot): add jsonValue schema
- 1625: fix(object): treat inherited input properties as missing
- 1631: perf: optimize string count validations
- 1638: feat(to-json-schema): support code point string constraints
- 1649: hotfix(ksuid): ksuid allows IDs that should be rejected
- 1661: perf(byte-count): optimize byte counting with TextEncoder.encodeInto …
- 1662: feat: add iban validation action
- 1673: perf(types): dispatch IssueDotPath on schema type
- 1674: perf(types)!: change reference of base types to return unknown
- 1675: perf(types): use key remapping in MarkOptional
- 1677: perf(types): use structural constraints for object methods
- 1680: feat(actions): add type predicate narrowing support to filterItems
- 1701: fix(to-json-schema): convert includes action on arrays to contains
- 1711: docs: refresh ecosystem integrations and links
- 1718: fix(to-json-schema): convert \`gtValue\` and \`ltValue\` for OpenAPI 3.0
- 1726: feat(summarize): show nested issues of union options
- 1731: feat: add bidirectional codecs
- 1744: fix: prevent prototype pollution in entriesFromList and entriesFromObjects
- 1772: fix(to-json-schema): convert empty enum and picklist to an always-failing schema
- 1778: feat(i18n)!: simplify publishing and make translation registration explicit
- 1780: fix(flatten): preserve own \_\_proto\_\_ key in nested errors
- 1804: feat(to-json-schema): add support for async schemas
</details>

<details><summary>Draft: 9</summary>

- 1111: Feat: Add minDigitChars
- 1279: feat(i18n): add pseudolocalization support for testing
- 1313: feat: add husky and lint-staged
- 1466: feat: add \`anyOf\` action for alternative pipeline constraints
- 1471: refactor: object-family parsing and issue paths
- 1580: Add GitHub issue triage skill
- 1697: docs: clarify ISO timestamp date-parsing compatibility
- 1815: website: move from Qwik City to Hamur (draft, for discussion)
- 1856: docs: distinguish getDefaults from parsing
</details>

<details><summary>Checks failed: 5</summary>

- 1609: perf: add benchmark suite and CI comparison
- 1622: chore: Upgrade to TypeScript 6
- 1729: feat: add digitChars, maxDigitChars, minDigitChars and notDigitChars actions
- 1833: feat: add \`rfcDateTime\` (RFC 3339 date-time) validation action
- 1844: Add paragraph on to-json-schema package size to blog post
</details>

<details><summary>Checks still running: 1</summary>

- 1874: fix(object): call default and fallback once with active config for omitted keys
</details>

## What went wrong

- Repair of 1648 and 1741, attempt 1, was refused: the quality gate failed: 28.5% of the new lines are copies, the limit is 3%. check types.
- Repair of 1741 and 1855, attempt 1, was refused: the quality gate failed: 28.3% of the new lines are copies, the limit is 3%. check types.
- Repair of 1846 and 1872, attempt 1, was refused: it dropped a test line added by 1872 in packages/to-json-schema/src/converters/convertSchema/convertSchema.test.ts.

## The numbers

- **Started:** 2026-12-22 20:00:03 UTC
- **Ended:** 2026-12-23 02:45:00 UTC
- **Hours running:** 6.75 hours
- **Gaps:** 0 gaps, 0 seconds in all.
- **Rounds:** 22 (9 with nothing new)
- **Restarts:** 0
- **Checks run:** 99
- **Earlier results used again:** 1
- **Pull requests:** 30 opened, 19 closed
- **Questions to models:** 43
- **Cost by role:** Total $0.6794. tirion $0.6444, detective $0.0277, dispatcher $0.0061, conductor $0.0012.
- **Longest silence:** 360 seconds

Every number here comes from ledger.jsonl (run 2026-12-23-valibot).
