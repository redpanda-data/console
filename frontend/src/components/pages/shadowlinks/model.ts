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

import { ShadowLink_State as ControlplaneShadowLinkState } from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/shadow_link_pb';
import {
  type ShadowLinkState as CoreShadowLinkState,
  ShadowLinkState,
  type ShadowLinkTaskStatus,
} from 'protogen/redpanda/core/admin/v2/shadow_link_pb';

// ============================================================================
// Plain TypeScript Types - No Proto Dependencies
// These types decouple UI components from proto version mismatches
// ============================================================================

/**
 * Plain TypeScript name filter interface
 * Used for topic filters and consumer group filters
 */
export type UnifiedNameFilter = {
  name: string;
  patternType: number; // PatternType enum: 0=UNSPECIFIED, 1=LITERAL, 2=PREFIXED
  filterType: number; // FilterType enum: 0=UNSPECIFIED, 1=INCLUDE, 2=EXCLUDE
};

/**
 * Plain TypeScript ACL resource filter interface
 */
export type UnifiedACLResourceFilter = {
  resourceType: number; // ACLResource enum
  patternType: number; // ACLPattern enum
  name: string;
};

/**
 * Plain TypeScript ACL access filter interface
 */
export type UnifiedACLAccessFilter = {
  principal: string;
  operation: number; // ACLOperation enum
  permissionType: number; // ACLPermissionType enum
  host: string;
};

/**
 * Plain TypeScript ACL filter interface
 */
export type UnifiedACLFilter = {
  resourceFilter?: UnifiedACLResourceFilter;
  accessFilter?: UnifiedACLAccessFilter;
};

/**
 * Plain TypeScript TLS settings interface
 */
export type UnifiedTLSSettings = {
  enabled: boolean;
  tlsSettings?:
    | { case: 'tlsFileSettings'; value: { caPath?: string; keyPath?: string; certPath?: string } }
    | { case: 'tlsPemSettings'; value: { ca?: string; key?: string; cert?: string; keyFingerprint?: string } };
};

/**
 * Plain TypeScript SCRAM configuration interface
 */
export type UnifiedScramConfig = {
  username: string;
  password: string;
  scramMechanism: number;
};

/**
 * Plain TypeScript authentication configuration interface
 */
export type UnifiedAuthenticationConfiguration = {
  authentication?:
    | { case: 'scramConfiguration'; value: UnifiedScramConfig }
    | { case: 'plainConfiguration'; value: { username: string; password: string } };
};

/**
 * Plain TypeScript client options interface
 */
export type UnifiedClientOptions = {
  bootstrapServers: string[];
  clientId?: string;
  sourceClusterId?: string;
  tlsSettings?: UnifiedTLSSettings;
  authenticationConfiguration?: UnifiedAuthenticationConfiguration;
  // Mutable fields (for forms)
  metadataMaxAgeMs?: number;
  connectionTimeoutMs?: number;
  retryBackoffMs?: number;
  fetchWaitMaxMs?: number;
  fetchMinBytes?: number;
  fetchMaxBytes?: number;
  fetchPartitionMaxBytes?: number;
  // Effective fields (for display)
  effectiveMetadataMaxAgeMs?: number;
  effectiveConnectionTimeoutMs?: number;
  effectiveRetryBackoffMs?: number;
  effectiveFetchWaitMaxMs?: number;
  effectiveFetchMinBytes?: number;
  effectiveFetchMaxBytes?: number;
  effectiveFetchPartitionMaxBytes?: number;
};

/**
 * Plain TypeScript topic metadata sync options interface
 */
export type UnifiedTopicMetadataSyncOptions = {
  autoCreateShadowTopicFilters: UnifiedNameFilter[];
  syncedShadowTopicProperties: string[];
  excludeDefault: boolean;
};

/**
 * Plain TypeScript consumer offset sync options interface
 */
export type UnifiedConsumerOffsetSyncOptions = {
  groupFilters: UnifiedNameFilter[];
};

/**
 * Plain TypeScript role sync options interface
 */
export type UnifiedRoleSyncOptions = {
  roleNameFilters: UnifiedNameFilter[];
};

/**
 * Plain TypeScript security sync options interface
 */
