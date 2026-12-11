---
paths:
  - "src/**/*.test.{ts,tsx}"
---

# Test classification

Classify what the test exercises before choosing its filename:

- Pure logic: `.test.ts`, Bun (`bun run test:unit`).
- React, DOM, hooks, state/transport integration: `.test.tsx`, Rstest + Happy DOM.
- Configuration/subprocess integration: `.integration.test.ts`, Rstest.
- Native browser behavior: `.browser.test.tsx` beside the component, or `.browser.test.ts` under `tests/`, Rstest + Playwright.
- Full running-app journeys: `.e2e.test.ts` in a `tests/test-variant-*` directory, Rstest + Playwright.

`test-discovery.test.ts` fails when a test file matches no runner, or more than one.

See [test guide](../../tests/README.md) for commands and fixtures. Keep full-stack journeys on Testcontainers; mocked bundle tests do not replace them.
