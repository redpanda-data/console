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

import 'react/jsx-dev-runtime';

import { expect, test } from '@rstest/core';
import { cleanup, render } from '@testing-library/react';

const { default: ConsoleApp } = await import('rp_console_react19/ReactApp');

test('renders the built ReactApp with the host React 19 renderer', () => {
  const tokenRequests: Promise<string>[] = [];
  const getAccessToken = () => {
    const token = Promise.withResolvers<string>().promise;
    tokenRequests.push(token);
    return token;
  };

  try {
    render(<ConsoleApp clusterId="federation-test" config={{}} getAccessToken={getAccessToken} />);
    expect(tokenRequests).toHaveLength(1);
  } finally {
    cleanup();
  }
});
