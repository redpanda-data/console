/**
 * Copyright 2025 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import { act, type RenderHookResult, renderHook, waitFor } from '@testing-library/react';
import { toast } from 'components/redpanda-ui/components/toast/manager';
import type { ListMessagesRequest } from 'protogen/redpanda/api/console/v1alpha1/list_messages_pb';
import { aToast, spyOnToasts } from 'test-toasts';

import { type MessageSearchParams, type MessageSearchResult, useMessageSearch } from './use-message-search';
import { messageKey } from '../utils/message-key';

// The hook feeds raw data frames through convertListMessageData; identity-mock it so
// tests can use plain {partitionID, offset} stubs without building full proto payloads.
rs.mock('../../../../../utils/message-converters', () => ({
  convertListMessageData: (value: unknown) => value,
}));

type Frame =
  | { case: 'phase'; value: { phase: string } }
  | { case: 'progress'; value: { bytesConsumed: bigint; messagesConsumed: bigint } }
  | { case: 'done'; value: { bytesConsumed: bigint; elapsedMs: bigint; nextPageToken: string; isCancelled: boolean } }
  | { case: 'error'; value: { message: string } }
  | { case: 'data'; value: { partitionID: number; offset: number } };

const listMessagesMock =
  rs.fn<(request: ListMessagesRequest, options: { signal?: AbortSignal; timeoutMs: number }) => unknown>();

rs.mock('../../../../../config', () => ({
  config: {
    get consoleClient() {
      return { listMessages: listMessagesMock };
    },
  },
}));

const dataFrame = (partitionID: number, offset: number): Frame => ({
  case: 'data',
  value: { partitionID, offset },
});

const doneFrame = (nextPageToken = ''): Frame => ({
  case: 'done',
  value: { bytesConsumed: 1024n, elapsedMs: 42n, nextPageToken, isCancelled: false },
});

/** Builds a listMessages implementation yielding the given frames, capturing call args. */
function scriptStream(...frames: Frame[]) {
  listMessagesMock.mockImplementation((_req: unknown, _opts: { signal?: AbortSignal; timeoutMs: number }) =>
    (function* streamMessages() {
      for (const frame of frames) {
        yield { controlMessage: frame };
      }
    })()
  );
}

/**
 * One-shot listMessages implementation that yields the given frames, then hangs until the
 * returned `release` is called — lets a test hold a stream open mid-flight (so it's still
 * running, not yet at its `finally`) while a second, newer call supersedes it.
 */
function pausedStream(...framesBeforePause: Frame[]) {
  let release = () => {
    // replaced synchronously below
  };
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  listMessagesMock.mockImplementationOnce(() =>
    (async function* streamMessages() {
      for (const frame of framesBeforePause) {
        yield { controlMessage: frame };
      }
      await gate;
    })()
  );
  return () => release();
}

const baseParams: MessageSearchParams = {
  startOffset: -1,
  startTimestamp: -1,
  partitionId: -1,
  maxResults: 50,
  filterInterpreterCode: '',
};

type SearchHookResult = RenderHookResult<MessageSearchResult, unknown>['result'];

/** Renders the hook and runs one search to completion. */
async function startSearch(params = baseParams) {
  const { result } = renderHook(() => useMessageSearch('test-topic'));
  await act(() => result.current.start(params));
  return result;
}

/** Starts a run inside act() without awaiting it, returning the run's promise. */
function startInBackground(result: SearchHookResult) {
  let started: Promise<void> = Promise.resolve();
  act(() => {
    started = result.current.start(baseParams);
  });
  return started;
}

/** Renders the hook with a search already started (not awaited). */
function renderWithRunningSearch() {
  const { result } = renderHook(() => useMessageSearch('test-topic'));
  return { result, started: startInBackground(result) };
}

/** The request the nth `listMessages` call was made with. */
const requestAt = (index: number) => listMessagesMock.mock.calls[index][0];

const toasts = spyOnToasts();
const BACKEND_ERROR_TOAST = 'message-search-backend-error';

