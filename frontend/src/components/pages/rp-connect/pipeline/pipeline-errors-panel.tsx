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

import { timestampMs } from '@bufbuild/protobuf/wkt';
import type { ComponentName } from 'assets/connectors/component-logo-map';
import { Alert, AlertDescription } from 'components/redpanda-ui/components/alert';
import { Badge } from 'components/redpanda-ui/components/badge';
import { Button } from 'components/redpanda-ui/components/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from 'components/redpanda-ui/components/empty';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from 'components/redpanda-ui/components/item';
import { Skeleton } from 'components/redpanda-ui/components/skeleton';
import { cn } from 'components/redpanda-ui/lib/utils';
import { RefreshButton } from 'components/ui/refresh-button';
import { Box, CircleCheck, Workflow } from 'lucide-react';
import type { Pipeline } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { useMemo } from 'react';

import { relativeAgeLabel } from './draft-copy';
import { type StepErrors, useStepErrors } from './use-step-errors';
import { ConnectorLogo } from '../onboarding/connector-logo';
import { type PipelineFlowNode, parsePipelineFlowTree } from '../utils/pipeline-flow-parser';
import { errorCountText, type StepErrorGroup, type StepLogMessage } from '../utils/step-errors';
import { bindStepMetrics, type StepBinding } from '../utils/step-metrics';

/** How many of a step's distinct messages show before the rest are counted. */
const MESSAGES_SHOWN = 5;

const LEVEL_TONE = { error: 'destructive', warn: 'warning' } as const;
const LEVEL_LABEL = { error: 'Error', warn: 'Warning' } as const;

// One distinct message: its level, its latest text, how often and how lately it was logged.
function MessageRow({ message }: { message: StepLogMessage }) {
  return (
    <li className="flex items-start gap-3 py-2" data-testid="step-error-message">
      <Badge size="sm" tone={LEVEL_TONE[message.level]} variant="subtle">
        {LEVEL_LABEL[message.level]}
      </Badge>
      <span className="min-w-0 flex-1 font-mono text-body-sm wrap-break-word whitespace-pre-wrap">{message.text}</span>
      <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums">
        {message.count > 1 ? `×${message.count} · ` : ''}
        {relativeAgeLabel(message.lastTime)}
      </span>
    </li>
  );
}

// What a group is called: the node's `label:`, else its component, else the pipeline as a whole.
function groupName(group: StepErrorGroup, node: PipelineFlowNode | undefined): string {
  if (node) {
    return node.labelText ?? node.label;
  }
  return group.label ?? 'Pipeline';
}

function StepErrorItem({
  group,
  node,
  binding,
  onOpenStep,
}: {
  group: StepErrorGroup;
  node?: PipelineFlowNode;
  binding?: StepBinding;
  onOpenStep?: (binding: StepBinding) => void;
}) {
  const hidden = group.messages.length - MESSAGES_SHOWN;
  return (
    <Item data-testid="step-error-group" size="sm" variant="outline">
      <ItemMedia>
        {node ? (
          <ConnectorLogo className="size-5" fallback={Box} name={node.label as ComponentName} />
        ) : (
          <Workflow className="size-5" />
        )}
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          {groupName(group, node)}
          <Badge size="sm" tone={group.errors > 0 ? 'destructive' : 'warning'} variant="subtle">
            {errorCountText(group)}
          </Badge>
        </ItemTitle>
        <ItemDescription>
          {[
            node?.labelText ? node.label : undefined,
            group.path ?? 'No component',
            group.beforeUpdate ? 'Before last update' : undefined,
          ]
            .filter(Boolean)
            .join(' · ')}
        </ItemDescription>
      </ItemContent>
      {binding && onOpenStep ? (
        <ItemActions>
          <Button onClick={() => onOpenStep(binding)} size="sm" variant="outline">
            Show on canvas
          </Button>
        </ItemActions>
      ) : null}
      <ul className="basis-full divide-y divide-border/60 border-t border-border/60">
        {group.messages.slice(0, MESSAGES_SHOWN).map((message) => (
          <MessageRow key={`${message.level}-${message.text}`} message={message} />
        ))}
        {hidden > 0 ? (
          <li className="py-2 text-body-sm text-muted-foreground">
            {hidden} more {hidden === 1 ? 'message' : 'messages'} in the Monitor tab’s logs
          </li>
        ) : null}
      </ul>
    </Item>
  );
}