export type UnifiedSecuritySyncOptions = {
  aclFilters: UnifiedACLFilter[];
};

/**
 * Plain TypeScript HTTP Basic auth interface for the source Schema Registry.
 * The password itself is never mapped — only whether/when it was set.
 */
export type UnifiedSchemaRegistryBasicAuth = {
  username: string;
  passwordSet: boolean;
  passwordSetAt?: Date;
};

/**
 * Plain TypeScript source-to-destination Schema Registry context mapping
 */
export type UnifiedSchemaRegistryContextMapping = {
  source: string;
  destination: string;
};

/**
 * Plain TypeScript options for Schema Registry replication over the REST API.
 * Durations are seconds; undefined means unset/zero, so the cluster default applies.
 */
export type UnifiedSchemaRegistryApiOptions = {
  sourceUrl: string;
  /** undefined = requests are sent without authentication */
  basicAuth?: UnifiedSchemaRegistryBasicAuth;
  tlsSettings?: UnifiedTLSSettings;
  tailIntervalSeconds?: number;
  effectiveTailIntervalSeconds?: number;
  fullSyncIntervalSeconds?: number;
  effectiveFullSyncIntervalSeconds?: number;
  maxSourceRequestsPerSecond?: number;
  effectiveMaxSourceRequestsPerSecond?: number;
  /** undefined = the entire source Schema Registry is replicated */
  sourceFilter?: { contexts: string[]; subjects: string[] };
  /** undefined = source context names are preserved (same as identity) */
  destinationMapping?: { case: 'identity' } | { case: 'exact'; mappings: UnifiedSchemaRegistryContextMapping[] };
  unsupportedSchemaFeaturePolicy: number; // UnsupportedSchemaFeaturePolicy enum: 0=UNSPECIFIED, 1=FAIL, 2=REMOVE
  paused: boolean;
};

/**
 * Plain TypeScript schema registry sync options interface
 */
export type UnifiedSchemaRegistrySyncOptions = {
  schemaRegistryShadowingMode?:
    | { case: 'shadowSchemaRegistryTopic'; value: object }
    | { case: 'shadowSchemaRegistryApi'; value: UnifiedSchemaRegistryApiOptions }
    | { case: undefined };
};

/**
 * Unified configurations interface that works with both console and controlplane APIs.
 * Uses plain TypeScript types to decouple from proto version mismatches.
 */
export type UnifiedShadowLinkConfigurations = {
  clientOptions?: UnifiedClientOptions;
  topicMetadataSyncOptions?: UnifiedTopicMetadataSyncOptions;
  consumerOffsetSyncOptions?: UnifiedConsumerOffsetSyncOptions;
  /** undefined = not configured, or the source API does not expose role sync (controlplane) */
  roleSyncOptions?: UnifiedRoleSyncOptions;
  securitySyncOptions?: UnifiedSecuritySyncOptions;
  schemaRegistrySyncOptions?: UnifiedSchemaRegistrySyncOptions;
};

/**
 * Unified state values combining console (3 states) and controlplane (8 states) APIs
 */
export const UnifiedShadowLinkState = {
  UNSPECIFIED: 0,
  ACTIVE: 1,
  PAUSED: 2,
  CREATING: 3,
  CREATION_FAILED: 4,
  DELETING: 5,
  DELETION_FAILED: 6,
  FAILING_OVER: 7,
  FAILED_OVER: 8,
  /** A failover phase timed out and the failover stopped; failing over again resumes it. */
  FAILOVER_FAULTED: 9,
} as const;

export type UnifiedShadowLinkState = (typeof UnifiedShadowLinkState)[keyof typeof UnifiedShadowLinkState];

/**
 * Labels for displaying state in UI
 */
export const UnifiedShadowLinkStateLabel: Record<UnifiedShadowLinkState, string> = {
  [UnifiedShadowLinkState.UNSPECIFIED]: 'Unknown',
  [UnifiedShadowLinkState.ACTIVE]: 'Active',
  [UnifiedShadowLinkState.PAUSED]: 'Paused',
  [UnifiedShadowLinkState.CREATING]: 'Creating',
  [UnifiedShadowLinkState.CREATION_FAILED]: 'Creation Failed',
  [UnifiedShadowLinkState.DELETING]: 'Deleting',
  [UnifiedShadowLinkState.DELETION_FAILED]: 'Deletion Failed',
  [UnifiedShadowLinkState.FAILING_OVER]: 'Failing over',
  [UnifiedShadowLinkState.FAILED_OVER]: 'Failed over',
  [UnifiedShadowLinkState.FAILOVER_FAULTED]: 'Failover stopped',
};

