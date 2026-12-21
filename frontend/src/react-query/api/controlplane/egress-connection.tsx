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

import {
  type EgressConnection,
  ListEgressConnectionsRequestSchema,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/egress_connection_pb';
import { getCluster } from '@buf/redpandadata_cloud.connectrpc_query-es/redpanda/api/controlplane/v1/cluster-ClusterService_connectquery';
import { listEgressConnections } from '@buf/redpandadata_cloud.connectrpc_query-es/redpanda/api/controlplane/v1/egress_connection-EgressConnectionService_connectquery';
import { create } from '@bufbuild/protobuf';
import { useQuery } from '@connectrpc/connect-query';
import { hasEgressConnections } from 'components/pages/rp-connect/pipeline/egress-gateways';
import { config, isEmbedded } from 'config';
import { useControlplaneTransport } from 'hooks/use-controlplane-transport';
import { useMemo } from 'react';
import { useInfiniteQueryWithAllPages } from 'react-query/use-infinite-query-with-all-pages';

/** The API's largest page. */
const PAGE_SIZE = 100;

/**
 * The cluster, which is undefined until it loads, and its network ID, which is empty until then and on a
 * cluster without egress connections.
 */
const useCluster = (enabled: boolean) => {
  const transport = useControlplaneTransport();
  const query = useQuery(getCluster, { id: config.clusterId ?? '' }, { transport, enabled });
  const cluster = query.data?.cluster;
  const networkId = hasEgressConnections(cluster, null) ? (cluster?.networkId ?? '') : '';
  return { cluster, networkId, isLoading: query.isLoading, error: query.error };
};

/**
 * Lists the egress connections on this BYOC cluster's network, which its pipelines can list in their
 * egress. Uses the controlplane API, so it only runs embedded in Cloud UI.
 *
 * `connections` stays undefined until the cluster and every page have loaded, so a connection on a
 * later page is never mistaken for a missing one. `shown` is whether the cluster offers egress
 * connections at all (see `hasEgressConnections`); the list is only fetched for one that may.
 */
export const useControlplaneListEgressConnectionsQuery = (opts?: { enabled?: boolean }) => {
  const transport = useControlplaneTransport();
  const { clusterId } = config;
  const hasValidClusterId = Boolean(clusterId) && clusterId !== 'default';
  const enabled = isEmbedded() && hasValidClusterId && (opts?.enabled ?? true);

  const { cluster, networkId, ...clusterQuery } = useCluster(enabled);

  const request = create(ListEgressConnectionsRequestSchema, {
    networkId,
    pageSize: PAGE_SIZE,
    pageToken: '',
  });

  const result = useInfiniteQueryWithAllPages(listEgressConnections, request, {
    pageParamKey: 'pageToken',
    enabled: enabled && networkId !== '',
    transport,
    getNextPageParam: (lastPage) => lastPage.nextPageToken || undefined,
  });

  const isLoading = clusterQuery.isLoading || (networkId !== '' && result.isLoading);
  // Memoized: a new array each render would re-run every effect that depends on it.
  const connections: EgressConnection[] | undefined = useMemo(
    () => (isLoading ? undefined : result.data?.pages.flatMap((page) => page.egressConnections)),
    [isLoading, result.data]
  );

  return {
    connections,
    isLoading,
    error: clusterQuery.error ?? result.error,
    shown: hasEgressConnections(cluster, result.error),
  };
};
