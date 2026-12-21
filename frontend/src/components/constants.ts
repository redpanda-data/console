export const DEFAULT_TABLE_PAGE_SIZE = 50;
export const DEFAULT_API_BASE = './api' as const;

// Builder.io API Key (public key for OSS)
export const BUILDER_API_KEY = '4abd0efa0759420b88149ada5c1eb216';

// By default, most feature flags will be false when there's no embedded mode on.
export const FEATURE_FLAGS = {
  // Needs a dataplane with STATE_DRAFT; an older one deploys what was asked to be parked.
  enableRpcnPipelineDrafts: false,
  enableRpcnTemplateGallery: false,
  enableRpcnVisualEditor: false,
  // Per-step throughput and latency on a deployed pipeline's Visual tab; needs the `pipeline-steps` queries.
  enableRpcnStepMetrics: false,
  enableDataplaneObservabilityServerless: false,
  enableDataplaneObservability: false,
  enableNewPipelineLogs: false,
  enablePipelineDiagrams: false,
  enableConnectSlashMenu: false,
  enableNewTopicMessagesPage: false,
  // Embedded only: self-hosted Console shows cluster fencing wherever the cluster supports it.
  enableClusterFencing: false,
  enableServerlessEgressGateway: false,
  // Embedded only: the pipeline egress picker on BYOC, which lists the cluster network's egress connections.
  enableEgressConnections: false,
  // Standalone only: from the next page load, shows the header's theme switch and defaults the theme to
  // the OS preference (theme-init.ts). Embedded Console follows the Cloud UI host.
  enableDarkMode: false,
};

// Cloud-managed tag keys for service account integration
// These tags are created automatically
// and are critical for cleanup operations during deletion in Redpanda Cloud
export const CLOUD_MANAGED_TAG_KEYS = {
  SERVICE_ACCOUNT_ID: 'rp_cloud_service_account_id',
  SECRET_ID: 'rp_cloud_secret_id',
} as const;

export const isCloudManagedTagKey = (key: string): boolean =>
  Object.values(CLOUD_MANAGED_TAG_KEYS).includes(
    key as (typeof CLOUD_MANAGED_TAG_KEYS)[keyof typeof CLOUD_MANAGED_TAG_KEYS]
  );

/** Returns true if the tag key is a system tag that should be hidden from users. */
export const isSystemTag = (key: string): boolean => key.startsWith('__') || isCloudManagedTagKey(key);

/** User-visible tags (system tags filtered out) as `{ key, value }` entries. */
export const getUserTagEntries = (tags: Record<string, string>): { key: string; value: string }[] =>
  Object.entries(tags)
    .filter(([k]) => !isSystemTag(k))
    .map(([key, value]) => ({ key, value }));
