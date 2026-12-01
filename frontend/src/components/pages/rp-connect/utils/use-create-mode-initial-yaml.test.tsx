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

import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import { act, renderHook } from '@testing-library/react';

import { useCreateModeInitialYaml } from './use-create-mode-initial-yaml';
import type { ConnectComponentSpec } from '../types/schema';

rs.mock('state/rpcn-wizard-store', () => ({
  getWizardConnectionData: rs.fn(() => ({
    input: { connectionName: 'generate', connectionType: 'input' },
    output: undefined,
  })),
}));

const GENERATED_YAML = 'input:\n  generate:\n    mapping: "root = {}"';
const mockGenerateYaml = rs.fn(() => GENERATED_YAML);
rs.mock('./yaml', () => ({
  generateYamlFromWizardData: (...args: unknown[]) => mockGenerateYaml(...args),
}));

const fakeComponents = [{ name: 'generate', type: 'input' }] as ConnectComponentSpec[];

describe('useCreateModeInitialYaml', () => {
  let onResolved: ReturnType<typeof rs.fn>;

  beforeEach(() => {
    rs.useFakeTimers();
    onResolved = rs.fn();
    mockGenerateYaml.mockReturnValue(GENERATED_YAML);
  });

  afterEach(() => {
    rs.useRealTimers();
    rs.restoreAllMocks();
  });

  it('does not call onResolved and isInitializing=false when disabled', () => {
    const { result } = renderHook(() =>
      useCreateModeInitialYaml({
        enabled: false,
        isServerlessMode: false,
        components: fakeComponents,
        onResolved,
      })
    );
    expect(onResolved).not.toHaveBeenCalled();
    expect(result.current.isInitializing).toBe(false);
  });

  describe('serverless path', () => {
    it('returns isInitializing=true while waiting for components', () => {
      const { result } = renderHook(() =>
        useCreateModeInitialYaml({
          enabled: true,
          isServerlessMode: true,
          components: [],
          onResolved,
        })
      );
      expect(onResolved).not.toHaveBeenCalled();
      expect(result.current.isInitializing).toBe(true);
    });

    it('calls onResolved with generated YAML once components are loaded', () => {
      const { result } = renderHook(() =>
        useCreateModeInitialYaml({
          enabled: true,
          isServerlessMode: true,
          components: fakeComponents,
          onResolved,
        })
      );
      expect(onResolved).toHaveBeenCalledWith(GENERATED_YAML);
      expect(result.current.isInitializing).toBe(false);
      expect(mockGenerateYaml).toHaveBeenCalledOnce();
    });

    it('times out after timeoutMs and sets isInitializing=false', () => {
      const { result } = renderHook(() =>
        useCreateModeInitialYaml({
          enabled: true,
          isServerlessMode: true,
          components: [],
          onResolved,
          timeoutMs: 1000,
        })
      );
      expect(result.current.isInitializing).toBe(true);

      act(() => {
        rs.advanceTimersByTime(1000);
      });

      expect(result.current.isInitializing).toBe(false);
      expect(onResolved).not.toHaveBeenCalled();
    });

    it('runs generation only once even if rerendered', () => {
      const { rerender } = renderHook(() =>
        useCreateModeInitialYaml({
          enabled: true,
          isServerlessMode: true,
          components: fakeComponents,
          onResolved,
        })
      );
      expect(mockGenerateYaml).toHaveBeenCalledOnce();

      rerender();
      rerender();

      expect(mockGenerateYaml).toHaveBeenCalledOnce();
      expect(onResolved).toHaveBeenCalledOnce();
    });

    it('does not call onResolved when wizard has no data', () => {
      mockGenerateYaml.mockReturnValue('');
      const { result } = renderHook(() =>
        useCreateModeInitialYaml({
          enabled: true,
          isServerlessMode: true,
          components: fakeComponents,
          onResolved,
        })
      );
      expect(onResolved).not.toHaveBeenCalled();
      expect(result.current.isInitializing).toBe(false);
    });
  });

  it('leaves a non-serverless create to the page', () => {
    const { result } = renderHook(() =>
      useCreateModeInitialYaml({ enabled: true, isServerlessMode: false, components: fakeComponents, onResolved })
    );
    expect(onResolved).not.toHaveBeenCalled();
    expect(mockGenerateYaml).not.toHaveBeenCalled();
    expect(result.current.isInitializing).toBe(false);
  });
});
