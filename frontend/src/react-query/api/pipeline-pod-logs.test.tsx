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
import { act, renderHook, waitFor } from '@testing-library/react';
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

/** A stream that delivers its lines once `release` is called. */
function deferredStream() {
  let release: (batches: PipelineLogEntry[][]) => void = () => undefined;
  const ready = new Promise<PipelineLogEntry[][]>((resolve) => {
    release = resolve;
  });
  async function* stream() {
    const batches = await ready;
    yield* batches.map((entries) => ({ entries }) as unknown as StreamPipelineLogsResponse);
  }
  return { stream, release: (batches: PipelineLogEntry[][]) => release(batches) };
}

/** Answers the hook's reads with `streams`, in turn. */
function clientReading(...streams: (() => AsyncGenerator<StreamPipelineLogsResponse>)[]) {
  const streamPipelineLogs = rs.fn();
  for (const stream of streams) {
    streamPipelineLogs.mockImplementationOnce(stream);
  }
  mockConfig.pipelinesClient = { streamPipelineLogs };
}

const settled = (result: { current: { phase: string | null } }) =>
  waitFor(() => expect(result.current.phase).toBeNull());

const messagesOf = (messages: { value: { payload: unknown } }[]) =>
  messages.map((m) => (m.value.payload as { message: string }).message);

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

  test('keeps the previous lines while a refresh reads', async () => {
    const next = deferredStream();
    clientReading(streamOf([[entry('old', 1)]]), next.stream);
    const { result } = renderHook(() => usePipelinePodLogs({ pipelineId: 'p1', live: false, enabled: true }));
    await settled(result);

    act(() => result.current.refresh());
    expect(result.current.phase).toBe('Loading logs...');
    expect(messagesOf(result.current.messages)).toEqual(['old']);
    next.release([[entry('new', 2)]]);
    await waitFor(() => expect(messagesOf(result.current.messages)).toEqual(['new']));
  });

  test('empties the lines when a refresh finds none', async () => {
    clientReading(streamOf([[entry('old', 1)]]), streamOf([]));
    const { result } = renderHook(() => usePipelinePodLogs({ pipelineId: 'p1', live: false, enabled: true }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.messages).toEqual([]));
  });

  test('loads again after live mode is turned off', async () => {
    const recentAgain = deferredStream();
    clientReading(streamOf([[entry('recent', 1)]]), deferredStream().stream, recentAgain.stream);
    const { result, rerender } = renderHook(
      ({ live }) => usePipelinePodLogs({ pipelineId: 'p1', live, enabled: true }),
      { initialProps: { live: false } }
    );
    await settled(result);

    rerender({ live: true });
    rerender({ live: false });
    await waitFor(() => expect(result.current.phase).toBe('Loading logs...'));
    recentAgain.release([[entry('recent', 1)]]);
    await settled(result);
  });

  test('does nothing while disabled', () => {
    const stream = streamOf([]);
    mockConfig.pipelinesClient = { streamPipelineLogs: stream };

    const { result } = renderHook(() => usePipelinePodLogs({ pipelineId: 'p1', live: false, enabled: false }));

    expect(stream).not.toHaveBeenCalled();
    expect(result.current.phase).toBeNull();
  });
});
