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
import { useEffect, useMemo, useState } from 'react';
import { useLogSearch } from 'react-query/api/logs';
import type { TopicMessage } from 'state/rest-interfaces';

import type { PipelineFlowNode } from '../utils/pipeline-flow-parser';
import { groupStepErrors, logNodeIndex, type StepErrorGroup, type StepLogRecord } from '../utils/step-errors';
import { bindStepMetrics, type StepBinding } from '../utils/step-metrics';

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

// A poll re-reads with the last result showing, so only the first read is a load.
function useFirstReadDone(searching: boolean): boolean {
  const [done, setDone] = useState(false);
  const [wasSearching, setWasSearching] = useState(searching);
  if (wasSearching !== searching) {
    setWasSearching(searching);
    if (!searching) {
      setDone(true);
    }
  }
  return done;
}

/** The pipeline's latest error and warning log lines, by the canvas node they came from. */
export function useStepErrors({
  pipelineId,
  yaml,
  nodes,
  enabled,
}: {
  pipelineId: string;
  yaml: string;
  nodes: PipelineFlowNode[];
  enabled: boolean;
}): StepErrors {
  const { messages, phase, error, refresh } = useLogSearch({
    pipelineId,
    live: false,
    enabled,
    serverless: isServerless(),
  });
  usePoll(enabled, refresh);
  const bindings = useMemo(() => bindStepMetrics(yaml, nodes), [yaml, nodes]);
  const groups = useMemo(
    () =>
      groupStepErrors(
        messages.map(logRecordOf),
        logNodeIndex(bindings),
        nodes.map((node) => node.id)
      ),
    [messages, bindings, nodes]
  );
  const searching = phase !== null;
  const settled = useFirstReadDone(searching);
  const byNode = useMemo(
    () => new Map(groups.flatMap((group): [string, StepErrorGroup][] => (group.nodeId ? [[group.nodeId, group]] : []))),
    [groups]
  );
  return { groups, byNode, bindings, searching, loading: !(settled || error), error, refresh };
}
