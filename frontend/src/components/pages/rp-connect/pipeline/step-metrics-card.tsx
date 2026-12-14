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

import { ElementTooltip } from 'components/misc/element-tooltip';
import { Badge } from 'components/redpanda-ui/components/badge';
import { cn } from 'components/redpanda-ui/lib/utils';
import { Gauge } from 'lucide-react';
import type { CSSProperties } from 'react';

import { FLOW_METRICS_ROW_H } from '../utils/pipeline-flow-layout';
import type { StepCardSummary } from '../utils/step-metrics';

/** A card's metrics footer, as the canvas hands it to the node. */
export type CardStepMetrics = StepCardSummary & { slowest?: boolean };

// Heat behind the footer: amber for a notable share of the slowest step, red for the slowest and errors.
const TINT_STYLE: Record<StepCardSummary['tint'], CSSProperties | undefined> = {
  none: undefined,
  low: { backgroundColor: 'color-mix(in srgb, var(--color-warning) 10%, var(--color-card))' },
  high: { backgroundColor: 'color-mix(in srgb, var(--color-warning) 24%, var(--color-card))' },
  slowest: { backgroundColor: 'color-mix(in srgb, var(--color-destructive) 16%, var(--color-card))' },
  error: { backgroundColor: 'color-mix(in srgb, var(--color-destructive) 10%, var(--color-card))' },
};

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

/** The metrics row at the foot of a canvas card. */
export const StepMetricsRow = ({ metrics }: { metrics?: CardStepMetrics }) => {
  if (!metrics) {
    return null;
  }
  const strong = metrics.tint === 'slowest' || metrics.tone === 'error';
  return (
    <ElementTooltip content={metrics.description}>
      <div
        className={cn(
          'flex w-full items-center gap-2 border-t border-border/60 px-3 text-body-sm tabular-nums',
          metrics.tone === 'muted' && 'text-muted-foreground',
          strong && 'text-destructive'
        )}
        data-testid="step-metrics-row"
        style={{ height: FLOW_METRICS_ROW_H, ...TINT_STYLE[metrics.tint] }}
      >
        <span aria-hidden className="flex min-w-0 flex-1 items-center gap-2">
          <span className="flex shrink-0 opacity-60">
            <Gauge className="size-3.5" />
          </span>
          <span className={cn('min-w-0 truncate', strong ? 'font-semibold' : 'font-medium')}>{metrics.primary}</span>
          {metrics.chip ? (
            <span className="shrink-0 rounded border border-border/70 bg-background/70 px-1 text-2xs leading-4 text-muted-foreground">
              {metrics.chip}
            </span>
          ) : null}
          {metrics.secondary ? (
            <span className="ml-auto shrink-0 text-muted-foreground">{metrics.secondary}</span>
          ) : null}
        </span>
        <span className="sr-only">{metrics.description}</span>
      </div>
    </ElementTooltip>
  );
};

/** Floats above the slowest step's card. */
export const SlowestStepBadge = ({ show }: { show?: boolean }) =>
  show ? (
    <div className="pointer-events-none absolute -top-7 left-0 z-10">
      <Badge size="sm" tone="destructive" variant="solid">
        Slowest step
      </Badge>
    </div>
  ) : null;
