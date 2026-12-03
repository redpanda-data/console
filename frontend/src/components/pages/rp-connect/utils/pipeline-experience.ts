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

import { type FeatureFlagKey, isEmbedded, isFeatureFlagEnabled } from 'config';
import { useListSecretsQuery } from 'react-query/api/secret';
import { useSupportedFeaturesStore } from 'state/supported-features';

/** Pipeline features Redpanda Cloud rolls out with LaunchDarkly. */
type PipelineFeatureFlag = Extract<
  FeatureFlagKey,
  'enableRpcnPipelineDrafts' | 'enableRpcnTemplateGallery' | 'enableNewPipelineLogs' | 'enableConnectSlashMenu'
>;

/** Embedded Console follows the Cloud flag; standalone Console has no flag service, so it has them all. */
export const isPipelineFeatureEnabled = (flag: PipelineFeatureFlag): boolean =>
  !isEmbedded() || isFeatureFlagEnabled(flag);

/**
 * Whether pipelines can use `${secrets.NAME}`: embedded Console always has Cloud's secret store, standalone
 * Console only once its backend reports serving one, as the Secrets Store sidebar entry does.
 */
export const usePipelineSecretsAvailable = (): boolean => {
  const secretStore = useSupportedFeaturesStore((s) => s.rpcnSecretsApi);
  return isEmbedded() || secretStore;
};

/** The pipeline secrets, never asked of a backend without a secret store. */
export const usePipelineSecretsQuery = (enabled = true) => {
  const secretsAvailable = usePipelineSecretsAvailable();
  return useListSecretsQuery({}, { enabled: enabled && secretsAvailable });
};
