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

import { timestampDate } from '@bufbuild/protobuf/wkt';
import { ConnectError } from '@connectrpc/connect';
import { config } from 'config';
import type { PipelineLogEntry } from 'protogen/redpanda/api/console/v1alpha1/pipeline_pb';
import { useCallback, useEffect, useState } from 'react';
import type { Payload, TopicMessage } from 'state/rest-interfaces';

import { LOG_FLUSH_INTERVAL_MS, MAX_LIVE_LOG_MESSAGES, type UseLogSearchReturn, ZERO_PROGRESS } from './logs';

/** Lines per container for the recent logs view. */
const POD_LOG_TAIL_LINES = 1000;
/** Lines per container the live view starts with before following. */
const LIVE_TAIL_LINES = 200;
/** The backend ends a live stream after 30 minutes; it can also drop, for example at a proxy. */
export const LIVE_STREAM_ENDED_MESSAGE = 'Live logs stopped. Reconnect to keep following the pipeline.';

const NO_MESSAGES: TopicMessage[] = [];

function logPayload(entry: PipelineLogEntry, time: Date): Record<string, unknown> {
  return {
    ...entry.attributes,
    message: entry.message,
    time: time.toISOString(),
    instance_id: entry.instanceId,
    container: entry.container,
    ...(entry.level ? { level: entry.level } : {}),
    ...(entry.path ? { path: entry.path } : {}),
    ...(entry.label ? { label: entry.label } : {}),
    ...(entry.previous ? { previous_run: true } : {}),
  };
}

const payloadOf = (payload: unknown, encoding: Payload['encoding'], size: number): Payload => ({
  payload,
  isPayloadNull: false,
  encoding,
  schemaId: 0,
  size,
});

/**
 * Shapes a pod log line like a message from the Redpanda Cloud logs topic, so the log explorer renders both
 * the same way. Pod lines have no partition or offset, so the partition is -1 and the offset a unique
 * negative sequence number.
 */
export function podLogEntryToMessage(entry: PipelineLogEntry, sequence: number): TopicMessage {
  const time = entry.time ? timestampDate(entry.time) : new Date(0);
  const payload = logPayload(entry, time);
  const valueJson = JSON.stringify(payload);
  return {
    partitionID: -1,
    offset: -1 - sequence,
    timestamp: time.getTime(),
    compression: 'uncompressed',
    isTransactional: false,
    headers: [],
    key: payloadOf(entry.instanceId, 'text', entry.instanceId.length),
    value: payloadOf(payload, 'json', valueJson.length),
    valueJson,
    valueBinHexPreview: '',
    keyJson: entry.instanceId,
    keyBinHexPreview: '',
  };
}

const newestFirst = (a: TopicMessage, b: TopicMessage) => b.timestamp - a.timestamp || a.offset - b.offset;

type StreamCallbacks = {
  onError: (message: string) => void;
  onDone: () => void;
};

/** Collects streamed lines and hands them over newest first, at most every LOG_FLUSH_INTERVAL_MS. */
class PodLogBuffer {
  private received: TopicMessage[] = [];
  private pending: TopicMessage[] = [];
  private sequence = 0;

  private readonly onMessages: (messages: TopicMessage[]) => void;

  constructor(onMessages: (messages: TopicMessage[]) => void) {
    this.onMessages = onMessages;
  }

  add(entries: PipelineLogEntry[]) {
    for (const entry of entries) {
      this.pending.push(podLogEntryToMessage(entry, this.sequence));
      this.sequence += 1;
    }
  }

  flush = () => {
    if (this.pending.length === 0) {
      return;
    }
    this.received = [...this.pending, ...this.received].sort(newestFirst).slice(0, MAX_LIVE_LOG_MESSAGES);
    this.pending = [];
    this.onMessages(this.received);
  };

  get isEmpty() {
    return this.received.length === 0 && this.pending.length === 0;
  }
}

async function streamIntoBuffer(pipelineId: string, live: boolean, signal: AbortSignal, buffer: PodLogBuffer) {
  const client = config.pipelinesClient;
  if (!client) {
    throw new Error('Pipeline client not configured');
  }
  const stream = client.streamPipelineLogs(
    { pipelineId, tailLines: live ? LIVE_TAIL_LINES : POD_LOG_TAIL_LINES, follow: live },
    { signal }
  );
  for await (const res of stream) {
    buffer.add(res.entries);
  }
}

/** Reads a pipeline's pod logs until the stream ends or is aborted. Reports every outcome through callbacks. */
async function readPodLogs(
  pipelineId: string,
  live: boolean,
  signal: AbortSignal,
  buffer: PodLogBuffer,
  callbacks: StreamCallbacks
) {
  try {
    await streamIntoBuffer(pipelineId, live, signal, buffer);
    buffer.flush();
    if (live && !signal.aborted) {
      callbacks.onError(LIVE_STREAM_ENDED_MESSAGE);
    }
  } catch (e) {
    if (!signal.aborted) {
      buffer.flush();
      callbacks.onError(e instanceof ConnectError ? e.rawMessage : String(e));
    }
  } finally {
    if (!signal.aborted) {
      callbacks.onDone();
    }
  }
}

/**
 * The logs of a self-hosted pipeline's pods, read from Kubernetes through the backend. Recent mode reads
 * the last lines of each container; live mode keeps the stream open, including for pods that start later.
 * Returns the same shape as `useLogSearch`.
 */
export function usePipelinePodLogs({
  pipelineId,
  live,
  enabled,
}: {
  pipelineId: string;
  live: boolean;
  enabled: boolean;
}): UseLogSearchReturn {
  // Lines are kept per source, so switching pipeline or mode never shows the other one's lines.
  const source = `${pipelineId}:${String(live)}`;
  const [result, setResult] = useState<{ source: string; messages: TopicMessage[] }>({ source, messages: NO_MESSAGES });
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [settled, setSettled] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: generation is the refresh trigger
  useEffect(() => {
    setError(null);
    setSettled(false);
    if (!enabled) {
      return;
    }

    const controller = new AbortController();
    // A refresh keeps showing the previous lines until the new read delivers.
    const buffer = new PodLogBuffer((received) => setResult({ source, messages: received }));
    const interval = setInterval(buffer.flush, LOG_FLUSH_INTERVAL_MS);
    // readPodLogs reports its own failures through the error state.
    void readPodLogs(pipelineId, live, controller.signal, buffer, {
      onError: setError,
      onDone: () => {
        clearInterval(interval);
        if (buffer.isEmpty) {
          setResult({ source, messages: NO_MESSAGES });
        }
        setSettled(true);
      },
    });

    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [enabled, live, pipelineId, source, generation]);

  const refresh = useCallback(() => setGeneration((g) => g + 1), []);
  const messages = enabled && result.source === source ? result.messages : NO_MESSAGES;
  // A live stream has nothing to report until a line is written, so it does not count as loading.
  const phase = enabled && !live && !settled ? 'Loading logs...' : null;
  return { messages, phase, error, progress: ZERO_PROGRESS, refresh };
}
