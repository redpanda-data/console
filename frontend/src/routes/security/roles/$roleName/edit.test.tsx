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

import { describe, expect, test } from '@rstest/core';

import { Route } from './edit';

function redirectFrom(roleName: string, search: Record<string, string>) {
  try {
    Route.options.beforeLoad?.({ params: { roleName }, search } as never);
  } catch (error) {
    return error;
  }
}

describe('role edit compatibility route', () => {
  test.each([
    ['an empty search', {}],
    ['the host search param', { host: 'host.example.com' }],
  ])('redirects to the update route, keeping %s', (_case, search) => {
    expect(redirectFrom('topic-reader', search)).toMatchObject({
      status: 307,
      options: {
        to: '/security/roles/$roleName/update',
        params: { roleName: 'topic-reader' },
        replace: true,
        search,
      },
    });
  });
});
