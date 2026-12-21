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

import type { CardStepMetrics } from './step-metrics-card';

// Role colour identities as theme-aware tokens; output has no status token, so it borrows a chart accent.
const SECTION_ACCENT: Record<string, string> = {
  input: 'var(--color-success)',
  processor: 'var(--color-informative)',
  output: 'var(--color-chart-1)',
  resource: 'var(--color-warning)',
};

export function sectionAccent(section?: string): string | undefined {
  return section ? SECTION_ACCENT[section] : undefined;
}

/** The card border that goes with a tint. */
export function stepMetricsBorder(metrics?: CardStepMetrics): string {
  if (!metrics) {
    return '';
  }
  if (metrics.tint === 'slowest') {
    return 'border-destructive';
  }
  if (metrics.tint === 'error') {
    return 'border-destructive/60';
  }
  return metrics.tint === 'high' ? 'border-warning/70' : '';
}
