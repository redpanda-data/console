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
import {
  groupStepErrors,
  isErrorRecord,
  logNodeIndex,
  type StepErrorGroup,
  type StepLogRecord,
} from '../utils/step-errors';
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

/** The page, canvas and error list share one log read and one poll timer. */
export function useStepLogHistory(pipelineId: string | undefined, poll: boolean) {
  const enabled = Boolean(pipelineId);
  const { messages, historyPending, historyFetching, error, refresh } = useLogSearch({
    pipelineId: pipelineId ?? '',
    live: false,
    enabled,
    serverless: isServerless(),
  });
  usePoll(enabled && poll && !historyFetching, refresh);
  const records = useMemo(() => messages.map(logRecordOf), [messages]);
  const hasErrors = useMemo(() => records.some(isErrorRecord), [records]);
  return { records, hasErrors, searching: historyFetching, loading: historyPending, error, refresh };
}

export type StepLogHistory = ReturnType<typeof useStepLogHistory>;

/** Only parse and match paths while the canvas or error list needs them. */
export function useStepErrors({
  records,
  sinceMs,
  bindings,
  nodes,
}: {
  records?: StepLogRecord[];
  sinceMs?: number;
  bindings: ReadonlyMap<string, StepBinding>;
  nodes: PipelineFlowNode[];
}) {
  const groups = useMemo(
    () =>
      groupStepErrors(
        records ?? [],
        logNodeIndex(bindings),
        nodes.map((node) => node.id),
        sinceMs
      ),
    [records, bindings, nodes, sinceMs]
  );
  const byNode = useMemo(
    () => new Map(groups.flatMap((group): [string, StepErrorGroup][] => (group.nodeId ? [[group.nodeId, group]] : []))),
    [groups]
  );
  return { groups, byNode, bindings };
}
