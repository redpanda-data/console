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

import { describe, expect, it } from '@rstest/core';
import { isRedirect } from '@tanstack/react-router';

import { Route as LegacyEditRoute } from '../../../routes/rp-connect/secrets/$secretId/edit';
import { Route as LegacyCreateRoute } from '../../../routes/rp-connect/secrets/create';

/** Runs a route's beforeLoad and returns the redirect it throws. */
const redirectOf = (beforeLoad: unknown, args: unknown) => {
  try {
    (beforeLoad as (a: unknown) => void)(args);
  } catch (thrown) {
    if (isRedirect(thrown)) {
      return thrown.options;
    }
    throw thrown;
  }
  throw new Error('expected a redirect');
};

describe('legacy Redpanda Connect secret links', () => {
  it('land on the Secrets Store pages', () => {
    expect(redirectOf(LegacyCreateRoute.options.beforeLoad, {})).toMatchObject({ to: '/secrets/create' });
    expect(redirectOf(LegacyEditRoute.options.beforeLoad, { params: { secretId: 'KAFKA_PASSWORD' } })).toMatchObject({
      to: '/secrets/$id/edit',
      params: { id: 'KAFKA_PASSWORD' },
    });
  });
});
