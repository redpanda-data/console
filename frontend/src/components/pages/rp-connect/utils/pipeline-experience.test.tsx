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

import {
  isPipelineDiagramsEnabled,
  isPipelineFeatureEnabled,
  isSelfHostedPipelines,
  pipelineDocsLinks,
} from './pipeline-experience';

describe('pipeline experience', () => {
  beforeEach(() => {
    mockIsEmbedded.mockReturnValue(false);
    mockIsFeatureFlagEnabled.mockImplementation(() => false);
    mockAppFeatures.REDPANDA_CONNECT_KUBERNETES = false;
  });

  test('self-hosted Kubernetes pipelines get the full experience without flags', () => {
    mockAppFeatures.REDPANDA_CONNECT_KUBERNETES = true;

    expect(isSelfHostedPipelines()).toBe(true);
    expect(isPipelineDiagramsEnabled()).toBe(true);
    expect(isPipelineFeatureEnabled('enableRpcnVisualEditor')).toBe(true);
    expect(isPipelineFeatureEnabled('enableRpcnPipelineDrafts')).toBe(true);
    expect(isPipelineFeatureEnabled('enableNewPipelineLogs')).toBe(true);
    // Not part of the self-hosted experience: it needs a Prometheus-backed observability service.
    expect(isPipelineFeatureEnabled('enableDataplaneObservability')).toBe(false);
    expect(pipelineDocsLinks().components).toBe('https://docs.redpanda.com/connect/components');
  });

  test('embedded Console keeps the Redpanda Cloud flags', () => {
    mockIsEmbedded.mockReturnValue(true);
    // The feature only exists standalone; an embedded Console never takes the self-hosted path.
    mockAppFeatures.REDPANDA_CONNECT_KUBERNETES = true;

    expect(isSelfHostedPipelines()).toBe(false);
    expect(isPipelineDiagramsEnabled()).toBe(false);
    expect(isPipelineFeatureEnabled('enableRpcnVisualEditor')).toBe(false);

    mockIsFeatureFlagEnabled.mockImplementation((flag) => flag === 'enablePipelineDiagrams');
    expect(isPipelineDiagramsEnabled()).toBe(true);
    expect(pipelineDocsLinks().components).toContain('/cloud-data-platform/');
  });

  test('standalone Console without Kubernetes pipelines keeps the legacy pages', () => {
    mockIsFeatureFlagEnabled.mockImplementation(() => true);

    expect(isSelfHostedPipelines()).toBe(false);
    expect(isPipelineDiagramsEnabled()).toBe(false);
  });
});
