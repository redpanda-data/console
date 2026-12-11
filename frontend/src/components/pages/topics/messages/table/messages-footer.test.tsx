/**
 * Copyright 2025 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { expect, rs, test } from '@rstest/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { MessagesFooter, type MessagesFooterProps } from './messages-footer';

const baseProps: MessagesFooterProps = {
  totalLoaded: 50,
  pageIndex: 0,
  pageSize: 10,
  onPageChange: rs.fn(),
  continuousMode: true,
  windowSize: 50,
  windowCap: 5000,
  trimmedCount: 0,
  canLoadMore: true,
  isLoadingMore: false,
  loadMoreCount: 50,
  onLoadMore: rs.fn(),
  showStats: false,
  bytesConsumed: 0,
  elapsedMs: null,
};

test('the "Load more" button loads more in continuous mode', async () => {
  const onLoadMore = rs.fn();
  render(<MessagesFooter {...baseProps} onLoadMore={onLoadMore} />);
  await userEvent.click(screen.getByTestId('messages-load-more'));
  expect(onLoadMore).toHaveBeenCalledTimes(1);
});
