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

import {
  ShadowLinkSchema as CpShadowLinkSchema,
  TLSSettingsSchema as CpTLSSettingsSchema,
} from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/shadow_link_pb';
import { create } from '@bufbuild/protobuf';
import { type Duration, DurationSchema } from '@bufbuild/protobuf/wkt';
import { ShadowLinkSchema } from 'protogen/redpanda/api/dataplane/v1/shadowlink_pb';
import {
  ACLFilterSchema,
  ConsumerOffsetSyncOptionsSchema,
  FilterType,
  NameFilterSchema,
  PatternType,
  RoleSyncOptionsSchema,
  ScramMechanism,
  SecuritySettingsSyncOptionsSchema,
  ShadowLinkConfigurationsSchema,
  ShadowLinkState,
  TopicMetadataSyncOptionsSchema,
} from 'protogen/redpanda/core/admin/v2/shadow_link_pb';
import { ACLOperation, ACLPattern, ACLPermissionType, ACLResource } from 'protogen/redpanda/core/common/v1/acl_pb';

import { buildControlplaneUpdateRequest, buildDataplaneUpdateRequest } from './shadowlink-edit-utils';
import { describe, expect, test } from 'bun:test';
import type { FormValues } from '../create/model';
import { AUTH_METHOD, initialValues, SCHEMA_REGISTRY_MODE, TLS_MODE } from '../create/model';
import { buildDefaultFormValuesFromControlplane } from '../mappers/controlplane';

