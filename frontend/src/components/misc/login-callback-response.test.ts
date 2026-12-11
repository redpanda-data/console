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

import { assertLoginCallbackSucceeded } from './login-callback-response';
import { expect, test } from 'bun:test';

test('accepts a successful callback without an identity payload', async () => {
  await expect(assertLoginCallbackSucceeded(new Response(null, { status: 204 }))).resolves.toBeUndefined();
});

test('leaves a successful callback payload unread', async () => {
  const response = new Response('{"displayName":"Example"}');
  await expect(assertLoginCallbackSucceeded(response)).resolves.toBeUndefined();
  expect(response.bodyUsed).toBe(false);
});

test('keeps a failed callback error from the server', async () => {
  const response = Response.json({ message: 'The authorization code expired' }, { status: 401 });
  await expect(assertLoginCallbackSucceeded(response)).rejects.toThrow('The authorization code expired');
});

test('reports a failed callback even if the response is not JSON', async () => {
  const response = new Response('upstream unavailable', { status: 502 });
  await expect(assertLoginCallbackSucceeded(response)).rejects.toThrow('Login callback failed');
});
