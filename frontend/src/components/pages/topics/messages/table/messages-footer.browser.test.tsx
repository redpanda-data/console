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

import { afterEach, describe, expect, rs, test } from '@rstest/core';
import { render, screen, waitFor } from '@testing-library/react';

import { MessagesFooter, type MessagesFooterProps } from './messages-footer';

const baseProps: Omit<MessagesFooterProps, 'onLoadMore'> = {
  totalLoaded: 50,
  pageIndex: 0,
  pageSize: 10,
  onPageChange: () => {},
  continuousMode: true,
  windowSize: 50,
  windowCap: 5000,
  trimmedCount: 0,
  canLoadMore: true,
  isLoadingMore: false,
  loadMoreCount: 50,
  showStats: false,
  bytesConsumed: 0,
  elapsedMs: null,
};

const footerBelowRows = (props: Partial<MessagesFooterProps>) => (
  <>
    <div data-testid="rows" style={{ height: 4000 }} />
    <MessagesFooter {...baseProps} onLoadMore={() => {}} {...props} />
    <div data-testid="page-end" />
  </>
);

function intersectionsDelivered() {
  const { promise, resolve } = Promise.withResolvers<void>();
  const observer = new IntersectionObserver(() => {
    observer.disconnect();
    resolve();
  });
  observer.observe(screen.getByTestId('page-end'));
  return promise;
}

async function loadMoreByScrolling(onLoadMore: () => void) {
  const view = render(footerBelowRows({ onLoadMore }));
  await scrollToFooter();
  await waitFor(() => expect(onLoadMore).toHaveBeenCalledTimes(1));
  return view;
}

async function scrollToTop() {
  window.scrollTo(0, 0);
  await intersectionsDelivered();
}

async function scrollToFooter() {
  screen.getByTestId('page-end').scrollIntoView();
  await intersectionsDelivered();
}

afterEach(() => {
  window.scrollTo(0, 0);
});

describe('the MessagesFooter scroll pagination', () => {
  test('loads more once the footer scrolls into view, not before', async () => {
    const onLoadMore = rs.fn();
    render(footerBelowRows({ onLoadMore }));
    await intersectionsDelivered();
    expect(onLoadMore).not.toHaveBeenCalled();

    await scrollToFooter();

    await waitFor(() => expect(onLoadMore).toHaveBeenCalledTimes(1));
  });

  test.each([
    ['while a load is in flight', { isLoadingMore: true }],
    ['when nothing is left to load', { canLoadMore: false }],
    ['in paged mode', { continuousMode: false }],
  ])('does not load more %s', async (_case, props) => {
    const onLoadMore = rs.fn();
    render(footerBelowRows({ ...props, onLoadMore }));

    await scrollToFooter();

    expect(onLoadMore).not.toHaveBeenCalled();
  });

  test('a new onLoadMore closure does not load again, but is the one the next scroll calls', async () => {
    const first = rs.fn();
    const second = rs.fn();
    const { rerender } = await loadMoreByScrolling(first);

    rerender(footerBelowRows({ onLoadMore: second }));
    await intersectionsDelivered();
    expect(second).not.toHaveBeenCalled();

    await scrollToTop();
    await scrollToFooter();
    await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    expect(first).toHaveBeenCalledTimes(1);
  });
});
