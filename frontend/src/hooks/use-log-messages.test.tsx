import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { act, renderHook } from '@testing-library/react';
import type { MessageSearch, MessageSearchRequest } from 'state/backend-api';
import { CompressionType, type Payload, type TopicMessage } from 'state/rest-interfaces';
import { decodeBase64 } from 'utils/utils';

import { useLogMessages } from './use-log-messages';

const { searches } = rs.hoisted(() => ({ searches: [] as ReturnType<typeof createSearch>[] }));
rs.mock('state/backend-api', () => ({ createMessageSearch: createSearch }));

function buildPayload(payload: string): Payload {
  return { payload, isPayloadNull: false, encoding: 'text', schemaId: 0, size: payload.length };
}

function buildMessage(offset: number, key: string, value: string): TopicMessage {
  return {
    partitionID: 0,
    offset,
    timestamp: 1_700_000_000_000 + offset,
    compression: CompressionType.Uncompressed,
    isTransactional: false,
    headers: [],
    key: buildPayload(key),
    value: buildPayload(value),
    valueJson: JSON.stringify(value),
    valueBinHexPreview: '',
    keyJson: JSON.stringify(key),
    keyBinHexPreview: '',
  };
}

function createSearch() {
  const { promise, resolve, reject } = Promise.withResolvers<TopicMessage[]>();
  const search = {
    messages: [] as TopicMessage[],
    resolve,
    reject,
    startSearch: rs.fn((_request: MessageSearchRequest, _signal?: AbortSignal) => promise),
    stopSearch: rs.fn(),
  };
  searches.push(search);
  return search;
}

function start(search: MessageSearch, request: MessageSearchRequest) {
  return search.startSearch(request);
}

async function renderLogs(name = 'orders') {
  const hook = renderHook(() => useLogMessages('__redpanda.connect.logs', name, start));
  await act(() => Promise.resolve());
  return hook;
}

function tick() {
  act(() => {
    rs.advanceTimersByTime(200);
  });
}

beforeEach(() => {
  rs.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});

afterEach(() => {
  rs.useRealTimers();
  searches.length = 0;
});

async function renderFirstRow() {
  const { result } = await renderLogs();
  const [stream] = searches;
  const preview = buildMessage(1, 'orders', 'preview');
  stream.messages.push(preview);
  tick();
  expect(result.current.messages).toStrictEqual([preview]);
  return { result, stream };
}

test('keeps the same table while idle and releases the poller on completion', async () => {
  const { result, stream } = await renderFirstRow();
  const idle = result.current;
  tick();
  expect(result.current).toBe(idle);
  await act(() => stream.resolve(stream.messages));
  expect(result.current.isComplete).toBe(true);
  expect(rs.getTimerCount()).toBe(0);
});

test('shows a sliding window even if the number of rows stays the same', async () => {
  const { result, stream } = await renderFirstRow();
  const next = buildMessage(2, 'orders', 'second');
  stream.messages[0] = next;
  tick();
  expect(result.current.messages).toStrictEqual([next]);
});

test('keeps the expanded payload when the next batch arrives and the stream ends', async () => {
  const { result, stream } = await renderFirstRow();
  const full = buildMessage(1, 'orders', 'full');
  const next = buildMessage(2, 'orders', 'next');
  await act(async () => {
    const load = result.current.loadLargeMessage(0, 1);
    searches[1].resolve([full]);
    await load;
  });
  expect(result.current.messages).toStrictEqual([full]);
  stream.messages.push(next);
  tick();
  expect(result.current.messages).toStrictEqual([full, next]);
  await act(() => stream.resolve(stream.messages));
  expect(result.current.messages).toStrictEqual([full, next]);
});

test('never substitutes a different record if a requested offset has disappeared', async () => {
  const { result } = await renderFirstRow();
  const load = result.current.loadLargeMessage(0, 1);
  searches[1].resolve([buildMessage(2, 'orders', 'different')]);
  await expect(load).rejects.toThrow("Couldn't load the requested message");
  expect(result.current.messages[0].offset).toBe(1);
});

async function refreshDuringLoad() {
  const { result, stream } = await renderFirstRow();
  const load = result.current.loadLargeMessage(0, 1);
  const payload = searches[1];
  await act(() => result.current.refresh());
  expect(payload.startSearch.mock.calls[0][1]?.aborted).toBe(true);
  return { result, stream, payload, load };
}

test('refresh aborts the payload load and ignores both late completions', async () => {
  const { result, stream, payload, load } = await refreshDuringLoad();
  const next = buildMessage(1, 'orders', 'new');
  searches[2].messages.push(next);
  tick();
  await act(async () => {
    stream.resolve(stream.messages);
    payload.resolve([buildMessage(1, 'orders', 'old')]);
    await load;
  });
  expect(result.current.messages).toStrictEqual([next]);
  expect(result.current.isComplete).toBe(false);
});

test('a cancelled payload request does not surface an error on the new search', async () => {
  const { payload, load } = await refreshDuringLoad();
  payload.reject(new Error('Cancelled'));
  await expect(load).resolves.toBeUndefined();
});

test('preserves non-ASCII log keys and quotes them as a single string', async () => {
  await renderLogs('東京 "orders"');
  const [request] = searches[0].startSearch.mock.calls[0];
  expect(decodeBase64(request.filterInterpreterCode)).toBe('return key == "東京 \\"orders\\"";');
});
