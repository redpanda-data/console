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

import { isServerless } from 'config';
import { useEffect, useMemo } from 'react';
import { useLogSearch } from 'react-query/api/logs';
import type { TopicMessage } from 'state/rest-interfaces';

import type { PipelineFlowNode } from '../utils/pipeline-flow-parser';
import { groupStepErrors, logNodeIndex, type StepErrorGroup, type StepLogRecord } from '../utils/step-errors';
import type { StepBinding } from '../utils/step-metrics';

/** How often the latest logs are read again while they show. */
export const STEP_ERRORS_POLL_MS = 30_000;

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

function logRecordOf(message: TopicMessage): StepLogRecord {
  const payload = message.value?.payload;
  const fields = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  return {
    time: message.timestamp,
    level: text(fields.level),
    message: text(fields.message),
    path: text(fields.path),
    label: text(fields.label),
  };
}

export type StepErrors = {
  /** Steps with errors first. */
  groups: StepErrorGroup[];
  byNode: ReadonlyMap<string, StepErrorGroup>;
  bindings: ReadonlyMap<string, StepBinding>;
  /** Reading the logs. */
  searching: boolean;
  /** No read has finished yet, so an empty list means nothing yet. */
  loading: boolean;
  error: string | null;
  refresh: () => void;
};

// Reads again every STEP_ERRORS_POLL_MS while enabled.
function usePoll(enabled: boolean, refresh: () => void) {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const id = setInterval(refresh, STEP_ERRORS_POLL_MS);
    return () => clearInterval(id);
  }, [enabled, refresh]);
}

/** The pipeline's latest error and warning log lines, by the canvas node they came from. */
export function useStepErrors({
  pipelineId,
  sinceMs,
  bindings,
  nodes,
  enabled,
}: {
  pipelineId: string;
  sinceMs?: number;
  bindings: ReadonlyMap<string, StepBinding>;
  nodes: PipelineFlowNode[];
  enabled: boolean;
}): StepErrors {
  const { messages, historyPending, historyFetching, error, refresh } = useLogSearch({
    pipelineId,
    live: false,
    enabled,
    serverless: isServerless(),
  });
  usePoll(enabled && !historyFetching, refresh);
  const groups = useMemo(
    () =>
      groupStepErrors(
        messages.map(logRecordOf),
        logNodeIndex(bindings),
        nodes.map((node) => node.id),
        sinceMs
      ),
    [messages, bindings, nodes, sinceMs]
  );
  const byNode = useMemo(
    () => new Map(groups.flatMap((group): [string, StepErrorGroup][] => (group.nodeId ? [[group.nodeId, group]] : []))),
    [groups]
  );
  return { groups, byNode, bindings, searching: historyFetching, loading: historyPending, error, refresh };
}
