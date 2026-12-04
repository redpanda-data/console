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

import { create } from '@bufbuild/protobuf';
import {
  ACL_Operation,
  ACL_PermissionType,
  ACL_ResourcePatternType,
  ACL_ResourceType,
  ListACLsResponse_PolicySchema,
  ListACLsResponse_ResourceSchema,
  ListACLsResponseSchema,
} from 'protogen/redpanda/api/dataplane/v1/acl_pb';

import {
  type AclDetail,
  getAclFromAclListResponse,
  getInitialRuleIdCounter,
  getResourcePatternTypeLabel,
  ModeAllowAll,
  ModeCustom,
  ModeDenyAll,
  type OperationType,
  OperationTypeAllow,
  OperationTypeDeny,
  ResourcePatternTypeLiteral,
  ResourcePatternTypePrefix,
  ResourceTypeTopic,
  type Rule,
} from './acl-model';
import { describe, expect, test } from 'bun:test';

const findHost = (result: AclDetail[], host: string) => result.find((r) => r.sharedConfig.host === host);

/** Asserts the host's principal and the permission of each operation of its first rule (`undefined`: not set). */
const expectHostOperations = (
  result: AclDetail[],
  host: string,
  principal: string,
  operations: Record<string, OperationType | undefined>
) => {
  const hostResult = findHost(result, host);
  expect(hostResult).toBeDefined();
  expect(hostResult?.sharedConfig.principal).toBe(principal);
  for (const [operation, value] of Object.entries(operations)) {
    expect(hostResult?.rules[0].operations[operation]).toBe(value);
  }
};

const expectHostRuleIds = (result: AclDetail[], host: string, ids: number[]) => {
  const rules = findHost(result, host)?.rules;
  expect(rules).toHaveLength(ids.length);
  for (const [index, id] of ids.entries()) {
    expect(rules?.[index].id).toBe(id);
  }
};

const buildRule = (id: number): Rule => ({
  id,
  resourceType: ResourceTypeTopic,
  mode: ModeCustom,
  selectorType: ResourcePatternTypeLiteral,
  selectorValue: `topic-${id}`,
  operations: {},
});

