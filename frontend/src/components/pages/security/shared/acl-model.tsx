import { create } from '@bufbuild/protobuf';
import type { ConnectError } from '@connectrpc/connect';
import {
  ACL_Operation,
  ACL_PermissionType,
  ACL_ResourcePatternType,
  ACL_ResourceType,
  type CreateACLRequest,
  CreateACLRequestSchema,
  type ListACLsResponse,
} from 'protogen/redpanda/api/dataplane/v1/acl_pb';
import { failureSummary, showToast } from 'utils/toast.utils';

const UNDERSCORE_REGEX = /_/g;
const FIRST_CHAR_REGEX = /^\w/;

export type OperationType = 'not-set' | 'allow' | 'deny';
export const OperationTypeNotSet: OperationType = 'not-set';
export const OperationTypeAllow: OperationType = 'allow';
export const OperationTypeDeny: OperationType = 'deny';

export type HostType = 'Allow all hosts' | 'Specific host';
export const HostTypeAllowAllHosts: HostType = 'Allow all hosts';
export const HostTypeSpecificHost: HostType = 'Specific host';

export type PrincipalType = 'User:' | 'RedpandaRole:' | 'Group:';
export const PrincipalTypeUser: PrincipalType = 'User:';
export const PrincipalTypeRedpandaRole: PrincipalType = 'RedpandaRole:';
export const PrincipalTypeGroup: PrincipalType = 'Group:';

export type RoleType = 'RedpandaRole' | 'User' | 'Group';
export const RoleTypeRedpandaRole: RoleType = 'RedpandaRole';
export const RoleTypeUser: RoleType = 'User';
export const RoleTypeGroup: RoleType = 'Group';

export type ModeType = 'custom' | 'allowAll' | 'denyAll';
export const ModeCustom: ModeType = 'custom';
export const ModeAllowAll: ModeType = 'allowAll';
export const ModeDenyAll: ModeType = 'denyAll';

export type ResourceType = 'cluster' | 'topic' | 'consumerGroup' | 'transactionalId' | 'subject' | 'schemaRegistry';
export const ResourceTypeCluster: ResourceType = 'cluster';
export const ResourceTypeTopic: ResourceType = 'topic';
export const ResourceTypeConsumerGroup: ResourceType = 'consumerGroup';
export const ResourceTypeTransactionalId: ResourceType = 'transactionalId';
export const ResourceTypeSubject: ResourceType = 'subject';
export const ResourceTypeSchemaRegistry: ResourceType = 'schemaRegistry';

export type ResourcePatternType = 'any' | 'literal' | 'prefix';
export const ResourcePatternTypeAny: ResourcePatternType = 'any';
export const ResourcePatternTypeLiteral: ResourcePatternType = 'literal';
export const ResourcePatternTypePrefix: ResourcePatternType = 'prefix';

export type Rule = {
  id: number;
  resourceType: ResourceType;
  mode: ModeType;
  selectorType: ResourcePatternType;
  selectorValue: string;
  operations: Record<string, OperationType>;
};

export type SharedConfig = {
  principal: string;
  host: string;
};

export type AclDetail = {
  sharedConfig: SharedConfig;
  rules: Rule[];
};

// ACL constants for operations
export const operationSets: Record<ResourceType, Record<string, OperationType>> = {
  cluster: {
    ALTER: OperationTypeNotSet,
    ALTER_CONFIGS: OperationTypeNotSet,
    CLUSTER_ACTION: OperationTypeNotSet,
    CREATE: OperationTypeNotSet,
    DESCRIBE: OperationTypeNotSet,
    DESCRIBE_CONFIGS: OperationTypeNotSet,
    IDEMPOTENT_WRITE: OperationTypeNotSet,
  },
  topic: {
    ALTER: OperationTypeNotSet,
    ALTER_CONFIGS: OperationTypeNotSet,
    CREATE: OperationTypeNotSet,
    DELETE: OperationTypeNotSet,
    DESCRIBE: OperationTypeNotSet,
    DESCRIBE_CONFIGS: OperationTypeNotSet,
    READ: OperationTypeNotSet,
    WRITE: OperationTypeNotSet,
  },
  consumerGroup: {
    DELETE: OperationTypeNotSet,
    DESCRIBE: OperationTypeNotSet,
    READ: OperationTypeNotSet,
  },
  transactionalId: {
    DESCRIBE: OperationTypeNotSet,
    WRITE: OperationTypeNotSet,
  },
  subject: {
    READ: OperationTypeNotSet,
    WRITE: OperationTypeNotSet,
    DELETE: OperationTypeNotSet,
    DESCRIBE_CONFIGS: OperationTypeNotSet,
    ALTER_CONFIGS: OperationTypeNotSet,
  },
  schemaRegistry: {
    DESCRIBE_CONFIGS: OperationTypeNotSet,
    ALTER_CONFIGS: OperationTypeNotSet,
    DESCRIBE: OperationTypeNotSet,
    READ: OperationTypeNotSet,
  },
};

