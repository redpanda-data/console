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

import { isObject } from 'utils/type-guards';

export async function assertLoginCallbackSucceeded(response: Response): Promise<void> {
  // The server owns the session; the reload fetches the user's identity.
  if (response.ok) {
    return;
  }
  const body: unknown = await response.json().catch(() => undefined);
  throw new Error(isObject(body) && typeof body.message === 'string' ? body.message : 'Login callback failed');
}
