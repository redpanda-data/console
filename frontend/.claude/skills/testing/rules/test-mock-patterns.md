---
title: Test seams instead of mocks
impact: HIGH
impactDescription: Real modules behind a served API catch wiring bugs that replaced modules hide
tags: rstest, bun, seams, transport, msw, spies
---

# Test seams instead of mocks (HIGH)

Run the real component, hook and store. Replace only what is outside the app: the API, the clock, the host.
`bun run lint:oxlint` rejects replaced dependencies (`landmines/no-test-doubles`): `rs.mock`, Bun `mock.module`,
`rs.fn(implementation)`, `mockReturnValue` and similar, and `rs.stubGlobal`.

## Pick a seam

| Dependency | Use |
|------------|-----|
| Connect RPC through a React hook | `createRouterTransport`, passed as `render(ui, { transport })`; see [mock-transport](mock-transport.md) |
| Connect client on `config` | `overrideForTest(config, { someClient: createClient(Service, transport) })` |
| Connect over HTTP to another origin | `connectHandlers(baseUrl, ({ rpc }) => ...)` with `setupRestServer()` |
| REST endpoint | `setupRestServer()` from `src/backend.test-utils.ts` and MSW handlers |
| Route params, search, navigation | `renderWithFileRoutes` or `renderOnRoute` from `src/test-utils.tsx`; assert on the returned router |
| Zustand store | the real store; see [test-zustand-stores](test-zustand-stores.md) |
| Toasts | `spyOnToasts()` from `src/test-toasts.ts` |
| Current time | `rs.setSystemTime`, `rs.useFakeTimers` |

## Incorrect

```tsx
rs.mock('hooks/use-topics', () => ({ useTopics: () => ({ data: ['orders'] }) }));

test('lists topics', () => {
  render(<TopicList />);
  expect(screen.getByText('orders')).toBeVisible();
});
```

The test still passes when the hook calls the wrong RPC or drops the error.

## Correct

```tsx
import { createRouterTransport } from '@connectrpc/connect';
import { expect, test } from '@rstest/core';
import { listTopics } from 'protogen/redpanda/api/dataplane/v1/topic-TopicService_connectquery';
import { render, screen } from 'test-utils';

test('lists topics', async () => {
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listTopics, () => ({ topics: [{ name: 'orders' }] }));
  });

  render(<TopicList />, { transport });

  expect(await screen.findByText('orders')).toBeVisible();
});
```

## Spies

Bare `rs.fn()` for a callback prop and `rs.spyOn(target, 'method')` that only observes are fine. To record requests,
push them to an array in the served handler and assert on the array.

If the only way to test something is to replace a module, move the decision into a pure function and test that in Bun.