describe('useMessageSearch', () => {
  beforeEach(() => {
    listMessagesMock.mockReset();
  });

  describe('results', () => {
    test('collects data frames and finishes with done stats', async () => {
      scriptStream(
        { case: 'phase', value: { phase: 'Consuming messages' } },
        { case: 'progress', value: { bytesConsumed: 512n, messagesConsumed: 2n } },
        dataFrame(0, 1),
        dataFrame(0, 2),
        dataFrame(1, 7),
        doneFrame('token-1')
      );

      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(() => result.current.start(baseParams));

      expect(result.current.messages.map(messageKey)).toEqual(['0-1', '0-2', '1-7']);
      expect(result.current.phase).toBe('done');
      expect(result.current.bytesConsumed).toBe(1024);
      expect(result.current.elapsedMs).toBe(42);
      expect(result.current.nextPageToken).toBe('token-1');
      expect(result.current.error).toBeNull();
    });

    test('loadMore appends using the next page token', async () => {
      scriptStream(dataFrame(0, 1), doneFrame('page-2'));
      const result = await startSearch();
      expect(result.current.nextPageToken).toBe('page-2');

      scriptStream(dataFrame(0, 2), doneFrame(''));
      await act(() => result.current.loadMore(25));

      expect(listMessagesMock).toHaveBeenCalledTimes(2);
      expect(requestAt(1).pageToken).toBe('page-2');
      expect(requestAt(1).pageSize).toBe(25);
      expect(result.current.messages.map(messageKey)).toEqual(['0-1', '0-2']);
      expect(result.current.nextPageToken).toBeNull();
    });

    test('a new start clears previous results', async () => {
      scriptStream(dataFrame(0, 1), doneFrame());
      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(() => result.current.start(baseParams));
      expect(result.current.messages).toHaveLength(1);

      scriptStream(dataFrame(2, 9), doneFrame());
      await act(() => result.current.start(baseParams));
      expect(result.current.messages.map(messageKey)).toEqual(['2-9']);
    });

    test('start with append:true keeps previous results (live tail restarting after hitting maxResults)', async () => {
      scriptStream(dataFrame(0, 1), doneFrame());
      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(() => result.current.start(baseParams, { live: true }));
      expect(result.current.messages).toHaveLength(1);

      scriptStream(dataFrame(0, 2), doneFrame());
      await act(() => result.current.start(baseParams, { live: true, append: true }));
      expect(result.current.messages.map(messageKey)).toEqual(['0-1', '0-2']);
    });

    test('a superseded run must not finalize state (phase/backendPhase/messages) after a newer run replaces it', async () => {
      const releaseA = pausedStream(dataFrame(0, 1));
      const { result, started: startA } = renderWithRunningSearch();
      await waitFor(() => expect(result.current.phase).toBe('streaming'));

      // B replaces A while A is still paused mid-stream (not yet at its `finally`).
      const releaseB = pausedStream();
      startInBackground(result);
      expect(result.current.phase).toBe('connecting');

      // A's abort now resolves (on a later microtask, as it would for a real aborted fetch) —
      // its `finally` runs after B has already taken over.
      await act(async () => {
        releaseA();
        await startA;
      });

      // B's in-progress state must survive; A's stale completion must not have overwritten it.
      expect(result.current.phase).toBe('connecting');

      releaseB(); // let B settle so it doesn't dangle past the test
      await waitFor(() => expect(result.current.phase).toBe('done'));
    });

    test('loadLargeMessage replaces the matching row in place', async () => {
      scriptStream(dataFrame(0, 1), dataFrame(0, 2), doneFrame());
      const result = await startSearch();

      listMessagesMock.mockImplementation(() =>
        (async function* streamMessages() {
          await Promise.resolve();
          yield { controlMessage: { case: 'data', value: { partitionID: 0, offset: 2, reloaded: true } } };
        })()
      );
      await act(() => result.current.loadLargeMessage(0, 2));

      const replaced = result.current.messages[1] as { reloaded?: boolean };
      expect(replaced.reloaded).toBe(true);
      // The one-off fetch must lift the size limit and request the raw payload
      expect(listMessagesMock.mock.calls.at(-1)?.[0]).toMatchObject({
        ignoreMaxSizeLimit: true,
        includeOriginalRawPayload: true,
        maxResults: 1,
      });
    });
  });

  describe('failures', () => {
    test('stream failure surfaces as error state', async () => {
      listMessagesMock.mockImplementation(() =>
        (async function* streamMessages() {
          await Promise.resolve();
          yield { controlMessage: dataFrame(0, 1) };
          throw new Error('connection lost');
        })()
      );

      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(async () => {
        await expect(result.current.start(baseParams)).rejects.toThrow('connection lost');
      });

      expect(result.current.error?.message).toBe('connection lost');
      // Data received before the failure is kept
      expect(result.current.messages).toHaveLength(1);
    });

    // Regression: `start()` used to resolve identically whether the stream completed cleanly
    // or failed outright, so a caller that restarts on completion (live tail) couldn't tell a
    // hard failure apart from a normal finish and looped on it at RTT speed. `start()` must now
    // reject when the stream actually failed.
    test('start() rejects on a real stream failure, not just resolve-and-setError', async () => {
      listMessagesMock.mockImplementation(() =>
        (async function* streamMessages() {
          await Promise.resolve();
          throw new Error('connection lost');
        })()
      );

      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(async () => {
        await expect(result.current.start(baseParams)).rejects.toThrow('connection lost');
      });
      expect(result.current.phase).toBe('done');
    });

    // A backend `error` frame doesn't necessarily mean the request failed (e.g. "N partitions
    // offline") — same rule the legacy engine applies. When `done` still follows, it's toasted
    // but must not reject or leave the error state set, otherwise a single offline partition
    // breaks live tail's retry budget and shows a false error alongside real rows in paged mode.
    test('start() does not reject on a backend `error` frame when `done` still follows', async () => {
      scriptStream({ case: 'error', value: { message: 'N partitions offline' } }, doneFrame());

      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(async () => {
        await expect(result.current.start(baseParams)).resolves.toBeUndefined();
      });
      expect(result.current.error).toBeNull();
      expect(toasts).toHaveBeenCalledWith(aToast('error', 'Backend error', { description: 'N partitions offline' }));
    });

    test('lists a search’s distinct backend errors in one toast that the next search closes', async () => {
      const closes = rs.spyOn(toast, 'close');
      const partitionError = (message: string): Frame => ({ case: 'error', value: { message } });
      scriptStream(partitionError('partition 3 offline'), partitionError('partition 7 offline'), doneFrame());
      const result = await startSearch();
      expect(toasts).toHaveBeenLastCalledWith(
        aToast('error', 'Backend errors', {
          id: BACKEND_ERROR_TOAST,
          description: 'partition 3 offline; partition 7 offline',
        })
      );

      const closedBefore = closes.mock.calls.length;
      scriptStream(doneFrame());
      await act(() => result.current.start(baseParams));
      expect(closes.mock.calls.slice(closedBefore)).toEqual([[BACKEND_ERROR_TOAST]]);
      closes.mockRestore();
    });

    // Without a following `done`, the error frame was the last thing the stream said before
    // ending — that's the genuinely fatal case, and callers that auto-restart on completion
    // (live tail) must still be able to tell it apart from a clean finish.
    test('start() rejects on a backend `error` control frame when the stream ends without `done`', async () => {
      scriptStream({ case: 'error', value: { message: 'permission denied' } });

      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(async () => {
        await expect(result.current.start(baseParams)).rejects.toThrow('permission denied');
      });
      expect(result.current.error?.message).toBe('permission denied');
    });

    test('start() does not reject when stopped deliberately (abort is not a failure)', async () => {
      const releaseA = pausedStream(dataFrame(0, 1));
      const { result } = renderHook(() => useMessageSearch('test-topic'));

      let startPromise: Promise<void> = Promise.resolve();
      act(() => {
        startPromise = result.current.start(baseParams);
      });
      await waitFor(() => expect(result.current.phase).toBe('streaming'));

      act(() => {
        result.current.stop();
      });
      await act(async () => {
        releaseA();
        await expect(startPromise).resolves.toBeUndefined();
      });
    });
  });

  describe('live tail and timeouts', () => {
    test('live mode marks arriving rows as new', async () => {
      scriptStream(dataFrame(0, 5), dataFrame(0, 6), doneFrame());
      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(() => result.current.start({ ...baseParams, startOffset: -3 }, { live: true }));

      expect(result.current.newKeys.has('0-5')).toBe(true);
      expect(result.current.newKeys.has('0-6')).toBe(true);
    });

    test('non-live paged searches do not flash rows', async () => {
      scriptStream(dataFrame(0, 5), doneFrame());
      const { result } = renderHook(() => useMessageSearch('test-topic'));
      await act(() => result.current.start(baseParams));
      expect(result.current.newKeys.size).toBe(0);
    });

    test('uses the long timeout for live and filtered streams, short otherwise', async () => {
      const { result } = renderHook(() => useMessageSearch('test-topic'));

      scriptStream(doneFrame());
      await act(() => result.current.start(baseParams));
      expect(listMessagesMock.mock.calls[0][1].timeoutMs).toBe(30 * 1000);

      scriptStream(doneFrame());
      await act(() => result.current.start({ ...baseParams, filterInterpreterCode: 'cmV0dXJuIHRydWU=' }));
      expect(listMessagesMock.mock.calls[1][1].timeoutMs).toBe(30 * 60 * 1000);

      scriptStream(doneFrame());
      await act(() => result.current.start(baseParams, { live: true }));
      expect(listMessagesMock.mock.calls[2][1].timeoutMs).toBe(30 * 60 * 1000);
    });
  });
});