describe('getAclFromAclListResponse', () => {
  describe('single host scenarios', () => {
    test('should return single AclDetail for single host', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'test-topic',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result).toHaveLength(1);
      expect(result[0].sharedConfig).toEqual({
        principal: 'User:alice',
        host: '192.168.1.1',
      });
      expect(result[0].rules).toHaveLength(1);
      expect(result[0].rules[0].resourceType).toBe('topic');
      expect(result[0].rules[0].selectorValue).toBe('test-topic');
      expect(result[0].rules[0].operations.READ).toBe(OperationTypeAllow);
    });

    test('should handle multiple operations for same resource on single host', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'test-topic',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.WRITE,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result).toHaveLength(1);
      expect(result[0].rules).toHaveLength(1);
      expect(result[0].rules[0].operations.READ).toBe(OperationTypeAllow);
      expect(result[0].rules[0].operations.WRITE).toBe(OperationTypeAllow);
    });
  });

  describe('multiple host scenarios', () => {
    test('should return separate AclDetail for each host', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'test-topic',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.2',
                operation: ACL_Operation.WRITE,
                permissionType: ACL_PermissionType.DENY,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result).toHaveLength(2);

      expectHostOperations(result, '192.168.1.1', 'User:alice', { READ: OperationTypeAllow, WRITE: undefined });
      expectHostOperations(result, '192.168.1.2', 'User:alice', { WRITE: OperationTypeDeny, READ: undefined });
    });

    test('should group multiple resources by host correctly', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'topic-1',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'topic-2',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.WRITE,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result).toHaveLength(1);
      expect(result[0].rules).toHaveLength(2);
      expect(result[0].rules[0].selectorValue).toBe('topic-1');
      expect(result[0].rules[1].selectorValue).toBe('topic-2');
    });

    test('should handle three hosts with different operations', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.CLUSTER,
            resourceName: 'kafka-cluster',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:admin',
                host: 'host-a',
                operation: ACL_Operation.CREATE,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:admin',
                host: 'host-b',
                operation: ACL_Operation.ALTER,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:admin',
                host: 'host-c',
                operation: ACL_Operation.DESCRIBE,
                permissionType: ACL_PermissionType.DENY,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result).toHaveLength(3);
      expect(result.map((r) => r.sharedConfig.host)).toEqual(expect.arrayContaining(['host-a', 'host-b', 'host-c']));

      const hostA = result.find((r) => r.sharedConfig.host === 'host-a');
      expect(hostA?.rules[0].operations.CREATE).toBe(OperationTypeAllow);

      const hostB = result.find((r) => r.sharedConfig.host === 'host-b');
      expect(hostB?.rules[0].operations.ALTER).toBe(OperationTypeAllow);

      const hostC = result.find((r) => r.sharedConfig.host === 'host-c');
      expect(hostC?.rules[0].operations.DESCRIBE).toBe(OperationTypeDeny);
    });
  });

  describe('mode detection', () => {
    test('should detect ModeAllowAll when ALL operation is ALLOW', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'test-topic',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.ALL,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result[0].rules[0].mode).toBe(ModeAllowAll);
      expect(result[0].rules[0].operations.ALL).toBe(OperationTypeAllow);
    });

    test('should detect ModeDenyAll when ALL operation is DENY', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'test-topic',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.ALL,
                permissionType: ACL_PermissionType.DENY,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result[0].rules[0].mode).toBe(ModeDenyAll);
      expect(result[0].rules[0].operations.ALL).toBe(OperationTypeDeny);
    });

    test('should detect ModeCustom for mixed operations', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'test-topic',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.WRITE,
                permissionType: ACL_PermissionType.DENY,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result[0].rules[0].mode).toBe(ModeCustom);
    });

    test('should detect ModeAllowAll when all possible operations are ALLOW', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.GROUP,
            resourceName: 'test-group',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.DELETE,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.DESCRIBE,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      // for context groups, possible operations are DELETE, DESCRIBE, READ.
      // consumerGroup: {
      //   DELETE: OperationTypeNotSet,
      //   DESCRIBE: OperationTypeNotSet,
      //   READ: OperationTypeNotSet,
      // },

      const result = getAclFromAclListResponse(response);

      expect(result[0].rules[0].mode).toBe(ModeAllowAll);
    });
  });

  describe('resource types and patterns', () => {
    test('should handle CLUSTER resource type', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.CLUSTER,
            resourceName: 'kafka-cluster',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:admin',
                host: '*',
                operation: ACL_Operation.CLUSTER_ACTION,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result[0].rules[0].resourceType).toBe('cluster');
      expect(result[0].rules[0].operations.CLUSTER_ACTION).toBe(OperationTypeAllow);
      expect(result[0].rules[0].selectorType).toBe(ResourcePatternTypeLiteral);
    });

    test('should handle PREFIX pattern type', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'test-',
            resourcePatternType: ACL_ResourcePatternType.PREFIXED,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '192.168.1.1',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result[0].rules[0].selectorType).toBe(ResourcePatternTypePrefix);
      expect(result[0].rules[0].selectorValue).toBe('test-');
    });

    test('should handle TRANSACTIONAL_ID resource type', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TRANSACTIONAL_ID,
            resourceName: 'tx-123',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:producer',
                host: '10.0.0.1',
                operation: ACL_Operation.WRITE,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result[0].rules[0].resourceType).toBe('transactionalId');
    });
  });

  describe('edge cases', () => {
    test('should return empty array for empty response', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [],
      });

      const result = getAclFromAclListResponse(response);

      expect(result).toEqual([]);
    });

    test('should handle wildcard host', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'test-topic',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: '*',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result).toHaveLength(1);
      expect(result[0].sharedConfig.host).toBe('*');
    });

    test('should maintain separate rule IDs for each host', () => {
      const response = create(ListACLsResponseSchema, {
        resources: [
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'topic-1',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: 'host-a',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: 'host-b',
                operation: ACL_Operation.READ,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
          create(ListACLsResponse_ResourceSchema, {
            resourceType: ACL_ResourceType.TOPIC,
            resourceName: 'topic-2',
            resourcePatternType: ACL_ResourcePatternType.LITERAL,
            acls: [
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: 'host-a',
                operation: ACL_Operation.WRITE,
                permissionType: ACL_PermissionType.ALLOW,
              }),
              create(ListACLsResponse_PolicySchema, {
                principal: 'User:alice',
                host: 'host-b',
                operation: ACL_Operation.WRITE,
                permissionType: ACL_PermissionType.ALLOW,
              }),
            ],
          }),
        ],
      });

      const result = getAclFromAclListResponse(response);

      expect(result).toHaveLength(2);

      // Each host should have 2 rules with IDs 0 and 1
      expectHostRuleIds(result, 'host-a', [0, 1]);
      expectHostRuleIds(result, 'host-b', [0, 1]);
    });
  });
});

describe('getInitialRuleIdCounter', () => {
  test('returns 2 for a fresh create (undefined rules)', () => {
    expect(getInitialRuleIdCounter()).toBe(2);
  });

  test('returns 2 for an empty rule array', () => {
    expect(getInitialRuleIdCounter([])).toBe(2);
  });

  test('returns max(id) + 1 for sequential edit-mode rules', () => {
    expect(getInitialRuleIdCounter([buildRule(0), buildRule(1), buildRule(2)])).toBe(3);
  });

  test('returns max(id) + 1 for non-sequential ids', () => {
    expect(getInitialRuleIdCounter([buildRule(0), buildRule(7), buildRule(3)])).toBe(8);
  });

  test('handles a single rule with id greater than 2', () => {
    expect(getInitialRuleIdCounter([buildRule(9)])).toBe(10);
  });
});

describe('getResourcePatternTypeLabel', () => {
  test('labels the pattern types of a stored ACL', () => {
    expect(getResourcePatternTypeLabel(ACL_ResourcePatternType.LITERAL)).toBe('Literal');
    expect(getResourcePatternTypeLabel(ACL_ResourcePatternType.PREFIXED)).toBe('Prefixed');
  });

  test('labels an unspecified pattern type as unknown', () => {
    expect(getResourcePatternTypeLabel(ACL_ResourcePatternType.UNSPECIFIED)).toBe('Unknown');
  });
});
