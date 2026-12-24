import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { act, renderHook } from '@testing-library/react';

import { useLogMessages } from './use-log-messages';
import type { MessageSearchRequest } from '../state/backend-api';
import type { TopicMessage } from '../state/rest-interfaces';

/** Every search the hook started, in order. */
const { searches } = rs.hoisted(() => ({ searches: [] as ReturnType<typeof createFakeSearch>[] }));

rs.mock('../state/backend-api', () => ({ createMessageSearch: createFakeSearch }));

function createFakeSearch() {
  const { promise, resolve, reject } = Promise.withResolvers<TopicMessage[]>();
  const search = {
    messages: [] as TopicMessage[],
    startSearch: rs.fn((_request: MessageSearchRequest, signal?: AbortSignal) => {
      signal?.addEventListener('abort', () => resolve(search.messages));
      return promise;
    }),
    // A stopped stream still resolves, with what it had read so far.
    stopSearch: rs.fn(() => resolve(search.messages)),
    resolve,
    reject,
  };
  searches.push(search);
  return search;
}

const record = (offset: number, text = `record ${offset}`) =>
  ({ partitionID: 0, offset, valueJson: text }) as TopicMessage;

const flush = () => act(() => Promise.resolve());

const pollStream = () =>
  act(() => {
    rs.advanceTimersByTime(200);
  });

async function renderLogs() {
  const hook = renderHook(({ name }) => useLogMessages('logs', name), { initialProps: { name: 'orders' } });
  await flush();
  searches[0].messages.push(record(1, 'truncated'));
  pollStream();
  return hook;
}

const texts = (messages: TopicMessage[]) => messages.map((m) => m.valueJson);

beforeEach(() => {
  rs.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});

afterEach(() => {
  rs.useRealTimers();
  searches.length = 0;
});

test('shows messages while they stream in, and leaves the table alone between them', async () => {
  const { result } = await renderLogs();
  expect(texts(result.current.messages)).toEqual(['truncated']);
  expect(result.current.isComplete).toBe(false);

  const { messages } = result.current;
  pollStream();
  expect(result.current.messages).toBe(messages);
});

test('stops polling once the search has ended', async () => {
  const { result } = await renderLogs();
  await act(() => searches[0].resolve(searches[0].messages));
  expect(result.current.isComplete).toBe(true);
  expect(rs.getTimerCount()).toBe(0);
});

test('keeps a fully loaded message through later messages and the end of the search', async () => {
  const { result } = await renderLogs();
  await act(async () => {
    const loading = result.current.loadLargeMessage(0, 1);
    searches[1].resolve([record(1, 'full')]);
    await loading;
  });
  expect(texts(result.current.messages)).toEqual(['full']);

  searches[0].messages.push(record(2));
  pollStream();
  expect(texts(result.current.messages)).toEqual(['full', 'record 2']);

  await act(() => searches[0].resolve(searches[0].messages));
  expect(texts(result.current.messages)).toEqual(['full', 'record 2']);
});

test('refuses the next message when the requested one is gone', async () => {
  const { result } = await renderLogs();
  const loading = result.current.loadLargeMessage(0, 1);
  searches[1].resolve([record(2)]);
  await expect(loading).rejects.toThrow("Couldn't load the full message");
  expect(texts(result.current.messages)).toEqual(['truncated']);
});

test.each([
  ['refresh', (hook: Awaited<ReturnType<typeof renderLogs>>) => hook.result.current.refresh()],
  ['another name', (hook: Awaited<ReturnType<typeof renderLogs>>) => hook.rerender({ name: 'payments' })],
])('%s drops everything the previous search still delivers', async (_, restart) => {
  const hook = await renderLogs();
  const loading = hook.result.current.loadLargeMessage(0, 1);
  act(() => restart(hook));
  await act(() => loading);

  expect(searches[0].stopSearch).toHaveBeenCalled();
  expect(hook.result.current).toMatchObject({ messages: [], isComplete: false });
});

test('ends the search when it fails, keeping what had arrived, until the next refresh', async () => {
  const { result } = await renderLogs();
  await act(() => searches[0].reject(new Error('broker unavailable')));
  expect(texts(result.current.messages)).toEqual(['truncated']);
  expect(result.current).toMatchObject({ isComplete: true, error: 'broker unavailable' });

  act(() => result.current.refresh());
  expect(result.current).toEqual(expect.objectContaining({ messages: [], isComplete: false }));
  expect(result.current.error).toBeUndefined();
});

test('treats a logs topic that does not exist yet as empty, not as a failure', async () => {
  const { result } = await renderLogs();
  await act(() =>
    searches[0].reject(new Error('failed to get metadata for topic logs: UNKNOWN_TOPIC_OR_PARTITION: not hosted here'))
  );
  expect(result.current.isComplete).toBe(true);
  expect(result.current.error).toBeUndefined();
});

test('stops the search and the poller on unmount', async () => {
  const { unmount } = await renderLogs();
  unmount();
  expect(searches[0].stopSearch).toHaveBeenCalled();
  expect(rs.getTimerCount()).toBe(0);
});
