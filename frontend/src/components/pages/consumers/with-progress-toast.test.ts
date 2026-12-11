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

import { toast } from 'components/redpanda-ui/components/toast/manager';

import { withProgressToast } from './with-progress-toast';
import { afterEach, beforeEach, expect, type Mock, spyOn, test } from 'bun:test';

let add: Mock<typeof toast.add>;
let close: Mock<typeof toast.close>;

beforeEach(() => {
  add = spyOn(toast, 'add');
  close = spyOn(toast, 'close');
});

afterEach(() => {
  add.mockRestore();
  close.mockRestore();
});

function loadingToastId(title: string) {
  expect(add.mock.calls).toEqual([[expect.objectContaining({ type: 'loading', title })]]);
  const [loading] = add.mock.results;
  if (loading?.type !== 'return') {
    throw new Error(`The loading toast "${title}" was not added`);
  }
  expect(loading.value).toEqual(expect.any(String));
  return loading.value;
}

function expectSettledToast(id: string, title: string, type: 'success' | 'error') {
  expect(add).toHaveBeenCalledTimes(2);
  expect(add).toHaveBeenLastCalledWith(expect.objectContaining({ id, title, type }));
  expect(close).not.toHaveBeenCalled();
}

test('updates a single loading notification in place and returns the operation result', async () => {
  const task = Promise.withResolvers<number>();
  const progress = withProgressToast('Applying offsets', () => task.promise);
  const id = loadingToastId('Applying offsets...');

  task.resolve(42);

  await expect(progress).resolves.toBe(42);
  expectSettledToast(id, 'Applying offsets - done', 'success');
});

test.each([
  { label: 'Resetting offsets', title: 'Resetting offsets - failed' },
  {
    label: 'Deleting offsets',
    title: 'Could not delete - denied',
    message: (failure: unknown) => `Could not delete - ${failure instanceof Error ? failure.message : String(failure)}`,
  },
])('settles the $label notification in place and preserves the rejection', async ({ label, title, message }) => {
  const failure = new Error('denied');
  const task = Promise.withResolvers<never>();
  const progress = withProgressToast(label, () => task.promise, message);
  const id = loadingToastId(`${label}...`);

  task.reject(failure);

  await expect(progress).rejects.toBe(failure);
  expectSettledToast(id, title, 'error');
});

test('closes the loading notification on failure when the caller reports the failure itself', async () => {
  const failure = new Error('denied');
  const task = Promise.withResolvers<never>();
  const progress = withProgressToast('Applying offsets', () => task.promise, null);
  const id = loadingToastId('Applying offsets...');

  task.reject(failure);

  await expect(progress).rejects.toBe(failure);
  expect(close).toHaveBeenCalledWith(id);
  expect(add).toHaveBeenCalledTimes(1);
});