/** How many of a step's distinct messages its inspector shows. */
const INSPECTOR_MESSAGES_SHOWN = 3;

/** The inspector's view of a step's latest error and warning log lines. */
export function StepLogsSection({ group }: { group: StepErrorGroup }) {
  const hidden = group.messages.length - INSPECTOR_MESSAGES_SHOWN;
  return (
    <section
      aria-label="Recent log errors"
      className="flex shrink-0 flex-col gap-1 border-b border-border px-4 py-3"
      data-testid="step-logs-section"
    >
      <div className="flex items-center gap-2">
        <h4 className="text-body-sm font-medium">Recent log errors</h4>
        <Badge size="sm" tone={group.errors > 0 ? 'destructive' : 'warning'} variant="subtle">
          {errorCountText(group)}
        </Badge>
      </div>
      <ul className="divide-y divide-border/60">
        {group.messages.slice(0, INSPECTOR_MESSAGES_SHOWN).map((message) => (
          <MessageRow key={`${message.level}-${message.text}`} message={message} />
        ))}
      </ul>
      {hidden > 0 ? (
        <p className="text-body-sm text-muted-foreground">
          {hidden} more {hidden === 1 ? 'message' : 'messages'} in the Errors tab
        </p>
      ) : null}
    </section>
  );
}

function ErrorsBody({
  errors,
  nodes,
  onOpenStep,
}: {
  errors: StepErrors;
  nodes: PipelineFlowNode[];
  onOpenStep?: (binding: StepBinding) => void;
}) {
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  if (errors.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errors.error}</AlertDescription>
      </Alert>
    );
  }
  if (errors.groups.length === 0) {
    return errors.loading ? (
      <div className="flex flex-col gap-3" data-testid="step-errors-loading">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    ) : (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleCheck />
          </EmptyMedia>
          <EmptyTitle>No errors or warnings</EmptyTitle>
          <EmptyDescription>None in the pipeline’s latest log lines.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {errors.groups.map((group) => (
        <StepErrorItem
          binding={group.nodeId ? errors.bindings.get(group.nodeId) : undefined}
          group={group}
          key={group.key}
          node={group.nodeId ? byId.get(group.nodeId) : undefined}
          onOpenStep={onOpenStep}
        />
      ))}
    </div>
  );
}

/** The Errors tab: the pipeline's latest error and warning logs, by the step they came from. */
export function PipelineErrorsPanel({
  pipeline,
  onOpenStep,
}: {
  pipeline: Pick<Pipeline, 'id' | 'configYaml' | 'updateTime'>;
  /** Opens the Visual tab with the step selected. */
  onOpenStep?: (binding: StepBinding) => void;
}) {
  const { nodes } = useMemo(() => parsePipelineFlowTree(pipeline.configYaml), [pipeline.configYaml]);
  const bindings = useMemo(() => bindStepMetrics(pipeline.configYaml, nodes), [pipeline.configYaml, nodes]);
  const errors = useStepErrors({
    pipelineId: pipeline.id,
    sinceMs: pipeline.updateTime && timestampMs(pipeline.updateTime),
    bindings,
    nodes,
    enabled: true,
  });
  return (
    <div className="flex flex-col gap-4 p-6" data-testid="pipeline-errors-panel">
      <div className="flex items-center gap-2">
        <h3 className="text-heading-md">Errors and warnings</h3>
        <span className={cn('text-body-sm text-muted-foreground', errors.groups.length === 0 && 'sr-only')}>
          From the latest log lines, by the step that logged them
        </span>
        <span className="ml-auto flex">
          <RefreshButton loading={errors.searching} onClick={errors.refresh} size="icon-sm" />
        </span>
      </div>
      <ErrorsBody errors={errors} nodes={nodes} onOpenStep={onOpenStep} />
    </div>
  );
}
