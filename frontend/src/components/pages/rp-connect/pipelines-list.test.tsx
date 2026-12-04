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

import { Code, ConnectError } from '@connectrpc/connect';
import { afterEach, expect, test } from '@rstest/core';
import { act, render, screen } from '@testing-library/react';

import RpConnectPipelinesList from './pipelines-list';
import { pipelinesApi } from '../../../state/backend-api';

afterEach(() => {
  act(() => {
    pipelinesApi.pipelines = undefined;
    pipelinesApi.pipelinesError = null;
  });
});

test('shows the list error instead of the empty state when listing pipelines fails', () => {
  pipelinesApi.pipelines = [];
  pipelinesApi.pipelinesError = new ConnectError('pipelines service is unavailable', Code.Unavailable);

  render(<RpConnectPipelinesList matchedPath="/rp-connect" />);

  expect(screen.getByRole('heading', { name: 'Error loading pipelines' })).toBeInTheDocument();
  expect(screen.getByText('Pipelines service is unavailable', { exact: false })).toBeInTheDocument();
});