export type SharedConfigProps = {
  sharedConfig: SharedConfig;
  setSharedConfig: (config: { principal: string; host: string }) => void;
  edit: boolean;
};

export type PrincipalFieldProps = {
  value: string;
  onChange: (principal: string) => void;
  disabled: boolean;
  error?: string;
};

export type AclRulesProps = {
  rules: Rule[];
  addRule: () => void;
  addAllowAllOperations: () => void;
  removeRule: (id: number) => void;
  updateRule: (id: number, updates: Partial<Rule>) => void;
  isSubjectDisabledForRule: (ruleId: number) => boolean;
  isClusterDisabledForRule: (ruleId: number) => boolean;
  isSchemaRegistryDisabledForRule: (ruleId: number) => boolean;
  handleResourceTypeChange: (ruleId: number, resourceType: ResourceType) => void;
  handlePermissionModeChange: (ruleId: number, mode: string) => void;
  handleOperationChange: (ruleId: number, operation: string, value: string) => void;
  schemaRegistryEnabled: boolean;
};

export type SummaryProps = {
  sharedConfig: { principal: string; host: string };
  rules: Rule[];
};

export type ResourceTypeSelectionProps = {
  rule: Rule;
  handleResourceTypeChange: (ruleId: number, resourceType: ResourceType) => void;
  isClusterDisabledForRule: (ruleId: number) => boolean;
  isSubjectDisabledForRule: (ruleId: number) => boolean;
  isSchemaRegistryDisabledForRule: (ruleId: number) => boolean;
  ruleIndex: number;
  isSchemaRegistryEnabled: boolean;
};

export const parsePrincipal = (principal: string): { type: string; name: string } => {
  let [type, name] = principal.split(':'); // Split at the first colon
  name = name ?? '';
  return {
    type,
    name,
  };
};

export const getResourceNameValue = (rule: Rule): string => {
  let resourceName = rule.selectorValue;
  if (rule.resourceType === ResourceTypeCluster) {
    resourceName = 'kafka-cluster';
  } else if (rule.selectorValue === '') {
    resourceName = '*';
  }
  return resourceName;
};

// from ACL model to gRPC types
export function getGRPCPermissionType(operation: OperationType): ACL_PermissionType {
  switch (operation) {
    case OperationTypeAllow:
      return ACL_PermissionType.ALLOW;
    case OperationTypeDeny:
      return ACL_PermissionType.DENY;
    case 'allow':
    case 'deny':
    case 'not-set':
    default:
      return ACL_PermissionType.UNSPECIFIED;
  }
}

export function getGRPCResourceType(operation: ResourceType): ACL_ResourceType {
  switch (operation) {
    case ResourceTypeCluster:
      return ACL_ResourceType.CLUSTER;
    case ResourceTypeTopic:
      return ACL_ResourceType.TOPIC;
    case ResourceTypeConsumerGroup:
      return ACL_ResourceType.GROUP;
    case ResourceTypeTransactionalId:
      return ACL_ResourceType.TRANSACTIONAL_ID;
    case ResourceTypeSubject:
      return ACL_ResourceType.SUBJECT;
    case ResourceTypeSchemaRegistry:
      return ACL_ResourceType.REGISTRY;
    case 'cluster':
    case 'consumerGroup':
    case 'schemaRegistry':
    case 'subject':
    case 'topic':
    case 'transactionalId':
    default:
      return ACL_ResourceType.UNSPECIFIED;
  }
}

