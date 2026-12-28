/**
 * Copyright 2026 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { describe, expect, test } from '@rstest/core';
import { act, renderHook } from '@testing-library/react';
import { deleteUser } from 'protogen/redpanda/api/dataplane/v1/user-UserService_connectquery';
import { spyOnToasts } from 'test-toasts';
import { connectQueryWrapper } from 'test-utils';

import { useDeleteUserMutation } from './user';

const toasts = spyOnToasts();

describe('useDeleteUserMutation', () => {
  test.each([
    ['toasts a failure by default', undefined, 1],
    ['leaves a failure to a caller that shows it', { toastErrors: false }, 0],
  ])('%s', async (_case, options, errorToasts) => {
    toasts.mockClear();
    const transport = createRouterTransport(({ rpc }) => {
      rpc(deleteUser, () => {
        throw new ConnectError('user is still referenced', Code.FailedPrecondition);
      });
    });
    const { wrapper } = connectQueryWrapper({ defaultOptions: { mutations: { retry: false } } }, transport);
    const { result } = renderHook(() => useDeleteUserMutation(options), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({ name: 'alice' })).rejects.toThrow('user is still referenced');
    });

    expect(toasts.mock.calls.filter(([toast]) => toast.type === 'error')).toHaveLength(errorToasts);
  });
});
