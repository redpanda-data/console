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

import { create } from '@bufbuild/protobuf';
import { createRouterTransport } from '@connectrpc/connect';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from '@rstest/core';
import { waitFor } from '@testing-library/react';
import { ListShadowLinksResponseSchema } from 'protogen/redpanda/api/console/v1alpha1/shadowlink_pb';
import { listShadowLinks } from 'protogen/redpanda/api/console/v1alpha1/shadowlink-ShadowLinkService_connectquery';
import { overrideForTest } from 'scoped-override.test-utils';

const browserHost = window as Window & { BASE_URL?: string };
const originalBase = Object.getOwnPropertyDescriptor(browserHost, 'BASE_URL');
const originalLocation = window.location.href;

const loadPageUnderBase = () =>
  Promise.all([import('config'), import('test-utils'), import('./shadowlink-create-page')]);
let modules: Awaited<ReturnType<typeof loadPageUnderBase>>;

beforeAll(async () => {
  browserHost.BASE_URL = '/console/';
  modules = await loadPageUnderBase();
});

afterAll(() => {
  if (originalBase) {
    Object.defineProperty(browserHost, 'BASE_URL', originalBase);
  } else {
    Reflect.deleteProperty(browserHost, 'BASE_URL');
  }
});

beforeEach(() => {
  window.history.replaceState({}, '', '/clusters/abc/shadowlinks/create');
});

afterEach(() => {
  window.history.replaceState({}, '', originalLocation);
});

test('the embedded create page redirects to the standalone path under the configured base', async () => {
  const [{ config }, { renderWithFileRoutes }, { ShadowLinkCreatePage }] = modules;
  overrideForTest(config, { jwt: 'embedded-test-token' });

  renderWithFileRoutes(<ShadowLinkCreatePage />, {
    initialLocation: '/shadowlinks/create',
    transport: createRouterTransport(({ rpc }) => {
      rpc(listShadowLinks, () => create(ListShadowLinksResponseSchema, { shadowLinks: [] }));
    }),
  });
  await waitFor(() => expect(window.location.pathname).toBe('/console/shadowlinks/create'));
});