export function getGRPCResourcePatternType(pattern: ResourcePatternType): ACL_ResourcePatternType {
  switch (pattern) {
    case ResourcePatternTypeAny:
      return ACL_ResourcePatternType.ANY;
    case ResourcePatternTypeLiteral:
      return ACL_ResourcePatternType.LITERAL;
    case ResourcePatternTypePrefix:
      return ACL_ResourcePatternType.PREFIXED;
    case 'any':
    case 'literal':
    case 'prefix':
    default:
      return ACL_ResourcePatternType.UNSPECIFIED;
  }
}

const RESOURCE_PATTERN_TYPE_LABELS: Partial<Record<ACL_ResourcePatternType, string>> = {
  [ACL_ResourcePatternType.ANY]: 'Any',
  [ACL_ResourcePatternType.MATCH]: 'Match',
  [ACL_ResourcePatternType.LITERAL]: 'Literal',
  [ACL_ResourcePatternType.PREFIXED]: 'Prefixed',
};

export const getResourcePatternTypeLabel = (patternType: ACL_ResourcePatternType): string =>
  RESOURCE_PATTERN_TYPE_LABELS[patternType] ?? 'Unknown';

export function getGRPCOperationType(op: string): ACL_Operation {
  switch (op) {
    case 'ALL':
      return ACL_Operation.ALL;
    case 'READ':
      return ACL_Operation.READ;
    case 'WRITE':
      return ACL_Operation.WRITE;
    case 'CREATE':
      return ACL_Operation.CREATE;
    case 'DELETE':
      return ACL_Operation.DELETE;
    case 'ALTER':
      return ACL_Operation.ALTER;
    case 'DESCRIBE':
      return ACL_Operation.DESCRIBE;
    case 'CLUSTER_ACTION':
      return ACL_Operation.CLUSTER_ACTION;
    case 'DESCRIBE_CONFIGS':
      return ACL_Operation.DESCRIBE_CONFIGS;
    case 'ALTER_CONFIGS':
      return ACL_Operation.ALTER_CONFIGS;
    case 'IDEMPOTENT_WRITE':
      return ACL_Operation.IDEMPOTENT_WRITE;
    default:
      return ACL_Operation.UNSPECIFIED;
  }
}

// from gRPC types to ACL model

function getResourceTypeFromGRPC(grpcType: ACL_ResourceType): ResourceType {
  switch (grpcType) {
    case ACL_ResourceType.CLUSTER:
      return ResourceTypeCluster;
    case ACL_ResourceType.TOPIC:
      return ResourceTypeTopic;
    case ACL_ResourceType.GROUP:
      return ResourceTypeConsumerGroup;
    case ACL_ResourceType.TRANSACTIONAL_ID:
      return ResourceTypeTransactionalId;
    case ACL_ResourceType.SUBJECT:
      return ResourceTypeSubject;
    case ACL_ResourceType.REGISTRY:
      return ResourceTypeSchemaRegistry;
    case ACL_ResourceType.UNSPECIFIED:
    case ACL_ResourceType.ANY:
    case ACL_ResourceType.DELEGATION_TOKEN:
    case ACL_ResourceType.USER:
    default:
      return ResourceTypeTopic; // Default fallback
  }
}

function getResourcePatternTypeFromGRPC(grpcPattern: ACL_ResourcePatternType): ResourcePatternType {
  switch (grpcPattern) {
    case ACL_ResourcePatternType.ANY:
      return ResourcePatternTypeAny;
    case ACL_ResourcePatternType.LITERAL:
      return ResourcePatternTypeLiteral;
    case ACL_ResourcePatternType.PREFIXED:
      return ResourcePatternTypePrefix;
    case ACL_ResourcePatternType.UNSPECIFIED:
    case ACL_ResourcePatternType.MATCH:
    default:
      return ResourcePatternTypeLiteral; // Default fallback
  }
}

function getOperationTypeFromGRPC(grpcPermission: ACL_PermissionType): OperationType {
  switch (grpcPermission) {
    case ACL_PermissionType.ALLOW:
      return OperationTypeAllow;
    case ACL_PermissionType.DENY:
      return OperationTypeDeny;
    case ACL_PermissionType.UNSPECIFIED:
    case ACL_PermissionType.ANY:
    default:
      return OperationTypeNotSet;
  }
}

