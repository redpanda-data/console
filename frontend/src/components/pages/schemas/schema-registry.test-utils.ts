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

import { afterAll, afterEach, beforeAll } from '@rstest/core';
import { config, createAuthInjectingFetch } from 'config';
import type { HttpHandler } from 'msw';
import { HttpNetworkFrame } from 'msw/experimental';
import { setupServer } from 'msw/node';
import { cleanup } from 'test-utils';

export const schemaTestUrl = new URL(`${config.restBasePath}/schema-registry`, window.location.href).href;

export function setupSchemaTestServer(...handlers: HttpHandler[]) {
  const server = setupServer(...handlers);
  const guardedFetch = globalThis.fetch;
  const originalFetch = config.fetch;

  beforeAll(() => {
    server.listen({
      async onUnhandledFrame({ frame }) {
        if (frame instanceof HttpNetworkFrame) {
          await guardedFetch(frame.data.request);
        }
        throw new Error('Unexpected network frame in schema registry tests');
      },
    });
    config.fetch = createAuthInjectingFetch((input, init) => globalThis.fetch(input, init));
  });

  afterEach(() => {
    cleanup();
    server.resetHandlers();
  });

  afterAll(() => {
    config.fetch = originalFetch;
    server.close();
  });

  return server;
}
