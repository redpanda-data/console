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

const { mockIsEmbedded, mockIsFeatureFlagEnabled, mockAppFeatures } = rs.hoisted(() => ({
  mockIsEmbedded: rs.fn(() => false),
  mockIsFeatureFlagEnabled: rs.fn((_flag: string) => false),
  mockAppFeatures: { REDPANDA_CONNECT_KUBERNETES: false },
}));

rs.mock('config', () => ({
  isEmbedded: () => mockIsEmbedded(),
  isFeatureFlagEnabled: (flag: string) => mockIsFeatureFlagEnabled(flag),
}));
rs.mock('utils/env', () => ({ AppFeatures: mockAppFeatures }));

import { Feature, useSupportedFeaturesStore } from 'state/supported-features';
import { renderHook } from 'test-utils';

import {
  isPipelineFeatureEnabled,
  isSelfHostedPipelines,
  pipelineDocsLinks,
  usePipelineSecretsAvailable,
} from './pipeline-experience';

/** Loads endpoint compatibility, with or without the secret store; `null` leaves it unloaded. */
const secretsAvailable = (secretStore: boolean | null) => {
  if (secretStore !== null) {
    useSupportedFeaturesStore.getState().setEndpointCompatibility({
      kafkaVersion: '',
      endpoints: [{ endpoint: Feature.SecretService.endpoint, method: 'POST', isSupported: secretStore }],
    });
  }
  return renderHook(() => usePipelineSecretsAvailable()).result.current;
};

describe('pipeline experience', () => {
  beforeEach(() => {
    mockIsEmbedded.mockReturnValue(false);
    mockIsFeatureFlagEnabled.mockClear().mockImplementation(() => false);
    mockAppFeatures.REDPANDA_CONNECT_KUBERNETES = false;
  });

  const initialFeatures = useSupportedFeaturesStore.getState();
  afterEach(() => {
    useSupportedFeaturesStore.setState(initialFeatures, true);
  });

  test('self-hosted Kubernetes pipelines get the full experience and the Connect docs', () => {
    mockAppFeatures.REDPANDA_CONNECT_KUBERNETES = true;

    expect(isSelfHostedPipelines()).toBe(true);
    expect(isPipelineFeatureEnabled('enableRpcnPipelineDrafts')).toBe(true);
    expect(pipelineDocsLinks().components).toBe('https://docs.redpanda.com/connect/components');
  });

  test('standalone Console gets every pipeline feature without flags', () => {
    expect(isSelfHostedPipelines()).toBe(false);
    expect(isPipelineFeatureEnabled('enableRpcnPipelineDrafts')).toBe(true);
    expect(isPipelineFeatureEnabled('enableNewPipelineLogs')).toBe(true);
    expect(mockIsFeatureFlagEnabled).not.toHaveBeenCalled();
    expect(pipelineDocsLinks().components).toContain('/cloud-data-platform/');
    expect(pipelineDocsLinks().about).toBe('https://docs.redpanda.com/connect/home/');
    expect(pipelineDocsLinks().gettingStarted).toBe('https://docs.redpanda.com/connect/home/');
  });

  test('embedded Console follows the Redpanda Cloud flags', () => {
    mockIsEmbedded.mockReturnValue(true);
    // The feature only exists standalone; an embedded Console never takes the self-hosted path.
    mockAppFeatures.REDPANDA_CONNECT_KUBERNETES = true;

    expect(isSelfHostedPipelines()).toBe(false);
    expect(isPipelineFeatureEnabled('enableRpcnPipelineDrafts')).toBe(false);

    mockIsFeatureFlagEnabled.mockImplementation((flag) => flag === 'enableRpcnPipelineDrafts');
    expect(isPipelineFeatureEnabled('enableRpcnPipelineDrafts')).toBe(true);
    expect(isPipelineFeatureEnabled('enableNewPipelineLogs')).toBe(false);
    expect(pipelineDocsLinks().about).toContain('/cloud-data-platform/');
    expect(pipelineDocsLinks().gettingStarted).toContain('/cloud-data-platform/');
  });

  test('standalone pipelines use secrets only once the backend reports a secret store', () => {
    mockAppFeatures.REDPANDA_CONNECT_KUBERNETES = true;
    // Before endpoint compatibility loads, most services read as supported, but not the secret store.
    expect(secretsAvailable(null)).toBe(false);
    expect(secretsAvailable(false)).toBe(false);
    expect(secretsAvailable(true)).toBe(true);

    // A Redpanda Cloud dataplane browsed without the Cloud UI serves no secret store either.
    mockAppFeatures.REDPANDA_CONNECT_KUBERNETES = false;
    expect(secretsAvailable(false)).toBe(false);
  });

  test('embedded pipelines always have the Redpanda Cloud secret store', () => {
    mockIsEmbedded.mockReturnValue(true);
    expect(secretsAvailable(false)).toBe(true);
  });
});
