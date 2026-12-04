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
import { createRouterTransport } from '@connectrpc/connect';
import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import { toast } from 'components/redpanda-ui/components/toast/manager';
import { config, isEmbedded } from 'config';
import { ListPipelinesResponseSchema } from 'protogen/redpanda/api/console/v1alpha1/pipeline_pb';
import { listPipelines } from 'protogen/redpanda/api/console/v1alpha1/pipeline-PipelineService_connectquery';
import { aToast, spyOnToasts } from 'test-toasts';
import { act, cleanup, renderWithFileRoutes, screen, waitFor } from 'test-utils';
import { docsLinks } from 'utils/docs-links';

rs.mock('config', () => ({
  ...rs.requireActual<typeof import('config')>('config'),
  isEmbedded: rs.fn(),
}));

import KafkaConnectOverview from './overview';
import { appGlobal } from '../../../state/app-global';
import { useApiStore } from '../../../state/backend-api';
import type { KafkaConnectors } from '../../../state/rest-interfaces';
import { useSupportedFeaturesStore } from '../../../state/supported-features';

const NEW_LIST_CTA = 'Create a pipeline';

let listPipelinesCalls = 0;
const transport = createRouterTransport(({ rpc }) => {
  rpc(listPipelines, () => {
    listPipelinesCalls += 1;
    return create(ListPipelinesResponseSchema, { response: {} });
  });
});

const renderPage = (embedded: boolean, defaultTab?: 'kafka-connect') => {
  rs.mocked(isEmbedded).mockReturnValue(embedded);
  renderWithFileRoutes(<KafkaConnectOverview defaultTab={defaultTab} matchedPath="/connect-clusters" />, {
    transport,
  });
};

let kafkaConnectConfigured = false;

describe('connect overview mount', () => {
  const initialState = useApiStore.getState();
  const initialFeatures = useSupportedFeaturesStore.getState();
  beforeEach(() => {
    const originalFetch = config.fetch;
    rs.spyOn(config, 'fetch').mockImplementation((input, init) => {
      if (input === `${config.restBasePath}/kafka-connect/connectors` && init?.method === 'GET') {
        return Promise.resolve(
          Response.json({ isConfigured: kafkaConnectConfigured, clusters: null } satisfies KafkaConnectors)
        );
      }
      return originalFetch(input, init);
    });
  });
  afterEach(() => {
    // Unmount first: resetting the feature store re-renders the page, which would fetch past the mocks.
    cleanup();
    rs.restoreAllMocks();
    kafkaConnectConfigured = false;
    listPipelinesCalls = 0;
    useApiStore.setState(initialState, true);
    useSupportedFeaturesStore.setState(initialFeatures, true);
  });

  it('renders the new pipelines list in Cloud', async () => {
    renderPage(true);

    await waitFor(() => expect(screen.getByRole('button', { name: NEW_LIST_CTA })).toBeInTheDocument());
  });

  it('renders the new pipelines list standalone when the backend has pipelines', async () => {
    useSupportedFeaturesStore.setState({
      endpointCompatibility: { kafkaVersion: '', endpoints: [] },
      pipelinesApi: true,
    });
    renderPage(false);

    await waitFor(() => expect(screen.getByRole('button', { name: NEW_LIST_CTA })).toBeInTheDocument());
  });

  it('waits for endpoint compatibility before choosing the standalone page', async () => {
    useSupportedFeaturesStore.setState({ endpointCompatibility: null, pipelinesApi: true });
    renderPage(false);
    // Let a list that mounted too early send its first request.
    await act(() => Promise.resolve());

    expect(listPipelinesCalls).toBe(0);
    expect(screen.queryByText('Using Redpanda Connect')).not.toBeInTheDocument();

    act(() => useSupportedFeaturesStore.setState({ endpointCompatibility: { kafkaVersion: '', endpoints: [] } }));
    await waitFor(() => expect(screen.getByRole('button', { name: NEW_LIST_CTA })).toBeInTheDocument());
  });

  // A failed load leaves every service reading as supported, so the list shows its own errors.
  it('stops waiting standalone when endpoint compatibility fails to load', async () => {
    useSupportedFeaturesStore.setState({ endpointCompatibility: null, endpointCompatibilityFailed: true });
    renderPage(false);

    await waitFor(() => expect(screen.getByRole('button', { name: NEW_LIST_CTA })).toBeInTheDocument());
  });

  it('shows the Redpanda Connect intro standalone without pipelines', async () => {
    useSupportedFeaturesStore.setState({
      endpointCompatibility: { kafkaVersion: '', endpoints: [] },
      pipelinesApi: false,
    });
    renderPage(false);
    await waitFor(() => expect(screen.getByText('Using Redpanda Connect')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: NEW_LIST_CTA })).not.toBeInTheDocument();
  });

  describe('the Kafka Connect tab', () => {
    it('closes the clusters load-error toast once a refresh gets through', async () => {
      const toasts = spyOnToasts();
      const closedToasts = rs.spyOn(toast, 'close');
      const refreshConnectClusters = rs
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error('network down'))
        .mockResolvedValue(undefined);
      useApiStore.setState({ refreshConnectClusters });
      useSupportedFeaturesStore.setState({ pipelinesApi: false });
      renderPage(false);

      await waitFor(() =>
        expect(toasts).toHaveBeenCalledWith(
          aToast('error', 'Failed to load Kafka Connect clusters', { id: 'connect-clusters-load-error' })
        )
      );
      expect(closedToasts).not.toHaveBeenCalled();

      appGlobal.onRefresh();

      await waitFor(() => expect(closedToasts).toHaveBeenCalledWith('connect-clusters-load-error'));
    });

    it.each([
      [true, 'Kafka Connect is our set of managed connectors.', docsLinks.cloud.managedConnectors],
      [false, 'Kafka Connect runs connectors on your own Kafka Connect clusters.', docsLinks.selfManaged.kafkaConnect],
    ])(
      'describes Kafka Connect beside the pipelines list where Console runs (embedded: %s)',
      async (embedded, copy, href) => {
        kafkaConnectConfigured = true;
        useSupportedFeaturesStore.setState({
          endpointCompatibility: { kafkaVersion: '', endpoints: [] },
          pipelinesApi: true,
        });
        renderPage(embedded, 'kafka-connect');

        const description = await screen.findByText(copy, { exact: false });
        expect(description.querySelector('a')).toHaveAttribute('href', href);
      }
    );
  });
});
