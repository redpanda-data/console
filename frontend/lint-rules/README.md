# Console Oxlint checks

`../oxlint.config.ts` follows ADP UI's Oxlint config (cloudv2 `apps/adp-ui/oxlint.config.ts`):
the same options and recommended `oxc/*` rules, plus every other ADP rule Console's code passes.
Biome stays the general linter and formatter. Stock categories are off and every enabled rule is
an error. A small [JS plugin](https://oxc.rs/docs/guide/usage/linter/js-plugins) adds the
`console/*` rules below; their ideas come from [pingdotgg/t3code](https://github.com/pingdotgg/t3code).

```bash
bun run lint:oxlint        # read-only; `bun run lint` and `lint:fix` run `lint:oxlint:fix`
bun run test:file:integration tests/lint-policy.integration.test.ts
```

The test runs `bun run lint:oxlint` in an OS-temp project whose `oxlint.config.ts` re-exports
the checked-in one, so the real script, config, plugin and type-aware rules run. Each enabled
stock rule has a failing and a passing fixture. The Landmines fixtures cover rejected mocks
(`rs.mock`, Bun `mock.module`) and the three exemptions below. `type:check:tests` type-checks both TS configs.

React Doctor has its own config, `../doctor.config.ts`, which shares ADP UI's rules. It does not
adopt this config (`adoptExistingLintConfig: false`), so `bun run lint` is the one gate for these
rules. CI scans changed files and reports only issues that are new against the base, so ADP's
React Doctor rules apply to new code without failing on existing issues.

## Differences from ADP UI

- **Waiting on existing violations**: `strict-boolean-expressions`, `no-unsafe-assignment`,
  `no-unsafe-member-access`, `no-unsafe-argument`, `no-unsafe-call`, `no-unsafe-return`,
  `no-unsafe-type-assertion`, `no-unnecessary-type-assertion`, `restrict-template-expressions`,
  `switch-exhaustiveness-check`, `use-unknown-in-catch-callback-variable` and
  `no-unsafe-enum-assignment`.
- **Owned by another check**: Biome's `noFloatingPromises` and `noMisusedPromises` own promise
  misuse, so `no-floating-promises` is off and `no-misused-promises` skips void-return callbacks.
  Biome's `noVoid` and `useLiteralKeys` cover `no-meaningless-void-operator` and `dot-notation`.
  `console/require-suppression-reason` covers `ban-ts-comment` and keeps reasoned
  `@ts-expect-error` (`../AGENTS.md`).
- **Console only**: `no-unmodified-loop-condition` (a loop whose condition never changes inside
  it), `no-unreachable-loop` (a loop whose body always exits on the first pass),
  `await-thenable`, `restrict-plus-operands`, `no-misused-spread`,
  `no-unsafe-class-instance-assignment`, `no-generated-empty-object-type`,
  `related-getter-setter-pairs` and `no-await-in-promise-methods`.
- ADP's shadcn and quality plugins and its ADP-specific import and comment restrictions are not
  adopted.

## Landmines

`ultracite/oxlint/landmines` supplies the `landmines/*` rules from
[`@interfere/landmines`](https://www.npmjs.com/package/@interfere/landmines). Every rule the preset enables is an
error here, with the same file exclusions as the other checks. `landmines.ts` keeps three exemptions:

- `no-comments` accepts Biome directives and a copyright notice on line 1. Other comments must be TSDoc on an
  exported API outside `*.test.*`, or a single-line `WARNING:` note for a recurring footgun.
- `test-file-names` accepts the root `tests/` harness directory. Filenames there still follow the rule.
- `colocated-tests` accepts `src/components/registry-contracts/`, which tests vendored registry source from outside it.

`src/components/redpanda-ui/**` is vendored, so Oxlint and Biome skip it. Biome also skips `src/components/ui/**`, which
Oxlint checks.

## Type-aware rules

- `typescript/no-misused-promises`: rejects promises in synchronous conditions, predicates
  and spreads. Void-return callback checks remain out of scope; Biome's promise checks stay on.
- `typescript/no-for-in-array` and `typescript/no-array-delete`: reject iterating arrays by
  enumerable key or deleting an array element and leaving a hole.
- `typescript/require-array-sort-compare` with `ignoreStringArrays: false`: every sort names its
  order. `compareCodeUnits` (`src/utils/string.ts`) keeps the default string order explicit.
- `typescript/restrict-plus-operands` runs on TypeScript only; untyped JavaScript tooling cannot
  reliably distinguish its operands.
- `typescript/await-thenable` runs on `src` TypeScript except `src/**/*.test.{ts,tsx}`, because
  runner types can describe awaitable assertions and React `act` as returning `void`.

Oxlint ignores `eslint-*` directives (`respectEslintDisableDirectives: false`), so
`no-warning-comments` rejects them; suppress with `oxlint-disable*` and a reason.

The root `tsconfig.json` gives these rules type information for the app, tests, policy
plugin and tooling. Files outside its scope can only use inferred types. Full compiler
diagnostics still use the separate app and test type-check commands.
Oxlint finds `tsrs-lint` through the `tsrs` package and fails when it is missing.
`TSRS_FAST=1` opts lint and compiler scripts into the [fast preset](https://github.com/oxc-project/tsrs/blob/v7.1.0-rc.3/docs/USAGE.md#performance-options).
App checks retain incremental caches; test checks store checker-cost estimates under
`node_modules/.cache/tsrs/`. Fast scheduling can affect order-sensitive diagnostics;
experimental switches stay off. Keep the `tsrs` compiler target aligned with `typescript`.

## Rules

| Rule | Scope | Reports |
| --- | --- | --- |
| `no-hookless-use-function` | all files | a `use*` function, declaration or `const`, that calls no hook while it runs |
| `no-real-time-wait-in-tests` | test code | sleeps that only the wall clock ends |
| `no-polling-loop-in-tests` | test code | loops that sleep or yield until a condition holds, or only spin the scheduler |
| `no-wall-clock-in-tests` | test code | `Date.now()`, `new Date()`, `Date()`, `performance.now()`, `process.hrtime()` |
| `no-test-timeout-or-unreasoned-skip` | test code | per-test timeout/retry overrides; static skips and todos without an issue and reason |
| `require-suppression-reason` | all files | Biome and Oxlint suppressions and `@ts-expect-error` without a reason; any `@ts-ignore` or `@ts-nocheck` |
| `no-native-title-tooltip` | all files | `title` on intrinsic HTML elements and on Registry `Button`/`Input` |

**Test code** is `*.test.*`, `*.spec.*` and shared `*.cases.*` files plus the helpers tests
delegate to: `tests/shared/**`, `tests/test-variant-*/utils/**` and `*-test-helpers.*`. Moving a
wait into a helper does not hide it. The rules themselves hold no path exceptions; the two files
that own real time get narrow overrides in `../oxlint.config.ts`:

- `tests/shared/assertions.ts`: `retryAssertion` owns the retry clock other tests delegate to.
- `tests/shared/global-setup.mjs`: waits for real Docker containers to accept connections.

### What the rules accept

- **Hooks**: a call to a hook-named function, a named import whose exported name is a hook
  (`import { useState as state }`), React 19 `use` from `react` (any alias or `React.use`), and
  immediately invoked functions. Hook calls in callbacks the function returns or registers do
  not count. The fix is to rename the helper, not to add a hook call.
- **Waits**: awaiting an observable milestone (`waitFor`, `findBy*`, `retryAssertion`, Playwright
  locator assertions and `expect.poll`, `waitForResponse`, events), timers scheduled as the
  behavior under test, and promises resolved by a timer, frame or tick that fake timers control.
  Rejection-only timers (deadlines in `Promise.race`) are not waits.
- **Fake clocks** cover what they can reach at run time: after `rs.useFakeTimers()` or
  `setSystemTime(...)` inside the same test, or inside the tests and hooks registered beside a
  `beforeEach`/`beforeAll` that installs them. They do not cover other tests, module-level or
  `describe`-level initializers (which run at collection time), or `after*` hooks. Rstest's
  `useFakeTimers` default (everything but `nextTick`/`queueMicrotask`) and literal `toFake` and
  `toNotFake` lists are honored; `setSystemTime` controls `Date` only.
- **Wall clock**: readings under a controlling fake clock, fixed dates (`new Date('2026-01-01')`,
  `Date.UTC`), and readings that seed a mock (`rs.fn`, `spyOn`, `mockReturnValue`,
  `mock.module`, `page.clock.*`). Use `crypto.randomUUID()` for unique names.
- **Polling**: data loops (`for...of` without an early exit, counters bounded by a number or a
  `.length`, stream drains) and loops whose waits are real work rather than sleeps or ticks.
- **Skips**: conditional skips (`skipIf(condition)`, `test.skip(condition, why)`, `test.skip()`
  under `if`, `{ skip: condition }`). A static skip, `fixme` or `todo` passes when a comment
  directly above it, a comment at the start of its body, its skip description or its todo title
  names a tracking issue (`UX-1234`, `#1234`, `owner/repo#1234`, a GitHub issue or pull URL)
  and a reason. Focused tests are left to Biome's `noFocusedTests`, with no quarantine escape.
- **Timeouts**: suite-level budgets in runner configuration and shared fixtures, Playwright
  locator `{ timeout }` options, and `describe.configure` without `timeout`/`retries`.
- **Suppressions**: a reason on the directive itself (`: reason`, `-- reason`, text after
  `@ts-expect-error`), including in JSX comments. Closing directives need none. Directives are
  read from real comments, never from strings, templates or JSX text.
- **Tooltips**: `title` on `iframe`, `frame`, `embed`, `object` (accessible names), `abbr`,
  `dfn`, `link`, `style` (spec-defined meaning), SVG and MathML content, and on components
  other than Registry `Button`/`Input`, such as a domain `Card title`.

## Limits

The custom `console/*` rules are syntactic checks on one file at a time.

- Bindings resolve through imports, aliases, namespace imports, `const x = test` and
  `base.extend(...)`, not through re-exports, function arguments or other files. A clock
  installed by a helper function, or a sleep reached only through an imported helper, is not
  seen at the call site; the helper's own file is linted when it is test code.
- A reason is a lexical heuristic: at least two words remain once issue references,
  placeholders such as `<explanation>` and filler such as `todo`, `ok` or `ignore for this test`
  are removed. The rules cannot tell whether a reason is true; reviewers still judge that.
- `UTF-8`-shaped tokens look like Jira keys, so a skip comment could pass on one by accident.
- Registry tooltips are recognized for imports from `redpanda-ui/components/button` and
  `redpanda-ui/components/input`; other components that forward `title` are not tracked.
