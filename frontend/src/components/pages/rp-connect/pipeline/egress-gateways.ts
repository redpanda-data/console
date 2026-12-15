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
  type Cluster,
  Cluster_Type,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/cluster_pb';
import { CloudProvider } from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/common_pb';
import {
  type EgressConnection,
  EgressConnection_State,
  EgressConnectionStatus_Phase,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/egress_connection_pb';
import {
  type ServerlessEgressGateway,
  ServerlessEgressGateway_State,
  ServerlessEgressGatewayStatus_Phase,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/serverless_egress_gateway_pb';
import { create } from '@bufbuild/protobuf';
import { Code, type ConnectError } from '@connectrpc/connect';
import { isEmbedded, isFeatureFlagEnabled, isServerless } from 'config';
import { type Egress, EgressSchema, type Pipeline } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';

/**
 * Gateways come from the controlplane API, which the Console reaches only embedded in Cloud UI: Serverless egress
 * gateways, or on BYOC the egress connections on the cluster's network.
 */
export const isEgressGatewayPickerEnabled = () =>
  isEmbedded() &&
  (isServerless()
    ? isFeatureFlagEnabled('enableServerlessEgressGateway')
    : isFeatureFlagEnabled('enableEgressConnections'));

/**
 * Whether a cluster outside Serverless offers egress connections: only BYOC networks on AWS have them, so
 * not Dedicated clusters or BYOC on GCP or Azure, and not a cluster that hasn't loaded. A list refused with
 * FailedPrecondition means the flag doesn't cover this network, which is no field rather than a load error.
 */
export const hasEgressConnections = (cluster: Cluster | undefined, listError: ConnectError | null) =>
  cluster?.type === Cluster_Type.BYOC &&
  cluster.cloudProvider === CloudProvider.AWS &&
  listError?.code !== Code.FailedPrecondition;

/** What a pipeline's egress refs name, as the user sees it: egress gateways on Serverless, connections on BYOC. */
export const egressTargetsLabel = () => (isServerless() ? 'Egress gateways' : 'Egress connections');

/** A gateway or connection a pipeline can list in its egress, whichever kind the cluster has. */
export type EgressTarget = {
  id: string;
  displayName: string;
  /** Whether it can carry traffic now, so may be added. */
  usable: boolean;
};

export const egressTargetFromGateway = ({ id, displayName, state, status }: ServerlessEgressGateway): EgressTarget => ({
  id,
  displayName,
  usable:
    state === ServerlessEgressGateway_State.READY && status?.phase === ServerlessEgressGatewayStatus_Phase.AVAILABLE,
});

export const egressTargetFromConnection = ({ id, displayName, state, status }: EgressConnection): EgressTarget => ({
  id,
  displayName,
  usable: state === EgressConnection_State.READY && status?.phase === EgressConnectionStatus_Phase.AVAILABLE,
});

export type EgressGatewayOption = {
  id: string;
  label: string;
  /** False for a gateway the pipeline names but that cannot carry traffic, or no longer exists. */
  available: boolean;
};

/**
 * The usable gateways, followed by any selected gateway that is not: those stay selected, marked,
 * so saving other settings doesn't silently drop them. Until the gateways load (`undefined`), a
 * selected gateway is labelled by its ID alone.
 */
export function egressGatewayOptions(
  targets: EgressTarget[] | undefined,
  selectedIds: string[]
): EgressGatewayOption[] {
  if (!targets) {
    return selectedIds.map((id) => ({ id, label: id, available: false }));
  }
  const byId = new Map(targets.map((target) => [target.id, target]));
  const usable = targets
    .filter((target) => target.usable)
    .map((target) => ({ id: target.id, label: target.displayName, available: true }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const unusable = selectedIds
    .filter((id) => !usable.some((option) => option.id === id))
    .map((id) => {
      const target = byId.get(id);
      return {
        id,
        label: target ? `${target.displayName} (not available)` : `${id} (not found)`,
        available: false,
      };
    });
  return [...usable, ...unusable];
}

export const storedEgressGatewayIds = (pipeline: Pipeline | undefined) =>
  pipeline?.egress?.gatewayRefs.map((ref) => ref.id) ?? [];

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

/**
 * The egress a save sends: unset when the selection matches what is stored, which leaves the stored
 * gateways alone; otherwise the whole selection, empty to remove them.
 */
export const egressWrite = (selectedIds: string[], storedIds: string[]): Egress | undefined =>
  sameIds(selectedIds, storedIds)
    ? undefined
    : create(EgressSchema, { gatewayRefs: selectedIds.map((id) => ({ id })) });
