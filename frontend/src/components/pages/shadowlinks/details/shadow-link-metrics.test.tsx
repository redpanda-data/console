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

import { describe, expect, rs, test } from '@rstest/core';
import { render, screen } from '@testing-library/react';

import { ShadowLinkMetrics } from './shadow-link-metrics';
import { type UnifiedShadowLink, UnifiedShadowLinkState } from '../model';

// Stands in for useGetShadowMetricsQuery; tests hand it only the result fields the component reads.
const useGetShadowMetricsQuery = rs.fn();
rs.mock('react-query/api/shadowlink', () => ({
  useGetShadowMetricsQuery: (...args: unknown[]): unknown => useGetShadowMetricsQuery(...args),
}));

const mockShadowLink: UnifiedShadowLink = {
  name: 'test-link',
  id: 'test-uid',
  state: UnifiedShadowLinkState.ACTIVE,
  configurations: undefined,
  tasksStatus: [],
  syncedShadowTopicProperties: [],
};

describe('the ShadowLinkMetrics', () => {
  test('should display metrics when data is loaded', () => {
    useGetShadowMetricsQuery.mockReturnValue({
      data: {
        totalTopicsReplicated: 100n,
        failedOverTopics: 5n,
        errorTopics: 2n,
      },
      isFetching: false,
      error: null,
    });

    render(<ShadowLinkMetrics shadowLink={mockShadowLink} />);

    expect(screen.getByTestId('metric-value-state')).toHaveTextContent('Active');
    expect(screen.getByTestId('metric-value-replicated')).toHaveTextContent('100');
    expect(screen.getByTestId('metric-value-failedover')).toHaveTextContent('5');
    expect(screen.getByTestId('metric-value-error')).toHaveTextContent('2');
  });

  test('should display error state when metrics fail to load', () => {
    useGetShadowMetricsQuery.mockReturnValue({
      data: null,
      isFetching: false,
      error: new Error('Failed to fetch metrics'),
    });

    render(<ShadowLinkMetrics shadowLink={mockShadowLink} />);

    expect(screen.getByTestId('shadow-link-metrics-error')).toBeInTheDocument();
    expect(screen.getByText('Failed to load metrics: Failed to fetch metrics')).toBeInTheDocument();
  });
});