function getOperationNameFromGRPC(grpcOp: ACL_Operation): string {
  switch (grpcOp) {
    case ACL_Operation.ALL:
      return 'ALL';
    case ACL_Operation.READ:
      return 'READ';
    case ACL_Operation.WRITE:
      return 'WRITE';
    case ACL_Operation.CREATE:
      return 'CREATE';
    case ACL_Operation.DELETE:
      return 'DELETE';
    case ACL_Operation.ALTER:
      return 'ALTER';
    case ACL_Operation.DESCRIBE:
      return 'DESCRIBE';
    case ACL_Operation.CLUSTER_ACTION:
      return 'CLUSTER_ACTION';
    case ACL_Operation.DESCRIBE_CONFIGS:
      return 'DESCRIBE_CONFIGS';
    case ACL_Operation.ALTER_CONFIGS:
      return 'ALTER_CONFIGS';
    case ACL_Operation.IDEMPOTENT_WRITE:
      return 'IDEMPOTENT_WRITE';
    case ACL_Operation.UNSPECIFIED:
    case ACL_Operation.ANY:
    case ACL_Operation.CREATE_TOKENS:
    case ACL_Operation.DESCRIBE_TOKENS:
    default:
      return 'UNKNOWN';
  }
}

type HostData = { principal: string; rulesMap: Map<string, Rule>; ruleIdCounter: number };

// Helper function to initialize hosts map from resources
const initializeHostsMap = (resources: ListACLsResponse['resources']): Map<string, HostData> => {
  const hostsMap = new Map<string, HostData>();
  for (const resource of resources) {
    for (const acl of resource.acls) {
      if (!hostsMap.has(acl.host)) {
        hostsMap.set(acl.host, {
          principal: acl.principal,
          rulesMap: new Map<string, Rule>(),
          ruleIdCounter: 0,
        });
      }
    }
  }
  return hostsMap;
};

type RuleTarget = Pick<Rule, 'resourceType' | 'selectorType' | 'selectorValue'>;

// The host's rule for this resource selector, created with the host's next rule id on first use.
const getOrCreateRule = (hostData: HostData, ruleKey: string, target: RuleTarget): Rule => {
  const existing = hostData.rulesMap.get(ruleKey);
  if (existing) {
    return existing;
  }
  const rule: Rule = {
    id: hostData.ruleIdCounter,
    resourceType: target.resourceType,
    mode: ModeCustom,
    selectorType: target.selectorType,
    selectorValue: target.selectorValue,
    operations: {},
  };
  hostData.rulesMap.set(ruleKey, rule);
  hostData.ruleIdCounter += 1;
  return rule;
};

// Helper function to process a single resource and update hostsMap
const processResourceAcls = (resource: ListACLsResponse['resources'][number], hostsMap: Map<string, HostData>) => {
  const target: RuleTarget = {
    resourceType: getResourceTypeFromGRPC(resource.resourceType),
    selectorType: getResourcePatternTypeFromGRPC(resource.resourcePatternType),
    selectorValue: resource.resourceName,
  };
  const ruleKey = `${target.resourceType}-${target.selectorType}-${target.selectorValue}`;

  for (const acl of resource.acls) {
    const hostData = hostsMap.get(acl.host);
    if (hostData) {
      const rule = getOrCreateRule(hostData, ruleKey, target);
      rule.operations[getOperationNameFromGRPC(acl.operation)] = getOperationTypeFromGRPC(acl.permissionType);
    }
  }
};

// Helper function to determine the mode for a rule based on its operations
const determineRuleMode = (rule: Rule) => {
  const operationValues = Object.values(rule.operations);
  const allOperationKeys = Object.keys(getOperationsForResourceType(rule.resourceType));

  if (rule.operations.ALL) {
    if (rule.operations.ALL === OperationTypeAllow) {
      rule.mode = ModeAllowAll;
    } else if (rule.operations.ALL === OperationTypeDeny) {
      rule.mode = ModeDenyAll;
    }
  } else if (
    allOperationKeys.length === operationValues.length &&
    operationValues.every((op) => op === OperationTypeAllow)
  ) {
    rule.mode = ModeAllowAll;
  } else if (
    allOperationKeys.length === operationValues.length &&
    operationValues.every((op) => op === OperationTypeDeny)
  ) {
    rule.mode = ModeDenyAll;
  } else {
    rule.mode = ModeCustom;
  }
};

