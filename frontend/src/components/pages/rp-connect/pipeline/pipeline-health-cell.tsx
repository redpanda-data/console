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

import {
  healthSignal,
  type PipelineHealth,
  type PipelineHealthSignal,
  slowestStep,
  stepName,
} from '../utils/pipeline-health';
import { formatLatency, formatRate } from '../utils/step-metrics';

// The row's one-glance signal: errors and a lost connection stand out, traffic stays quiet.
function HealthSummary({ health, signal }: { health: PipelineHealth; signal: PipelineHealthSignal }) {
  if (signal === 'errors') {
    return (
      <Badge size="sm" tone="destructive" variant="subtle">
        {formatRate(health.errors)} errors
      </Badge>
    );
  }
  if (signal === 'disconnected') {
    return (
      <Badge size="sm" tone="warning" variant="subtle">
        Disconnected
      </Badge>
    );
  }
  return (
    <span className="text-body-sm text-muted-foreground tabular-nums">
      {signal === 'idle' ? 'Idle' : `${formatRate(health.received)} in`}
    </span>
  );
}

// Muted text vanishes on the tooltip's fill, so terms dim instead; a long path wraps.
const DetailRow = ({ term, children }: { term: string; children: string }) => (
  <>
    <dt className="whitespace-nowrap opacity-75">{term}</dt>
    <dd className="wrap-anywhere tabular-nums">{children}</dd>
  </>
);

// The tooltip: throughput both ways, errors and lost connections, and where the time goes.
function HealthDetail({ health }: { health: PipelineHealth }) {
  const slowest = slowestStep(health);
  return (
    <div className="flex max-w-xs flex-col gap-1.5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <DetailRow term="In">{formatRate(health.received)}</DetailRow>
        <DetailRow term="Out">{formatRate(health.sent)}</DetailRow>
        {health.errors > 0 ? <DetailRow term="Errors">{formatRate(health.errors)}</DetailRow> : null}
        {health.disconnected > 0 ? (
          <DetailRow term="Disconnected">{`${health.disconnected} ${health.disconnected === 1 ? 'connection' : 'connections'}`}</DetailRow>
        ) : null}
        {slowest ? (
          <DetailRow term="Slowest step">{`${stepName(slowest)} · ≈ ${formatLatency(slowest.nsPerMessage)} per message`}</DetailRow>
        ) : null}
      </dl>
      <span className="opacity-75">Last 5 minutes</span>
    </div>
  );
}

/** A running pipeline's last five minutes in a list row; the detail is its tooltip. */
export function PipelineHealthCell({ health }: { health?: PipelineHealth }) {
  if (!health) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <ElementTooltip content={<HealthDetail health={health} />}>
      <span className="inline-flex" data-testid="pipeline-health">
        <HealthSummary health={health} signal={healthSignal(health)} />
      </span>
    </ElementTooltip>
  );
}
