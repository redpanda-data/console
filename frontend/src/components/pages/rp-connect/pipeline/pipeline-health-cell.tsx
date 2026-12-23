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

import { Badge } from 'components/redpanda-ui/components/badge';
import { Button } from 'components/redpanda-ui/components/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from 'components/redpanda-ui/components/popover';
import { ChevronDown } from 'lucide-react';
import { useContext } from 'react';

import { PipelineHealthContext } from './use-pipeline-health';
import {
  busiestStep,
  healthSignal,
  type PipelineHealth,
  type PipelineHealthSignal,
  stepName,
} from '../utils/pipeline-health';
import { formatLatency, formatRate } from '../utils/step-metrics';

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
  if (signal === 'idle') {
    return 'Idle';
  }
  return signal === 'outgoing' ? `${formatRate(health.sent)} out` : `${formatRate(health.received)} in`;
}

const DetailRow = ({ term, children }: { term: string; children: string }) => (
  <>
    <dt className="text-muted-foreground">{term}</dt>
    <dd className="text-right wrap-anywhere tabular-nums">{children}</dd>
  </>
);

function HealthDetail({ health }: { health: PipelineHealth }) {
  const busiest = busiestStep(health);
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <DetailRow term="Messages in">{formatRate(health.received)}</DetailRow>
        <DetailRow term="Messages out">{formatRate(health.sent)}</DetailRow>
        {health.errors > 0 ? <DetailRow term="Errors">{formatRate(health.errors)}</DetailRow> : null}
        {health.disconnected > 0 ? (
          <DetailRow term="Disconnected now">{`${health.disconnected} ${health.disconnected === 1 ? 'connection' : 'connections'}`}</DetailRow>
        ) : null}
      </dl>
      {busiest ? (
        <div className="border-t pt-2">
          <div className="text-muted-foreground">Busiest step</div>
          <div className="font-mono wrap-anywhere">{stepName(busiest)}</div>
          <div>≈ {formatLatency(busiest.nsPerInput)} per input message</div>
        </div>
      ) : null}
    </>
  );
}

export function PipelineHealthCell({ id, name }: { id: string; name: string }) {
  const activity = useContext(PipelineHealthContext);
  if (typeof activity === 'string') {
    return (
      <span className="text-body-sm text-muted-foreground">{activity === 'loading' ? 'Loading…' : 'Unavailable'}</span>
    );
  }
  const health = activity.get(id);
  const signal = health && healthSignal(health);
  if (!(health && signal) || signal === 'unknown') {
    return <span className="text-body-sm text-muted-foreground">No data</span>;
  }
  return (
    <Popover>
      <PopoverTrigger openOnHover render={<Button size="xs" variant="ghost" />}>
        <span className="sr-only">Activity for {name}, </span>
        <HealthSummary health={health} signal={signal} />
        <ChevronDown aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-w-[calc(100vw-2rem)]">
        <div className="flex flex-col gap-2 text-body-sm whitespace-normal">
          <PopoverTitle className="wrap-anywhere">{name}</PopoverTitle>
          <span className="text-muted-foreground">Last 5 minutes</span>
          <HealthDetail health={health} />
        </div>
      </PopoverContent>
    </Popover>
  );
}
