# Redpanda Console Frontend

React 19 · Bun · Rsbuild

## Critical Rules

- New code MUST use Registry components (`src/components/redpanda-ui/`), react-hook-form + Zod, Bun unit tests, Rstest integration/browser/E2E tests, and Connect Query
- See [no-legacy](.claude/skills/code-standards/rules/no-legacy.md) for prohibited patterns
- `src/protogen/` is generated — DO NOT EDIT

## Async safety

- Await or return work when the caller needs completion or errors. Detached effects,
  timers, and event handlers must report failures through error UI, a handler, or logging.
- Use `void` only when the callee handles its own failures; explain that ownership at
  the call site. Never clear promise diagnostics with empty catches or type escapes.
- Preserve dependent pagination, retries, and ordered mutations. Explain sequential
  chains; parallelize only independent operations. Verify rejection and completion paths.

## Commands

Always use `bun run <script>` for project tools. Never use `bunx`, `npx`, or run tools directly.

| Command | Purpose |
|---------|---------|
| `bun start` | Dev server :3000 |
| `bun run build` | Production build |
| `bun run test` | Unit, integration and federation checks |
| `bun run test:unit` | `.test.ts` (Bun) |
| `bun run test:integration` | `.test.tsx` (happy-dom) |
| `bun run lint` | Biome/Ultracite linter |
| `bun run type:check` | TypeScript |

## Lint policy

- Biome owns general linting and formatting, including promise checks. `bun run lint` /
  `lint:fix` also run the [Oxlint checks](lint-rules/README.md), aligned with ADP UI: Console
  policy, the Ultracite Landmines preset, recommended Oxc rules and type-aware rules via `tsrs-lint`. `lint:oxlint` is
  read-only; compiler checks remain separate.
- Name every sort's order. Use `compareCodeUnits` from `utils/string` for the default string order.
- Suppress Oxlint with `oxlint-disable*`; Oxlint ignores `eslint-*` directives and the lint rejects them.
- Pure helpers must not use hook names. Rename them instead of adding a dummy hook.
- Tests await observable completion or drive a controlled clock, not arbitrary sleeps
  or hand-written polling. Keep real browser timing coverage for native behavior.
- Static skipped tests need a tracking issue and reason. Keep timeout/retry budgets
  in suite configuration rather than raising them per test. Focused tests are forbidden.
- Explain approved lint/type exceptions. `@ts-ignore` and `@ts-nocheck` are forbidden.
- Use registry tooltips, not native `title` hints; retain independent accessible names
  and legitimate embedded-content titles.
- React Compiler currently uses opt-in annotation mode. Do not remove memoization or
  change compiler directives merely to satisfy a lint check; prove compiler coverage first.

## Verify Changes

After changes: `bun run type:check && bun run lint && bun run test`

Browser component suites are separate. If a change affects them, run `bun run install:chromium` once,
then `bun run test:browser:components`.

Classify tests by behavior before choosing filenames. Use `.browser.test.tsx` beside a component,
`.browser.test.ts` under `tests/`, and `.e2e.test.ts` for running-app variants; none run under Bun.
Serve APIs and drive real stores instead of mocking modules. See [test guide](tests/README.md).

## Directory Structure

```
src/
├── components/
│   ├── pages/          # Feature pages
│   └── redpanda-ui/    # UI Registry (USE THIS)
├── react-query/        # Connect Query hooks
├── hooks/              # Custom hooks
├── utils/              # Utilities
└── protogen/           # Generated (DO NOT EDIT)
```

## Plan Mode

- Extremely concise plans. Sacrifice grammar for concision.
- End each plan with unresolved questions, if any.

## Compaction

When compacting, preserve: modified file list, test commands, and error messages.