// function to convert ACL List response to AclDetail array (one per host)
export const getAclFromAclListResponse = (aclList: ListACLsResponse): AclDetail[] => {
  const hostsMap = initializeHostsMap(aclList.resources);

  for (const resource of aclList.resources) {
    processResourceAcls(resource, hostsMap);
  }

  const results: AclDetail[] = [];
  for (const [host, hostData] of hostsMap) {
    const { principal, rulesMap } = hostData;

    for (const rule of rulesMap.values()) {
      determineRuleMode(rule);
    }

    results.push({
      sharedConfig: {
        principal,
        host,
      },
      rules: Array.from(rulesMap.values()),
    });
  }

  return results;
};

export const getOperationsForResourceType = (resourceType: ResourceType): Record<string, OperationType> =>
  operationSets[resourceType] || {};

export const getInitialRuleIdCounter = (rules?: Rule[]): number =>
  rules && rules.length > 0 ? Math.max(...rules.map((r) => r.id)) + 1 : 2;

// Helper function to get resource name
export const getResourceName = (resourceType: string): string => {
  const resourceNames: Record<string, string> = {
    cluster: 'cluster',
    topic: 'topic',
    consumerGroup: 'consumer group',
    transactionalId: 'transactional ID',
    subject: 'subject',
    schemaRegistry: 'Schema Registry',
  };
  return resourceNames[resourceType] || resourceType;
};

// Helper function to get plural resource name
export const getPluralResourceName = (resourceType: string): string => {
  const pluralNames: Record<string, string> = {
    cluster: 'clusters',
    topic: 'topics',
    consumerGroup: 'consumer groups',
    transactionalId: 'transactional IDs',
    subject: 'subjects',
    schemaRegistry: 'schema registries',
  };
  return pluralNames[resourceType] || resourceType;
};

// Generate a unique key for an ACL based on Rule and SharedConfig
export function getIdFromRule(rule: Rule, operation: string, permission: OperationType): string {
  const sep = '-';
  const resourceName = getResourceNameValue(rule);
  const grpcResourceType = getGRPCResourceType(rule.resourceType);
  const grpcPatternType =
    rule.selectorType === ResourcePatternTypeAny
      ? ACL_ResourcePatternType.LITERAL
      : getGRPCResourcePatternType(rule.selectorType);
  const grpcOperation = getGRPCOperationType(operation);
  const grpcPermission = getGRPCPermissionType(permission);
  return (
    resourceName +
    sep +
    String(grpcResourceType) +
    sep +
    String(grpcPatternType) +
    sep +
    String(grpcOperation) +
    sep +
    String(grpcPermission)
  );
}

// Generate a unique key for an ACL from CreateACLRequest
export function getIdFromCreateACLRequest(request: CreateACLRequest): string {
  const sep = '-';
  return (
    request.principal +
    sep +
    request.resourceName +
    sep +
    String(request.resourceType) +
    sep +
    String(request.resourcePatternType) +
    sep +
    request.host +
    sep +
    String(request.operation) +
    sep +
    String(request.permissionType)
  );
}

// Convert rules to CreateACLRequest array for API calls
export function convertRulesToCreateACLRequests(rules: Rule[], principal: string, host: string): CreateACLRequest[] {
  return rules.reduce((acc, r) => {
    const baseRule = {
      resourcePatternType:
        r.selectorType === 'any' ? ACL_ResourcePatternType.LITERAL : getGRPCResourcePatternType(r.selectorType),
      resourceName: getResourceNameValue(r),
    };
    if (r.mode === ModeAllowAll) {
      acc.push(
        create(CreateACLRequestSchema, {
          ...baseRule,
          host,
          principal,
          resourceType: getGRPCResourceType(r.resourceType),
          operation: ACL_Operation.ALL,
          permissionType: ACL_PermissionType.ALLOW,
        })
      );
    }
    if (r.mode === ModeDenyAll) {
      acc.push(
        create(CreateACLRequestSchema, {
          ...baseRule,
          host,
          principal,
          resourceType: getGRPCResourceType(r.resourceType),
          operation: ACL_Operation.ALL,
          permissionType: ACL_PermissionType.DENY,
        })
      );
    }
    if (r.mode === ModeCustom) {
      const customResults = Object.entries(r.operations).reduce((operations, [op, opValue]) => {
        if (opValue !== OperationTypeNotSet) {
          operations.push(
            create(CreateACLRequestSchema, {
              ...baseRule,
              host,
              principal,
              resourceType: getGRPCResourceType(r.resourceType),
              operation: getGRPCOperationType(op),
              permissionType: getGRPCPermissionType(opValue),
            })
          );
        }
        return operations;
      }, [] as CreateACLRequest[]);
      acc.push(...customResults);
    }
    return acc;
  }, [] as CreateACLRequest[]);
}