/**
 * Unified ShadowLink model that works with both console and controlplane APIs
 */
export type UnifiedShadowLink = {
  name: string;
  id: string; // uid from console, id from controlplane
  state: UnifiedShadowLinkState;
  configurations?: UnifiedShadowLinkConfigurations;
  tasksStatus: ShadowLinkTaskStatus[];
  syncedShadowTopicProperties: string[];
  // Controlplane-only fields
  shadowRedpandaId?: string;
  createdAt?: Date;
  updatedAt?: Date;
};

// ============================================================================
// State Mapping Functions
// ============================================================================

/**
 * Map console API state (3 states) to unified state
 */
export function mapConsoleStateToUnified(state: CoreShadowLinkState): UnifiedShadowLinkState {
  // CoreShadowLinkState: UNSPECIFIED=0, ACTIVE=1, PAUSED=2, FAILING_OVER=3, FAILED_OVER=4, FAILOVER_FAULTED=5
  switch (state) {
    case 1: // ACTIVE
      return UnifiedShadowLinkState.ACTIVE;
    case 2: // PAUSED
      return UnifiedShadowLinkState.PAUSED;
    case 3: // FAILING_OVER
      return UnifiedShadowLinkState.FAILING_OVER;
    case 4: // FAILED_OVER
      return UnifiedShadowLinkState.FAILED_OVER;
    case 5: // FAILOVER_FAULTED
      return UnifiedShadowLinkState.FAILOVER_FAULTED;
    case ShadowLinkState.UNSPECIFIED:
    case ShadowLinkState.ACTIVE:
    case ShadowLinkState.PAUSED:
    case ShadowLinkState.FAILING_OVER:
    case ShadowLinkState.FAILED_OVER:
    case ShadowLinkState.FAILOVER_FAULTED:
    default:
      return UnifiedShadowLinkState.UNSPECIFIED;
  }
}

/**
 * Map controlplane API state (8 states) to unified state
 */
export function mapControlplaneStateToUnified(state: ControlplaneShadowLinkState): UnifiedShadowLinkState {
  switch (state) {
    case ControlplaneShadowLinkState.CREATING:
      return UnifiedShadowLinkState.CREATING;
    case ControlplaneShadowLinkState.CREATION_FAILED:
      return UnifiedShadowLinkState.CREATION_FAILED;
    case ControlplaneShadowLinkState.DELETING:
      return UnifiedShadowLinkState.DELETING;
    case ControlplaneShadowLinkState.DELETION_FAILED:
      return UnifiedShadowLinkState.DELETION_FAILED;
    case ControlplaneShadowLinkState.ACTIVE:
      return UnifiedShadowLinkState.ACTIVE;
    case ControlplaneShadowLinkState.PAUSED:
      return UnifiedShadowLinkState.PAUSED;
    case ControlplaneShadowLinkState.UNSPECIFIED:
    default:
      return UnifiedShadowLinkState.UNSPECIFIED;
  }
}

/**
 * Converts ShadowLinkState proto enum to human-readable string.
 * Use this when you have the raw proto state from API responses.
 * For unified state, use UnifiedShadowLinkStateLabel instead.
 */
export function getShadowLinkStateLabel(state: ShadowLinkState): string {
  switch (state) {
    case ShadowLinkState.ACTIVE:
      return 'Running';
    case ShadowLinkState.PAUSED:
      return 'Paused';
    case ShadowLinkState.FAILING_OVER:
      return 'Failing over';
    case ShadowLinkState.FAILED_OVER:
      return 'Failed over';
    case ShadowLinkState.FAILOVER_FAULTED:
      return 'Failover stopped';
    case ShadowLinkState.UNSPECIFIED:
    default:
      return 'Unknown';
  }
}
