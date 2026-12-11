---
title: Mock Transport
impact: HIGH
impactDescription: Use createRouterTransport to serve gRPC/Connect API calls
tags: mocking, api, connect, grpc
---

## Mock Transport

**Impact:** HIGH - Use createRouterTransport to serve gRPC/Connect API calls

The codebase uses Connect for API calls. Serve them with `createRouterTransport`, so the hook, serialization and error
handling all run.

**Correct:**
```tsx
import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { expect, test } from '@rstest/core';
import { deleteUser, listUsers } from 'protogen/redpanda/api/dataplane/v1/user-UserService_connectquery';
import { fireEvent, render, screen, waitFor } from 'test-utils';

test('deletes the chosen user', async () => {
  const deleted: string[] = [];
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listUsers, () => ({ users: [{ name: 'alice' }, { name: 'bob' }] }));
    rpc(deleteUser, ({ name }) => {
      deleted.push(name);
      return {};
    });
  });

  render(<UserList />, { transport });
  fireEvent.click(await screen.findByRole('button', { name: 'Delete bob' }));

  await waitFor(() => expect(deleted).toEqual(['bob']));
});

test('shows why the list failed', async () => {
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listUsers, () => {
      throw new ConnectError('not allowed', Code.PermissionDenied);
    });
  });

  render(<UserList />, { transport });

  expect(await screen.findByText(/not allowed/u)).toBeVisible();
});
```

Record requests in the handler and assert outside it. An `expect` inside a handler passes silently when the handler
never runs (`landmines/no-conditional-expect`).
