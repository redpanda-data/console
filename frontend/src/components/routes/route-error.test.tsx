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

import { renderWithFileRoutes, screen } from 'test-utils';

import { RouteError } from './route-error';

describe('the RouteError', () => {
  test('shows a real Error message', () => {
    renderWithFileRoutes(<RouteError error={new Error('boom')} />);

    expect(screen.getByText('boom')).toBeVisible();
  });

  test('falls back to a generic message for a non-Error value', () => {
    renderWithFileRoutes(<RouteError error={undefined} />);

    expect(screen.getByText('An unexpected error occurred.')).toBeVisible();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();
  });

  test('falls back to a generic message for an Error with no message', () => {
    renderWithFileRoutes(<RouteError error={new Error()} />);

    expect(screen.getByText('An unexpected error occurred.')).toBeVisible();
  });
});