// Helper function to convert UPPER_CASE strings to sentence case
export const formatLabel = (text: string): string =>
  text
    .replace(UNDERSCORE_REGEX, ' ')
    .toLowerCase()
    .replace(FIRST_CHAR_REGEX, (c) => c.toUpperCase());

// Helper function to generate rule data-testid
export const getRuleDataTestId = (rule: Rule): string => {
  const rt =
    rule.selectorType === 'any' ? ACL_ResourcePatternType.LITERAL : getGRPCResourcePatternType(rule.selectorType);

  return `${rule.resourceType}-${rt}-${getResourceNameValue(rule)}`;
};

interface ACLWithId extends CreateACLRequest {
  id: string;
}

export type ACLDifference = {
  toCreate: ACLWithId[];
  toDelete: ACLWithId[];
};

/**
 * Compares current ACL rules with new rules to determine which need to be created and deleted
 * @param currentRules - The existing ACL rules
 * @param newRules - The desired ACL rules
 * @returns Object containing arrays of rules to create and delete
 */
export function calculateACLDifference(currentRules: ACLWithId[], newRules: ACLWithId[]): ACLDifference {
  const currentIds = new Set(currentRules.map((r) => r.id));
  const newIds = new Set(newRules.map((r) => r.id));

  // Rules to create: in newRules but not in currentRules
  const toCreate = newRules.filter((rule) => !currentIds.has(rule.id));

  // Rules to delete: in currentRules but not in newRules
  const toDelete = currentRules.filter((rule) => !newIds.has(rule.id));

  return {
    toCreate,
    toDelete,
  };
}

export const handleResponses = (errors: ConnectError[], created: boolean) => {
  if (errors.length === 0) {
    showToast({ status: 'success', title: 'ACLs created' });
    return;
  }
  const messages = errors.map((er) => er.message);
  if (created) {
    showToast({
      status: 'warning',
      title: 'Some ACLs were created, but there were errors',
      description: [...new Set(messages)].join('; '),
    });
    return;
  }
  // `errors` holds one per error code, so it doesn't count the failed ACLs.
  showToast({ status: 'error', ...failureSummary(messages, 'Failed to create ACLs') });
};

export const handleUrlWithHost = (baseUrl: string, host?: string): string =>
  host ? `${baseUrl}?host=${encodeURIComponent(host)}` : baseUrl;

export const aclResourceTypeLabel = (type: ACL_ResourceType): string => {
  const map: Partial<Record<ACL_ResourceType, string>> = {
    [ACL_ResourceType.TOPIC]: 'Topic',
    [ACL_ResourceType.GROUP]: 'Group',
    [ACL_ResourceType.CLUSTER]: 'Cluster',
    [ACL_ResourceType.TRANSACTIONAL_ID]: 'Transactional ID',
    [ACL_ResourceType.SUBJECT]: 'Subject',
    [ACL_ResourceType.REGISTRY]: 'Registry',
  };
  return map[type] ?? 'Unknown';
};

export const aclOperationLabel = (op: ACL_Operation): string => {
  const map: Partial<Record<ACL_Operation, string>> = {
    [ACL_Operation.ALL]: 'All',
    [ACL_Operation.READ]: 'Read',
    [ACL_Operation.WRITE]: 'Write',
    [ACL_Operation.CREATE]: 'Create',
    [ACL_Operation.DELETE]: 'Delete',
    [ACL_Operation.ALTER]: 'Alter',
    [ACL_Operation.DESCRIBE]: 'Describe',
    [ACL_Operation.CLUSTER_ACTION]: 'Cluster Action',
    [ACL_Operation.DESCRIBE_CONFIGS]: 'Describe Configs',
    [ACL_Operation.ALTER_CONFIGS]: 'Alter Configs',
    [ACL_Operation.IDEMPOTENT_WRITE]: 'Idempotent Write',
    [ACL_Operation.CREATE_TOKENS]: 'Create Tokens',
    [ACL_Operation.DESCRIBE_TOKENS]: 'Describe Tokens',
  };
  return map[op] ?? 'Unknown';
};
