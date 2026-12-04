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

const { mockIsEmbedded, mockIsFeatureFlagEnabled } = rs.hoisted(() => ({
  mockIsEmbedded: rs.fn(() => false),
  mockIsFeatureFlagEnabled: rs.fn((_flag: string) => false),
}));

rs.mock('config', () => ({
  isEmbedded: () => mockIsEmbedded(),
  isFeatureFlagEnabled: (flag: string) => mockIsFeatureFlagEnabled(flag),
}));

import { Feature, useSupportedFeaturesStore } from 'state/supported-features';
import { renderHook } from 'test-utils';

import { isPipelineFeatureEnabled, usePipelineSecretsAvailable } from './pipeline-experience';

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
  });

  const initialFeatures = useSupportedFeaturesStore.getState();
  afterEach(() => {
    useSupportedFeaturesStore.setState(initialFeatures, true);
  });

  test('standalone Console gets every pipeline feature without flags', () => {
    expect(isPipelineFeatureEnabled('enableRpcnPipelineDrafts')).toBe(true);
    expect(isPipelineFeatureEnabled('enableNewPipelineLogs')).toBe(true);
    expect(mockIsFeatureFlagEnabled).not.toHaveBeenCalled();
  });

  test('embedded Console follows the Redpanda Cloud flags', () => {
    mockIsEmbedded.mockReturnValue(true);
    expect(isPipelineFeatureEnabled('enableRpcnPipelineDrafts')).toBe(false);

    mockIsFeatureFlagEnabled.mockImplementation((flag) => flag === 'enableRpcnPipelineDrafts');
    expect(isPipelineFeatureEnabled('enableRpcnPipelineDrafts')).toBe(true);
    expect(isPipelineFeatureEnabled('enableNewPipelineLogs')).toBe(false);
  });

  test('standalone pipelines use secrets only once the backend reports a secret store', () => {
    // Before endpoint compatibility loads, most services read as supported, but not the secret store.
    expect(secretsAvailable(null)).toBe(false);
    expect(secretsAvailable(false)).toBe(false);
    expect(secretsAvailable(true)).toBe(true);
  });

  test('embedded pipelines always have the Redpanda Cloud secret store', () => {
    mockIsEmbedded.mockReturnValue(true);
    expect(secretsAvailable(false)).toBe(true);
  });
});
