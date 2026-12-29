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

import { create } from '@bufbuild/protobuf';
import { expect, onTestFinished, test } from '@rstest/core';
import { act, screen } from '@testing-library/react';
import {
  GetKafkaInfoResponseSchema,
  KafkaDistribution,
} from 'protogen/redpanda/api/console/v1alpha1/cluster_status_pb';
import { useApiStore } from 'state/backend-api';
import type { ClusterOverview, UserData } from 'state/rest-interfaces';

import { renderHeader } from './header-test-helpers';

test('a route that owns its title still shows breadcrumbs, but hides the unavailable theme switch', async () => {
  renderHeader(false);

  const topics = await screen.findByRole('link', { name: 'Topics' });
  expect(topics).toHaveAttribute('href', '/topics');
  expect(screen.queryByRole('link', { name: 'my-topic' })).not.toBeInTheDocument();
  expect(screen.getByText('my-topic')).toHaveAttribute('aria-current', 'page');
  expect(screen.queryByRole('heading', { name: 'Cluster details' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Dark' })).not.toBeInTheDocument();
});

test('offers the debug bundle once the cluster turns out to be Redpanda', async () => {
  const initialState = useApiStore.getState();
  onTestFinished(() => useApiStore.setState(initialState, true));
  useApiStore.setState({ userData: { canViewDebugBundle: true } as UserData });
  renderHeader(false, '/topics');
  await screen.findByRole('heading', { name: 'Cluster details' });
  expect(screen.queryByText('Debug bundle')).not.toBeInTheDocument();

  const kafka = create(GetKafkaInfoResponseSchema, { distribution: KafkaDistribution.REDPANDA });
  act(() => useApiStore.setState({ clusterOverview: { kafka } as ClusterOverview }));

  expect(screen.getByRole('link', { name: 'Debug bundle' })).toHaveAttribute('href', '/debug-bundle');
});
