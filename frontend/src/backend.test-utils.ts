// Copyright 2026 Redpanda Data, Inc.

import {
  type ConnectRouter,
  createClient,
  createConnectRouter,
  createRouterTransport,
  type ServiceImpl,
} from '@connectrpc/connect';
import { createFetchHandler } from '@connectrpc/connect/protocol';
import { afterAll, afterEach, beforeAll, beforeEach } from '@rstest/core';
import { config, createAuthInjectingFetch } from 'config';
import { type HttpHandler, http } from 'msw';
import { HttpNetworkFrame } from 'msw/experimental';
import { setupServer } from 'msw/node';
import { ConsoleService } from 'protogen/redpanda/api/console/v1alpha1/console_service_pb';
import { overrideForTest } from 'scoped-override.test-utils';
import { cleanup } from 'test-utils';

export const restUrl = (path: string) => new URL(`${config.restBasePath}${path}`, window.location.href).href;

/** Serves the REST API to every test in the file. A request without a handler fails its test. */
export function setupRestServer(...handlers: HttpHandler[]) {
  const server = setupServer(...handlers);
  const guardedFetch = globalThis.fetch;

  beforeAll(() => {
    server.listen({
      async onUnhandledFrame({ frame }) {
        if (frame instanceof HttpNetworkFrame) {
          await guardedFetch(frame.data.request);
        }
        throw new Error('Unexpected network frame');
      },
    });
  });

  beforeEach(() => {
    overrideForTest(config, { fetch: createAuthInjectingFetch((input, init) => globalThis.fetch(input, init)) });
  });

  afterEach(() => {
    cleanup();
    server.resetHandlers();
  });

  afterAll(() => {
    server.close();
  });

  return server;
}

/** Request handlers that answer Connect calls to `baseUrl` over HTTP, for a client that builds its own transport. */
export function connectHandlers(baseUrl: string, routes: (router: ConnectRouter) => void) {
  const router = createConnectRouter();
  routes(router);
  return router.handlers.map((handler) => {
    const handle = createFetchHandler(handler);
    return http.post(baseUrl + handler.requestPath, ({ request }) => handle(request));
  });
}

/** Points `config.consoleClient` at an in-memory Console service until the current test ends. */
export function serveConsole(implementation: Partial<ServiceImpl<typeof ConsoleService>>) {
  const transport = createRouterTransport(({ service }) => {
    service(ConsoleService, implementation);
  });
  overrideForTest(config, { consoleClient: createClient(ConsoleService, transport) });
}