// Base form values for testing
const baseFormValues: FormValues = {
  name: 'test-shadow-link',
  bootstrapServers: [{ value: 'localhost:9092' }],
  advanceClientOptions: {
    metadataMaxAgeMs: 10_000,
    connectionTimeoutMs: 1000,
    retryBackoffMs: 100,
    fetchWaitMaxMs: 500,
    fetchMinBytes: 5_242_880,
    fetchMaxBytes: 20_971_520,
    fetchPartitionMaxBytes: 1_048_576,
  },
  authMethod: AUTH_METHOD.NONE,
  scramCredentials: undefined,
  plainCredentials: undefined,
  useTls: false,
  mtlsMode: TLS_MODE.PEM,
  mtls: {
    ca: undefined,
    clientCert: undefined,
    clientKey: undefined,
  },
  topicsMode: 'specify',
  topics: [{ name: 'my-topic', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
  topicProperties: [],
  enableConsumerOffsetSync: false,
  consumersMode: 'all',
  consumers: [],
  rolesMode: 'all',
  roles: [],
  aclsMode: 'specify',
  aclFilters: [
    {
      resourceType: ACLResource.ACL_RESOURCE_TOPIC,
      resourcePattern: ACLPattern.ACL_PATTERN_LITERAL,
      resourceName: 'my-topic',
      principal: 'User:admin',
      operation: ACLOperation.ACL_OPERATION_READ,
      permissionType: ACLPermissionType.ACL_PERMISSION_TYPE_ALLOW,
      host: '*',
    },
  ],
  excludeDefault: false,
  enableSchemaRegistrySync: false,
  schemaRegistry: initialValues.schemaRegistry,
};

// Helper to create a minimal ShadowLink proto for testing
// This matches the baseFormValues structure to ensure no false positives
const createBaseShadowLink = () =>
  create(ShadowLinkSchema, {
    name: 'test-shadow-link',
    uid: 'test-uid-123',
    state: ShadowLinkState.ACTIVE,
    configurations: create(ShadowLinkConfigurationsSchema, {
      clientOptions: {
        bootstrapServers: ['localhost:9092'],
        metadataMaxAgeMs: 10_000,
        connectionTimeoutMs: 1000,
        retryBackoffMs: 100,
        fetchWaitMaxMs: 500,
        fetchMinBytes: 5_242_880,
        fetchMaxBytes: 20_971_520,
        fetchPartitionMaxBytes: 1_048_576,
      },
      topicMetadataSyncOptions: create(TopicMetadataSyncOptionsSchema, {
        autoCreateShadowTopicFilters: [
          create(NameFilterSchema, {
            name: 'my-topic',
            patternType: PatternType.LITERAL,
            filterType: FilterType.INCLUDE,
          }),
        ],
        syncedShadowTopicProperties: [],
        excludeDefault: false,
      }),
      consumerOffsetSyncOptions: create(ConsumerOffsetSyncOptionsSchema, {
        groupFilters: [
          create(NameFilterSchema, {
            name: '*',
            patternType: PatternType.LITERAL,
            filterType: FilterType.INCLUDE,
          }),
        ],
      }),
      roleSyncOptions: create(RoleSyncOptionsSchema, {
        roleNameFilters: [
          create(NameFilterSchema, {
            name: '*',
            patternType: PatternType.LITERAL,
            filterType: FilterType.INCLUDE,
          }),
        ],
      }),
      securitySyncOptions: create(SecuritySettingsSyncOptionsSchema, {
        aclFilters: [
          create(ACLFilterSchema, {
            resourceFilter: {
              resourceType: ACLResource.ACL_RESOURCE_TOPIC,
              patternType: ACLPattern.ACL_PATTERN_LITERAL,
              name: 'my-topic',
            },
            accessFilter: {
              principal: 'User:admin',
              operation: ACLOperation.ACL_OPERATION_READ,
              permissionType: ACLPermissionType.ACL_PERMISSION_TYPE_ALLOW,
              host: '*',
            },
          }),
        ],
      }),
      // Schema registry sync disabled (no schemaRegistryShadowingMode set)
    }),
    tasksStatus: [],
    syncedShadowTopicProperties: [],
  });

// Helper to create a minimal controlplane ShadowLink for testing.
// Hydrating it through buildDefaultFormValuesFromControlplane must equal
// baseFormValues so unchanged categories never produce false-positive masks.
const createBaseControlplaneShadowLink = () =>
  create(CpShadowLinkSchema, {
    id: 'cp-shadow-link-id',
    name: 'test-shadow-link',
    clientOptions: {
      bootstrapServers: ['localhost:9092'],
      metadataMaxAgeMs: 10_000,
      connectionTimeoutMs: 1000,
      retryBackoffMs: 100,
      fetchWaitMaxMs: 500,
      fetchMinBytes: 5_242_880,
      fetchMaxBytes: 20_971_520,
      fetchPartitionMaxBytes: 1_048_576,
    },
    topicMetadataSyncOptions: {
      autoCreateShadowTopicFilters: [
        { name: 'my-topic', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE },
      ],
      syncedShadowTopicProperties: [],
      excludeDefault: false,
    },
    consumerOffsetSyncOptions: {
      groupFilters: [{ name: '*', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
    },
    roleSyncOptions: {
      roleNameFilters: [{ name: '*', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
    },
    securitySyncOptions: {
      aclFilters: [
        {
          resourceFilter: {
            resourceType: ACLResource.ACL_RESOURCE_TOPIC,
            patternType: ACLPattern.ACL_PATTERN_LITERAL,
            name: 'my-topic',
          },
          accessFilter: {
            principal: 'User:admin',
            operation: ACLOperation.ACL_OPERATION_READ,
            permissionType: ACLPermissionType.ACL_PERMISSION_TYPE_ALLOW,
            host: '*',
          },
        },
      ],
    },
    // Schema registry sync disabled (no schemaRegistryShadowingMode set)
  });

/**
 * Pause role sync with a custom interval: neither is exposed in the UI, so both must round-trip
 */
const pauseRoleSyncWithCustomInterval = (roleSyncOptions: { paused: boolean; interval?: Duration } | undefined) => {
  if (!roleSyncOptions) {
    throw new Error('base shadow link must have role sync options');
  }
  roleSyncOptions.paused = true;
  roleSyncOptions.interval = create(DurationSchema, { seconds: 300n });
};

describe('buildControlplaneUpdateRequest', () => {
  describe('mTLS certificates', () => {
    const createMtlsShadowLink = () => {
      const shadowLink = createBaseControlplaneShadowLink();
      if (!shadowLink.clientOptions) {
        throw new Error('base shadow link must have client options');
      }
      shadowLink.clientOptions.tlsSettings = create(CpTLSSettingsSchema, {
        enabled: true,
        ca: 'stored-ca',
        cert: 'stored-cert',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: Cloud secret reference syntax
        key: '${secrets.MTLS_KEY}',
        doNotSetSniHostname: true,
      });
      return shadowLink;
    };

    test.each<{ description: string; edit: (values: FormValues) => Partial<FormValues>; ca: string }>([
      {
        description: 'an unrelated edit',
        edit: () => ({ bootstrapServers: [{ value: 'new-host:9092' }] }),
        ca: 'stored-ca',
      },
      {
        description: 'a replaced CA',
        edit: ({ mtls }) => ({ mtls: { ...mtls, ca: { pemContent: 'new-ca' } } }),
        ca: 'new-ca',
      },
    ])('sends every certificate field after $description', ({ edit, ca }) => {
      const shadowLink = createMtlsShadowLink();
      const loaded = buildDefaultFormValuesFromControlplane(shadowLink);
      const values = { ...loaded, ...edit(loaded) };

      const result = buildControlplaneUpdateRequest(shadowLink.id, values, shadowLink, { roleSyncSupported: true });

      expect(result.shadowLink?.clientOptions?.tlsSettings).toMatchObject({
        enabled: true,
        ca,
        cert: 'stored-cert',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: Cloud secret reference syntax
        key: '${secrets.MTLS_KEY}',
        doNotSetSniHostname: true,
      });
    });

    test('drops the certificates when TLS is turned off', () => {
      const shadowLink = createMtlsShadowLink();
      const values = { ...buildDefaultFormValuesFromControlplane(shadowLink), useTls: false };

      const result = buildControlplaneUpdateRequest(shadowLink.id, values, shadowLink, { roleSyncSupported: true });

      expect(result.shadowLink?.clientOptions?.tlsSettings).toBeUndefined();
      expect(result.updateMask?.paths).toEqual(['client_options.tls_settings']);
    });
  });

  describe('field mask path stripping', () => {
    test.each<{
      description: string;
      changes: Partial<FormValues>;
      expectedPathContains: string;
      shouldNotContain: string;
    }>([
      {
        description: 'bootstrap servers change',
        changes: { bootstrapServers: [{ value: 'new-host:9092' }] },
        expectedPathContains: 'client_options',
        shouldNotContain: 'configurations.client_options',
      },
      {
        description: 'TLS settings change',
        changes: { useTls: true },
        expectedPathContains: 'client_options.tls_settings',
        shouldNotContain: 'configurations.client_options.tls_settings',
      },
      {
        description: 'topic filters change',
        changes: {
          topicsMode: 'specify' as const,
          topics: [{ name: 'test-topic', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        },
        expectedPathContains: 'topic_metadata_sync_options',
        shouldNotContain: 'configurations.topic_metadata_sync_options',
      },
      {
        description: 'consumer groups change',
        changes: {
          consumersMode: 'specify' as const,
          consumers: [{ name: 'test-group', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        },
        expectedPathContains: 'consumer_offset_sync_options',
        shouldNotContain: 'configurations.consumer_offset_sync_options',
      },
    ])(
      'should strip "configurations." prefix when $description',
      ({ changes, expectedPathContains, shouldNotContain }) => {
        const updatedValues = { ...baseFormValues, ...changes };

        const result = buildControlplaneUpdateRequest(
          'shadow-link-id-123',
          updatedValues,
          createBaseControlplaneShadowLink(),
          {
            roleSyncSupported: true,
          }
        );

        const paths = result.updateMask?.paths ?? [];
        expect(paths.some((p) => p.includes(expectedPathContains))).toBe(true);
        expect(paths.every((p) => !p.startsWith('configurations.'))).toBe(true);
        expect(paths.some((p) => p === shouldNotContain)).toBe(false);
      }
    );
  });

  describe('role sync', () => {
    test('should emit the stripped role mask path and role filters when roles change', () => {
      const updatedValues = {
        ...baseFormValues,
        rolesMode: 'specify' as const,
        roles: [{ name: 'test-role', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
      };

      const result = buildControlplaneUpdateRequest('test-id', updatedValues, createBaseControlplaneShadowLink(), {
        roleSyncSupported: true,
      });

      expect(result.updateMask?.paths).toEqual(['role_sync_options']);
      expect(result.shadowLink?.roleSyncOptions?.roleNameFilters).toEqual([
        expect.objectContaining({ name: 'test-role' }),
      ]);
    });

    test('should carry no role sync value or mask path when the cluster does not support role sync', () => {
      const updatedValues = {
        ...baseFormValues,
        rolesMode: 'specify' as const,
        roles: [{ name: 'test-role', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
      };

      const result = buildControlplaneUpdateRequest('test-id', updatedValues, createBaseControlplaneShadowLink(), {
        roleSyncSupported: false,
      });

      expect(result.shadowLink?.roleSyncOptions).toBeUndefined();
      expect(result.updateMask?.paths).toEqual([]);
    });

    test('should have empty updateMask paths when no changes from original', () => {
      const result = buildControlplaneUpdateRequest('test-id', baseFormValues, createBaseControlplaneShadowLink(), {
        roleSyncSupported: true,
      });

      expect(result.updateMask?.paths).toEqual([]);
    });

    test('should preserve original interval and paused when role filters change', () => {
      const baseShadowLink = createBaseControlplaneShadowLink();
      pauseRoleSyncWithCustomInterval(baseShadowLink.roleSyncOptions);

      const updatedValues = {
        ...baseFormValues,
        rolesMode: 'specify' as const,
        roles: [{ name: 'test-role', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
      };

      const result = buildControlplaneUpdateRequest('test-id', updatedValues, baseShadowLink, {
        roleSyncSupported: true,
      });

      // The whole role_sync_options message is replaced by the mask path, so
      // the fields the UI never exposes must carry over from the fetched link
      expect(result.updateMask?.paths).toContain('role_sync_options');
      expect(result.shadowLink?.roleSyncOptions?.paused).toBe(true);
      expect(result.shadowLink?.roleSyncOptions?.interval?.seconds).toBe(300n);
    });
  });

  describe('request structure', () => {
    test('should include shadowLink ID in request', () => {
      const shadowLinkId = 'unique-shadow-link-id';
      const updatedValues = { ...baseFormValues, bootstrapServers: [{ value: 'changed:9092' }] };

      const result = buildControlplaneUpdateRequest(shadowLinkId, updatedValues, createBaseControlplaneShadowLink(), {
        roleSyncSupported: true,
      });

      expect(result.shadowLink?.id).toBe(shadowLinkId);
    });

    test('should build flat structure without nested configurations', () => {
      const updatedValues = { ...baseFormValues, bootstrapServers: [{ value: 'changed:9092' }] };

      const result = buildControlplaneUpdateRequest('test-id', updatedValues, createBaseControlplaneShadowLink(), {
        roleSyncSupported: true,
      });

      // Controlplane uses flat structure - properties directly on shadowLink
      expect(result.shadowLink?.clientOptions?.bootstrapServers).toEqual(['changed:9092']);
      expect(result.shadowLink?.topicMetadataSyncOptions?.autoCreateShadowTopicFilters).toEqual([
        expect.objectContaining({
          name: 'my-topic',
          patternType: PatternType.LITERAL,
          filterType: FilterType.INCLUDE,
        }),
      ]);
      expect(result.shadowLink?.consumerOffsetSyncOptions?.groupFilters).toEqual([
        expect.objectContaining({
          name: '*',
          patternType: PatternType.LITERAL,
          filterType: FilterType.INCLUDE,
        }),
      ]);
      expect(result.shadowLink?.securitySyncOptions?.aclFilters).toEqual([
        expect.objectContaining({
          resourceFilter: expect.objectContaining({
            resourceType: ACLResource.ACL_RESOURCE_TOPIC,
            patternType: ACLPattern.ACL_PATTERN_LITERAL,
            name: 'my-topic',
          }),
          accessFilter: expect.objectContaining({
            principal: 'User:admin',
            operation: ACLOperation.ACL_OPERATION_READ,
            permissionType: ACLPermissionType.ACL_PERMISSION_TYPE_ALLOW,
            host: '*',
          }),
        }),
      ]);
    });

    test('should include bootstrap servers in clientOptions', () => {
      const updatedValues = {
        ...baseFormValues,
        bootstrapServers: [{ value: 'kafka1:9092' }, { value: 'kafka2:9092' }],
      };

      const result = buildControlplaneUpdateRequest('test-id', updatedValues, createBaseControlplaneShadowLink(), {
        roleSyncSupported: true,
      });

      expect(result.shadowLink?.clientOptions?.bootstrapServers).toEqual(['kafka1:9092', 'kafka2:9092']);
    });
  });

  describe('combining field masks', () => {
    test('should combine field masks when connection and topics change', () => {
      const updatedValues = {
        ...baseFormValues,
        bootstrapServers: [{ value: 'new:9092' }],
        topicsMode: 'specify' as const,
        topics: [{ name: 'topic1', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
      };

      const result = buildControlplaneUpdateRequest('test-id', updatedValues, createBaseControlplaneShadowLink(), {
        roleSyncSupported: true,
      });

      expect(result.updateMask?.paths).toEqual(
        expect.arrayContaining(['client_options', 'topic_metadata_sync_options'])
      );
      expect(result.updateMask?.paths?.length).toBe(2);
      expect(result.shadowLink?.clientOptions?.bootstrapServers).toEqual(['new:9092']);
      expect(result.shadowLink?.topicMetadataSyncOptions?.autoCreateShadowTopicFilters).toEqual([
        expect.objectContaining({ name: 'topic1' }),
      ]);
    });

    test('should combine field masks when all categories change', () => {
      const updatedValues = {
        ...baseFormValues,
        bootstrapServers: [{ value: 'new:9092' }],
        topicsMode: 'specify' as const,
        topics: [{ name: 'topic1', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        consumersMode: 'specify' as const,
        consumers: [{ name: 'group1', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        rolesMode: 'specify' as const,
        roles: [{ name: 'role1', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        aclsMode: 'specify' as const,
        aclFilters: [
          {
            resourceType: ACLResource.ACL_RESOURCE_TOPIC,
            resourcePattern: ACLPattern.ACL_PATTERN_LITERAL,
            resourceName: 'test-topic',
            principal: 'User:test',
            operation: ACLOperation.ACL_OPERATION_READ,
            permissionType: ACLPermissionType.ACL_PERMISSION_TYPE_ALLOW,
            host: '*',
          },
        ],
        enableSchemaRegistrySync: true,
      };

      const result = buildControlplaneUpdateRequest('test-id', updatedValues, createBaseControlplaneShadowLink(), {
        roleSyncSupported: true,
      });

      expect(result.updateMask?.paths).toEqual(
        expect.arrayContaining([
          'client_options',
          'topic_metadata_sync_options',
          'consumer_offset_sync_options',
          'role_sync_options',
          'security_sync_options',
          'schema_registry_sync_options',
        ])
      );
      expect(result.updateMask?.paths?.length).toBe(6);
      expect(result.shadowLink?.clientOptions?.bootstrapServers).toEqual(['new:9092']);
      expect(result.shadowLink?.topicMetadataSyncOptions?.autoCreateShadowTopicFilters).toEqual([
        expect.objectContaining({ name: 'topic1' }),
      ]);
      expect(result.shadowLink?.consumerOffsetSyncOptions?.groupFilters).toEqual([
        expect.objectContaining({ name: 'group1' }),
      ]);
      expect(result.shadowLink?.roleSyncOptions?.roleNameFilters).toEqual([expect.objectContaining({ name: 'role1' })]);
      expect(result.shadowLink?.securitySyncOptions?.aclFilters).toEqual([
        expect.objectContaining({
          resourceFilter: expect.objectContaining({ name: 'test-topic' }),
          accessFilter: expect.objectContaining({ principal: 'User:test' }),
        }),
      ]);
      expect(result.shadowLink?.schemaRegistrySyncOptions).toBeDefined();
    });
  });
});

describe('buildDataplaneUpdateRequest', () => {
  describe('field mask path preservation', () => {
    test.each<{ description: string; changes: Partial<FormValues>; expectedPath: string }>([
      {
        description: 'bootstrap servers change',
        changes: { bootstrapServers: [{ value: 'new-host:9092' }] },
        expectedPath: 'configurations.client_options',
      },
      {
        description: 'TLS settings change',
        changes: { useTls: true },
        expectedPath: 'configurations.client_options.tls_settings',
      },
      {
        description: 'authentication change',
        changes: {
          authMethod: AUTH_METHOD.SCRAM,
          scramCredentials: { username: 'user', password: 'pass', mechanism: ScramMechanism.SCRAM_SHA_256 },
        },
        expectedPath: 'configurations.client_options.authentication_configuration',
      },
      {
        description: 'topic filters change',
        changes: {
          topicsMode: 'specify' as const,
          topics: [{ name: 'test-topic', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        },
        expectedPath: 'configurations.topic_metadata_sync_options',
      },
      {
        description: 'consumer groups change',
        changes: {
          consumersMode: 'specify' as const,
          consumers: [{ name: 'test-group', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        },
        expectedPath: 'configurations.consumer_offset_sync_options',
      },
      {
        description: 'role filters change',
        changes: {
          rolesMode: 'specify' as const,
          roles: [{ name: 'test-role', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        },
        expectedPath: 'configurations.role_sync_options',
      },
      {
        description: 'schema registry change',
        changes: { enableSchemaRegistrySync: true },
        expectedPath: 'configurations.schema_registry_sync_options',
      },
    ])('should preserve "configurations." prefix when $description', ({ changes, expectedPath }) => {
      const baseShadowLink = createBaseShadowLink();
      const updatedValues = { ...baseFormValues, ...changes };

      const result = buildDataplaneUpdateRequest('test-shadow-link', updatedValues, baseShadowLink, {
        roleSyncSupported: true,
      });

      expect(result.updateMask?.paths).toContain(expectedPath);
    });
  });

  describe('request structure', () => {
    test('should include shadow link name in request', () => {
      const shadowLinkName = 'my-shadow-link';
      const baseShadowLink = createBaseShadowLink();
      const updatedValues = { ...baseFormValues, bootstrapServers: [{ value: 'changed:9092' }] };

      const result = buildDataplaneUpdateRequest(shadowLinkName, updatedValues, baseShadowLink, {
        roleSyncSupported: true,
      });

      expect(result.shadowLink?.name).toBe(shadowLinkName);
    });

    test('should build nested configurations structure', () => {
      const baseShadowLink = createBaseShadowLink();
      const updatedValues = { ...baseFormValues, bootstrapServers: [{ value: 'changed:9092' }] };

      const result = buildDataplaneUpdateRequest('test-name', updatedValues, baseShadowLink, {
        roleSyncSupported: true,
      });

      // Dataplane uses nested structure - configurations object contains all options
      expect(result.shadowLink?.configurations).toBeDefined();
      expect(result.shadowLink?.configurations?.clientOptions).toBeDefined();
      expect(result.shadowLink?.configurations?.topicMetadataSyncOptions).toBeDefined();
      expect(result.shadowLink?.configurations?.consumerOffsetSyncOptions).toBeDefined();
      expect(result.shadowLink?.configurations?.roleSyncOptions).toBeDefined();
      expect(result.shadowLink?.configurations?.securitySyncOptions).toBeDefined();
    });

    test('should include bootstrap servers in nested clientOptions', () => {
      const baseShadowLink = createBaseShadowLink();
      const updatedValues = {
        ...baseFormValues,
        bootstrapServers: [{ value: 'kafka1:9092' }, { value: 'kafka2:9092' }],
      };

      const result = buildDataplaneUpdateRequest('test-name', updatedValues, baseShadowLink, {
        roleSyncSupported: true,
      });

      expect(result.shadowLink?.configurations?.clientOptions?.bootstrapServers).toEqual([
        'kafka1:9092',
        'kafka2:9092',
      ]);
    });
  });

  describe('combining field masks', () => {
    test.each<{ description: string; changes: Partial<FormValues>; expectedPathCount: number }>([
      {
        description: 'single category (connection)',
        changes: { bootstrapServers: [{ value: 'new:9092' }] },
        expectedPathCount: 1,
      },
      {
        description: 'two categories (connection and topics)',
        changes: {
          bootstrapServers: [{ value: 'new:9092' }],
          topicsMode: 'specify' as const,
          topics: [{ name: 'topic1', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
        },
        expectedPathCount: 2,
      },
      {
        description: 'all six categories',
        changes: {
          bootstrapServers: [{ value: 'new:9092' }],
          topicsMode: 'specify' as const,
          topics: [{ name: 'topic1', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
          consumersMode: 'specify' as const,
          consumers: [{ name: 'group1', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
          rolesMode: 'specify' as const,
          roles: [{ name: 'role1', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
          aclsMode: 'specify' as const,
          aclFilters: [
            {
              resourceType: ACLResource.ACL_RESOURCE_TOPIC,
              resourcePattern: ACLPattern.ACL_PATTERN_LITERAL,
              resourceName: 'test-topic',
              principal: 'User:test',
              operation: ACLOperation.ACL_OPERATION_READ,
              permissionType: ACLPermissionType.ACL_PERMISSION_TYPE_ALLOW,
              host: '*',
            },
          ],
          enableSchemaRegistrySync: true,
        },
        expectedPathCount: 6,
      },
    ])('should have $expectedPathCount paths when $description changed', ({ changes, expectedPathCount }) => {
      const baseShadowLink = createBaseShadowLink();
      const updatedValues = { ...baseFormValues, ...changes };

      const result = buildDataplaneUpdateRequest('test-name', updatedValues, baseShadowLink, {
        roleSyncSupported: true,
      });

      expect(result.updateMask?.paths?.length).toBe(expectedPathCount);
    });
  });

  describe('empty field mask', () => {
    test('should have empty updateMask paths when no changes from original', () => {
      const baseShadowLink = createBaseShadowLink();

      const result = buildDataplaneUpdateRequest('test-shadow-link', baseFormValues, baseShadowLink, {
        roleSyncSupported: true,
      });

      expect(result.updateMask?.paths).toEqual([]);
    });
  });

  describe('role sync feature gate', () => {
    test('should carry no role sync value or mask path when the cluster does not support role sync', () => {
      const baseShadowLink = createBaseShadowLink();
      const updatedValues = {
        ...baseFormValues,
        rolesMode: 'specify' as const,
        roles: [{ name: 'test-role', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
      };

      const result = buildDataplaneUpdateRequest('test-shadow-link', updatedValues, baseShadowLink, {
        roleSyncSupported: false,
      });

      expect(result.shadowLink?.configurations?.roleSyncOptions).toBeUndefined();
      expect(result.updateMask?.paths).not.toContain('configurations.role_sync_options');
    });

    test('should leave other categories untouched when role sync is unsupported', () => {
      const baseShadowLink = createBaseShadowLink();
      const updatedValues = { ...baseFormValues, bootstrapServers: [{ value: 'changed:9092' }] };

      const result = buildDataplaneUpdateRequest('test-shadow-link', updatedValues, baseShadowLink, {
        roleSyncSupported: false,
      });

      expect(result.updateMask?.paths).toEqual(['configurations.client_options']);
      expect(result.shadowLink?.configurations?.clientOptions?.bootstrapServers).toEqual(['changed:9092']);
      expect(result.shadowLink?.configurations?.roleSyncOptions).toBeUndefined();
    });
  });

  describe('role sync interval and paused round-trip', () => {
    test('should preserve original interval and paused when role filters change', () => {
      const baseShadowLink = createBaseShadowLink();
      pauseRoleSyncWithCustomInterval(baseShadowLink.configurations?.roleSyncOptions);

      const updatedValues = {
        ...baseFormValues,
        rolesMode: 'specify' as const,
        roles: [{ name: 'test-role', patternType: PatternType.LITERAL, filterType: FilterType.INCLUDE }],
      };

      const result = buildDataplaneUpdateRequest('test-shadow-link', updatedValues, baseShadowLink, {
        roleSyncSupported: true,
      });

      // The whole role_sync_options message is replaced by the mask path, so
      // the fields the UI never exposes must carry over from the fetched link
      expect(result.updateMask?.paths).toContain('configurations.role_sync_options');
      expect(result.shadowLink?.configurations?.roleSyncOptions?.paused).toBe(true);
      expect(result.shadowLink?.configurations?.roleSyncOptions?.interval?.seconds).toBe(300n);
      expect(result.shadowLink?.configurations?.roleSyncOptions?.roleNameFilters).toEqual([
        expect.objectContaining({ name: 'test-role' }),
      ]);
    });
  });
});

describe('schema registry api mode through both builders', () => {
  const apiFormValues = (): FormValues => ({
    ...baseFormValues,
    schemaRegistry: {
      ...initialValues.schemaRegistry,
      mode: SCHEMA_REGISTRY_MODE.API,
      sourceUrl: 'http://sr.example.com',
      useTls: false,
      paused: true,
    },
  });

  test('controlplane request carries the api oneof with the stripped mask path', () => {
    const request = buildControlplaneUpdateRequest('test-id-123', apiFormValues(), createBaseControlplaneShadowLink(), {
      roleSyncSupported: true,
    });

    expect(request.updateMask?.paths).toEqual(['schema_registry_sync_options']);
    const mode = request.shadowLink?.schemaRegistrySyncOptions?.schemaRegistryShadowingMode;
    expect(mode?.case).toBe('shadowSchemaRegistryApi');
    if (mode?.case === 'shadowSchemaRegistryApi') {
      expect(mode.value.sourceUrl).toBe('http://sr.example.com');
      expect(mode.value.paused).toBe(true);
    }
  });

  test('dataplane request carries the api oneof with the prefixed mask path', () => {
    const request = buildDataplaneUpdateRequest('test-shadow-link', apiFormValues(), createBaseShadowLink(), {
      roleSyncSupported: true,
    });

    expect(request.updateMask?.paths).toEqual(['configurations.schema_registry_sync_options']);
    const mode = request.shadowLink?.configurations?.schemaRegistrySyncOptions?.schemaRegistryShadowingMode;
    expect(mode?.case).toBe('shadowSchemaRegistryApi');
    if (mode?.case === 'shadowSchemaRegistryApi') {
      expect(mode.value.paused).toBe(true);
    }
  });
});
