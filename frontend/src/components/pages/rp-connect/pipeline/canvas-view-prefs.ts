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

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** How the read-only inspector shows a node's configuration. */
export type ConfigViewMode = 'fields' | 'yaml';

type CanvasViewPrefs = {
  legendOpen: boolean;
  configView: ConfigViewMode;
  metricsDetailsOpen: boolean;
  /** Lists the defaults of advanced fields too. */
  advancedDefaults: boolean;
  setLegendOpen: (open: boolean) => void;
  setConfigView: (mode: ConfigViewMode) => void;
  setMetricsDetailsOpen: (open: boolean) => void;
  setAdvancedDefaults: (show: boolean) => void;
};

/** The Visual tab's view choices, kept across nodes and visits. */
export const useCanvasViewPrefs = create<CanvasViewPrefs>()(
  persist(
    (set) => ({
      legendOpen: true,
      configView: 'fields',
      metricsDetailsOpen: false,
      advancedDefaults: false,
      setLegendOpen: (legendOpen) => set({ legendOpen }),
      setConfigView: (configView) => set({ configView }),
      setMetricsDetailsOpen: (metricsDetailsOpen) => set({ metricsDetailsOpen }),
      setAdvancedDefaults: (advancedDefaults) => set({ advancedDefaults }),
    }),
    {
      name: 'rpcn-canvas-view',
      partialize: ({ legendOpen, configView, metricsDetailsOpen, advancedDefaults }) => ({
        legendOpen,
        configView,
        metricsDetailsOpen,
        advancedDefaults,
      }),
    }
  )
);
