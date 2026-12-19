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
  Cluster_Type,
  ClusterSchema,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/cluster_pb';
import { CloudProvider } from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/common_pb';
import {
  EgressConnection_State,
  EgressConnectionSchema,
  EgressConnectionStatus_Phase,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/egress_connection_pb';
import {
  ServerlessEgressGateway_State,
  ServerlessEgressGatewaySchema,
  ServerlessEgressGatewayStatus_Phase,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/serverless_egress_gateway_pb';
import { create } from '@bufbuild/protobuf';
import { Code, ConnectError } from '@connectrpc/connect';

import {
  egressGatewayOptions,
  egressTargetFromConnection,
  egressTargetFromGateway,
  egressWrite,
  hasEgressConnections,
} from './egress-gateways';
import { describe, expect, it } from 'bun:test';

const gateway = (id: string, displayName: string, phase: ServerlessEgressGatewayStatus_Phase) =>
  egressTargetFromGateway(
    create(ServerlessEgressGatewaySchema, {
      id,
      displayName,
      state: ServerlessEgressGateway_State.READY,
      status: { phase },
    })
  );

describe('egressGatewayOptions', () => {
  it('offers usable gateways and keeps selected unusable ones, marked', () => {
    const gateways = [
      gateway('gw-b', 'beta', ServerlessEgressGatewayStatus_Phase.AVAILABLE),
      gateway('gw-a', 'alpha', ServerlessEgressGatewayStatus_Phase.AVAILABLE),
      gateway('gw-pending', 'pending', ServerlessEgressGatewayStatus_Phase.PENDING),
      gateway('gw-unselected', 'rejected', ServerlessEgressGatewayStatus_Phase.REJECTED),
    ];

    expect(egressGatewayOptions(gateways, ['gw-pending', 'gw-gone'])).toEqual([
      { id: 'gw-a', label: 'alpha', available: true },
      { id: 'gw-b', label: 'beta', available: true },
      { id: 'gw-pending', label: 'pending (not available)', available: false },
      { id: 'gw-gone', label: 'gw-gone (not found)', available: false },
    ]);
  });

  it('offers BYOC egress connections that are ready and available', () => {
    const connection = (id: string, state: EgressConnection_State, phase: EgressConnectionStatus_Phase) =>
      egressTargetFromConnection(create(EgressConnectionSchema, { id, displayName: id, state, status: { phase } }));
    const connections = [
      connection('egc-ok', EgressConnection_State.READY, EgressConnectionStatus_Phase.AVAILABLE),
      connection('egc-creating', EgressConnection_State.CREATING, EgressConnectionStatus_Phase.AVAILABLE),
      connection('egc-pending', EgressConnection_State.READY, EgressConnectionStatus_Phase.PENDING),
    ];

    expect(egressGatewayOptions(connections, []).map((option) => option.id)).toEqual(['egc-ok']);
  });

  it('labels selected gateways by ID until the gateways load', () => {
    expect(egressGatewayOptions(undefined, ['gw-a'])).toEqual([{ id: 'gw-a', label: 'gw-a', available: false }]);
  });
});

describe('hasEgressConnections', () => {
  it('offers egress connections only on loaded BYOC clusters on AWS whose network has them enabled', () => {
    const cluster = (type: Cluster_Type, cloudProvider: CloudProvider) =>
      create(ClusterSchema, { type, cloudProvider });
    const byocAws = cluster(Cluster_Type.BYOC, CloudProvider.AWS);

    expect(hasEgressConnections(byocAws, null)).toBe(true);
    expect(hasEgressConnections(byocAws, new ConnectError('unavailable', Code.Unavailable))).toBe(true);
    expect(hasEgressConnections(byocAws, new ConnectError('not enabled', Code.FailedPrecondition))).toBe(false);
    expect(hasEgressConnections(cluster(Cluster_Type.BYOC, CloudProvider.GCP), null)).toBe(false);
    expect(hasEgressConnections(cluster(Cluster_Type.DEDICATED, CloudProvider.AWS), null)).toBe(false);
    expect(hasEgressConnections(undefined, null)).toBe(false);
  });
});

describe('egressWrite', () => {
  it('leaves the stored gateways alone unless the selection changed', () => {
    expect(egressWrite([], [])).toBeUndefined();
    expect(egressWrite(['gw-b', 'gw-a'], ['gw-a', 'gw-b'])).toBeUndefined();
    expect(egressWrite(['gw-a'], [])?.gatewayRefs.map((ref) => ref.id)).toEqual(['gw-a']);
    expect(egressWrite([], ['gw-a'])?.gatewayRefs).toEqual([]);
  });
});
