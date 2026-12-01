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
import { useSupportedFeaturesStore } from 'state/supported-features';
import { docsLinks } from 'utils/docs-links';
import { AppFeatures } from 'utils/env';

/**
 * Self-hosted Console whose pipelines are Pipeline resources the Redpanda Operator deploys. The backend
 * bakes `REDPANDA_CONNECT_KUBERNETES` into index.html when `redpandaConnect.kubernetes` is enabled.
 */
export const isSelfHostedPipelines = (): boolean => AppFeatures.REDPANDA_CONNECT_KUBERNETES && !isEmbedded();

// Redpanda Cloud rolls these out with LaunchDarkly. Self-hosted Console has no flag service, so a
// Kubernetes-backed deployment gets all of them.
const SELF_HOSTED_PIPELINE_FLAGS: ReadonlySet<FeatureFlagKey> = new Set<FeatureFlagKey>([
  'enablePipelineDiagrams',
  'enableRpcnVisualEditor',
  'enableRpcnPipelineDrafts',
  'enableRpcnTemplateGallery',
  'enableNewPipelineLogs',
  'enableConnectSlashMenu',
]);

/** A pipeline feature flag, which self-hosted Kubernetes deployments always have on. */
export const isPipelineFeatureEnabled = (flag: FeatureFlagKey): boolean =>
  (isSelfHostedPipelines() && SELF_HOSTED_PIPELINE_FLAGS.has(flag)) || isFeatureFlagEnabled(flag);

/**
 * The pipeline pages with diagrams, the visual editor and drafts, as opposed to the legacy pages. Cloud
 * gates them on a flag in the embedded UI; standalone Console only has them on Kubernetes.
 */
export const isPipelineDiagramsEnabled = (): boolean =>
  isSelfHostedPipelines() || (isEmbedded() && isFeatureFlagEnabled('enablePipelineDiagrams'));

/**
 * Whether pipelines can use `${secrets.NAME}`: Cloud always has a secret store, self-hosted Console only
 * when `secretStore` is configured.
 */
export const usePipelineSecretsAvailable = (): boolean => {
  const secretStore = useSupportedFeaturesStore((s) => s.rpcnSecretsApi);
  return !isSelfHostedPipelines() || secretStore;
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
        kafkaConnect: docsLinks.selfManaged.kafkaConnect,
      }
    : {
        about: docsLinks.cloud.connectAbout,
        gettingStarted: docsLinks.cloud.connectQuickstart,
        components: docsLinks.cloud.connectComponents,
        kafkaConnect: docsLinks.cloud.managedConnectors,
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
