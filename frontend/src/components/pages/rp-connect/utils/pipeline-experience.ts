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
import { docsLinks } from 'utils/docs-links';
import { AppFeatures } from 'utils/env';

/**
 * Self-hosted Console whose pipelines are Pipeline resources the Redpanda Operator deploys. The backend
 * bakes `REDPANDA_CONNECT_KUBERNETES` into index.html when `redpandaConnect.kubernetes` is enabled.
 */
export const isSelfHostedPipelines = (): boolean => AppFeatures.REDPANDA_CONNECT_KUBERNETES && !isEmbedded();

/**
 * Whether Console offers stop conditions and says how a pipeline ends. The operator runs a pipeline as a
 * Deployment, which restarts it once its inputs end, so on Kubernetes a pipeline never stops by itself.
 */
export const offersStopConditions = (): boolean => !isSelfHostedPipelines();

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

/**
 * Docs for the pipeline pages. Self-hosted Redpanda Connect runs the full component set, much of which
 * the Redpanda Cloud docs do not cover, so it links the platform-agnostic Connect docs.
 */
export const pipelineDocsLinks = () =>
  isSelfHostedPipelines()
    ? {
        about: docsLinks.connect.home,
        gettingStarted: docsLinks.connect.configuration,
        components: docsLinks.connect.components,
      }
    : {
        about: isEmbedded() ? docsLinks.cloud.connectAbout : docsLinks.connect.home,
        // Cloud's quickstart walks through Cloud UI.
        gettingStarted: isEmbedded() ? docsLinks.cloud.connectQuickstart : docsLinks.connect.home,
        components: docsLinks.cloud.connectComponents,
      };

/**
 * TLS for a component the Redpanda Operator does not merge the bound cluster's TLS into, from the variables
 * it sets on the pod. It merges only into a top-level `input.redpanda`, `output.redpanda` and the shared
 * `redpanda:` client.
 */
export const operatorTlsConfig = () => ({
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Connect interpolation syntax, not a JS template
  enabled: '${RPK_TLS_ENABLED:false}',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Connect interpolation syntax, not a JS template
  root_cas_file: '${RPK_TLS_ROOT_CAS_FILE:}',
});

/** The pipeline secrets, never asked of a backend without a secret store. */
export const usePipelineSecretsQuery = (enabled = true) => {
  const secretsAvailable = usePipelineSecretsAvailable();
  return useListSecretsQuery({}, { enabled: enabled && secretsAvailable });
};
