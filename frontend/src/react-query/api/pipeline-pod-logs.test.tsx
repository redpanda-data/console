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

import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError } from '@connectrpc/connect';
import { renderHook, waitFor } from '@testing-library/react';
import {
  type PipelineLogEntry,
  PipelineLogEntrySchema,
  type StreamPipelineLogsResponse,
} from 'protogen/redpanda/api/console/v1alpha1/pipeline_pb';

const { mockConfig } = rs.hoisted(() => ({
  mockConfig: { pipelinesClient: undefined as unknown },
}));

rs.mock('config', () => ({ config: mockConfig }));

import { LIVE_STREAM_ENDED_MESSAGE, usePipelinePodLogs } from './pipeline-pod-logs';

const entry = (message: string, second: number): PipelineLogEntry =>
  create(PipelineLogEntrySchema, {
    message,
    time: timestampFromDate(new Date(Date.UTC(2026, 10, 30, 12, 0, second))),
    instanceId: 'pod-1',
    container: 'connect',
  });

function streamOf(batches: PipelineLogEntry[][], failWith?: Error) {
  return rs.fn(async function* streamPipelineLogs() {
    // Lets the hook subscribe before the first message, as a network stream would.
    await Promise.resolve();
    yield* batches.map((entries) => ({ entries }) as unknown as StreamPipelineLogsResponse);
    if (failWith) {
      throw failWith;
    }
  });
}

describe('usePipelinePodLogs', () => {
  test('reads the recent lines newest first', async () => {
    const stream = streamOf([[entry('first', 1), entry('second', 2)], [entry('third', 3)]]);
    mockConfig.pipelinesClient = { streamPipelineLogs: stream };

    const { result } = renderHook(() => usePipelinePodLogs({ pipelineId: 'p1', live: false, enabled: true }));

    await waitFor(() => expect(result.current.phase).toBeNull());
    expect(result.current.messages.map((m) => (m.value.payload as { message: string }).message)).toEqual([
      'third',
      'second',
      'first',
    ]);
    expect(result.current.error).toBeNull();
    expect(stream).toHaveBeenCalledWith(
      { pipelineId: 'p1', tailLines: 1000, follow: false },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  test('says when a live stream ends, so a stale view is not mistaken for a quiet pipeline', async () => {
    mockConfig.pipelinesClient = { streamPipelineLogs: streamOf([[entry('hello', 1)]]) };

    const { result } = renderHook(() => usePipelinePodLogs({ pipelineId: 'p1', live: true, enabled: true }));

    expect(result.current.phase).toBeNull();
    await waitFor(() => expect(result.current.error).toBe(LIVE_STREAM_ENDED_MESSAGE));
    expect(result.current.messages).toHaveLength(1);
  });

  test('reports a failed stream and keeps what it already read', async () => {
    mockConfig.pipelinesClient = {
      streamPipelineLogs: streamOf(
        [[entry('before', 1)]],
        new ConnectError('pods is forbidden', Code.PermissionDenied)
      ),
    };

    const { result } = renderHook(() => usePipelinePodLogs({ pipelineId: 'p1', live: false, enabled: true }));

    await waitFor(() => expect(result.current.error).toBe('pods is forbidden'));
    expect(result.current.messages).toHaveLength(1);
  });

  test('does nothing while disabled', () => {
    const stream = streamOf([]);
    mockConfig.pipelinesClient = { streamPipelineLogs: stream };

    const { result } = renderHook(() => usePipelinePodLogs({ pipelineId: 'p1', live: false, enabled: false }));

    expect(stream).not.toHaveBeenCalled();
    expect(result.current.phase).toBeNull();
  });
});
