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
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { type ListSecretsResponse, ListSecretsResponseSchema } from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { listSecrets } from 'protogen/redpanda/api/console/v1alpha1/secret-SecretService_connectquery';
import { Scope, type Secret, SecretSchema } from 'protogen/redpanda/api/dataplane/v1/secret_pb';
import React from 'react';
import { SECRETS_LIST_PAGE_SIZE } from 'react-query/api/secret';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

const { setPageHeader } = rs.hoisted(() => ({ setPageHeader: rs.fn() }));

rs.mock('state/ui-state', () => ({
  uiState: {
    pageTitle: '',
    pageBreadcrumbs: [],
  },
  setPageHeader,
}));

rs.mock('config', () => {
  const actual = rs.requireActual<typeof import('config')>('config');
  return {
    ...actual,
    config: {
      jwt: 'test-jwt-token',
    },
    isFeatureFlagEnabled: rs.fn(() => false),
  };
});

Element.prototype.scrollIntoView = rs.fn();

import { SecretsStoreListPage } from './secrets-store-list-page';

const createListSecretsTransport = (listSecretsMock: ReturnType<typeof rs.fn>) =>
  createRouterTransport(({ rpc }) => {
    rpc(listSecrets, listSecretsMock);
  });

// Hoisted once — 25 rows = 3 pages at the page's hard-coded pageSize of 10.
const PAGINATION_SECRETS_FIXTURE = Array.from({ length: 25 }, (_, index) =>
  create(SecretSchema, {
    id: `test-secret-${index + 1}`,
    labels: { env: 'production' },
    scopes: [Scope.AI_GATEWAY],
  })
);

/** Renders the page against a single-page listSecrets response holding `secrets`. */
const renderListPage = (secrets: Secret[]) => {
  const listSecretsMock = rs.fn().mockReturnValue(
    create(ListSecretsResponseSchema, {
      response: { secrets, nextPageToken: '' },
    })
  );
  const transport = createListSecretsTransport(listSecretsMock);

  renderWithFileRoutes(<SecretsStoreListPage />, { transport });

  return listSecretsMock;
};

const getPaginationButtons = () => ({
  previousButton: screen.getByRole('button', { name: 'Go to previous page' }),
  nextButton: screen.getByRole('button', { name: 'Go to next page' }),
});

async function goToNextPage(user: UserEvent, expectedFooter: string) {
  await user.click(screen.getByRole('button', { name: 'Go to next page' }));

  expect(await screen.findByText(expectedFooter)).toBeVisible();
}

describe('the SecretsStoreListPage', () => {
  test('should call listSecrets on render and display secret IDs', async () => {
    const secret1 = create(SecretSchema, {
      id: 'test-secret-123',
      labels: { env: 'production' },
      scopes: [Scope.AI_GATEWAY, Scope.MCP_SERVER],
    });

    const listSecretsResponse = create(ListSecretsResponseSchema, {
      response: {
        secrets: [secret1],
        nextPageToken: '',
      },
    });

    const listSecretsMock = rs.fn().mockReturnValue(listSecretsResponse);
    const transport = createListSecretsTransport(listSecretsMock);

    renderWithFileRoutes(<SecretsStoreListPage />, { transport });

    expect(await screen.findByText('test-secret-123')).toBeVisible();

    expect(listSecretsMock).toHaveBeenCalledTimes(1);
    const callArgs = listSecretsMock.mock.calls[0];
    expect(callArgs[0]).toMatchObject({
      request: {
        pageSize: SECRETS_LIST_PAGE_SIZE,
        pageToken: '',
      },
    });
  });

  test('replaces the breadcrumbs of the page before', async () => {
    const transport = createListSecretsTransport(
      rs.fn().mockReturnValue(create(ListSecretsResponseSchema, { response: { secrets: [], nextPageToken: '' } }))
    );

    renderWithFileRoutes(<SecretsStoreListPage />, { transport });

    await waitFor(() => {
      expect(setPageHeader).toHaveBeenCalledWith('Secrets Store', [
        { title: 'Secrets Store', linkTo: '/secrets', heading: 'Secrets Store' },
      ]);
    });
  });

  test('follows nextPageToken until all secrets are returned', async () => {
    const pageOne = [
      create(SecretSchema, {
        id: 'page1-first-secret',
        labels: {},
        scopes: [Scope.AI_GATEWAY],
      }),
    ];
    const pageTwo = [
      create(SecretSchema, {
        id: 'page2-pgdb-dsn',
        labels: {},
        scopes: [Scope.AI_GATEWAY],
      }),
    ];

    const listSecretsMock = rs.fn().mockImplementation(({ request }) => {
      if (!request?.pageToken) {
        return create(ListSecretsResponseSchema, {
          response: { secrets: pageOne, nextPageToken: 'page2' },
        });
      }
      return create(ListSecretsResponseSchema, {
        response: { secrets: pageTwo, nextPageToken: '' },
      });
    });
    const transport = createListSecretsTransport(listSecretsMock);

    renderWithFileRoutes(<SecretsStoreListPage />, { transport });

    expect(await screen.findByText('page1-first-secret')).toBeVisible();
    expect(await screen.findByText('page2-pgdb-dsn')).toBeVisible();
    expect(listSecretsMock).toHaveBeenCalledTimes(2);
    expect(listSecretsMock.mock.calls[1][0]).toMatchObject({
      request: { pageSize: SECRETS_LIST_PAGE_SIZE, pageToken: 'page2' },
    });
  });

  test('stops and surfaces an error if the server returns a non-advancing pageToken', async () => {
    const listSecretsMock = rs.fn().mockImplementation(() =>
      create(ListSecretsResponseSchema, {
        response: {
          secrets: [create(SecretSchema, { id: 'looping-secret', scopes: [Scope.AI_GATEWAY] })],
          nextPageToken: 'stuck',
        },
      })
    );
    const transport = createListSecretsTransport(listSecretsMock);

    renderWithFileRoutes(<SecretsStoreListPage />, { transport });

    await waitFor(() => {
      expect(screen.getByText(/Error loading secrets:/i)).toBeVisible();
    });
    // Server returned nextPageToken='stuck' on first call; second call echoed 'stuck' again and the
    // loop bailed out. Anything higher means the guard did not trip.
    expect(listSecretsMock).toHaveBeenCalledTimes(2);
  });

  test('should display empty state when no secrets exist', async () => {
    const listSecretsResponse = create(ListSecretsResponseSchema, {
      response: {
        secrets: [],
        nextPageToken: '',
      },
    });

    const listSecretsMock = rs.fn().mockReturnValue(listSecretsResponse);
    const transport = createListSecretsTransport(listSecretsMock);

    renderWithFileRoutes(<SecretsStoreListPage />, { transport });

    expect(await screen.findByText('No secrets found.')).toBeVisible();
  });

  test('should display loading state while fetching secrets', async () => {
    // The test settles the request itself, so loading lasts exactly until it says so.
    const pendingList = Promise.withResolvers<ListSecretsResponse>();
    const listSecretsMock = rs.fn().mockReturnValue(pendingList.promise);

    const transport = createListSecretsTransport(listSecretsMock);

    renderWithFileRoutes(<SecretsStoreListPage />, { transport });

    expect(screen.getByText('Loading secrets...')).toBeVisible();

    pendingList.resolve(create(ListSecretsResponseSchema, { response: { secrets: [], nextPageToken: '' } }));

    await waitFor(() => {
      expect(screen.queryByText('Loading secrets...')).not.toBeInTheDocument();
    });
  });

  test('should update pagination footer and disable next button on the last page', async () => {
    const user = userEvent.setup();

    renderListPage(PAGINATION_SECRETS_FIXTURE);

    expect(await screen.findByText('Page 1 of 3')).toBeVisible();

    const { previousButton, nextButton } = getPaginationButtons();

    expect(previousButton).toBeDisabled();
    expect(nextButton).toBeEnabled();

    await goToNextPage(user, 'Page 2 of 3');

    expect(getPaginationButtons().previousButton).toBeEnabled();

    await goToNextPage(user, 'Page 3 of 3');

    expect(getPaginationButtons().nextButton).toBeDisabled();
  });

  test('filters secrets by ID via search input', async () => {
    const user = userEvent.setup();

    renderListPage([
      create(SecretSchema, {
        id: 'alpha-secret',
        labels: {},
        scopes: [Scope.AI_GATEWAY],
      }),
      create(SecretSchema, {
        id: 'beta-secret',
        labels: {},
        scopes: [Scope.MCP_SERVER],
      }),
    ]);

    await waitFor(() => {
      expect(screen.getByText('alpha-secret')).toBeVisible();
      expect(screen.getByText('beta-secret')).toBeVisible();
    });

    const filterInput = screen.getByPlaceholderText('Filter by ID...');
    await user.type(filterInput, 'beta');

    await waitFor(() => {
      expect(screen.getByText('beta-secret')).toBeVisible();
      expect(screen.queryByText('alpha-secret')).not.toBeInTheDocument();
    });

    // Clear and verify all rows reappear
    await user.clear(filterInput);

    await waitFor(() => {
      expect(screen.getByText('alpha-secret')).toBeVisible();
      expect(screen.getByText('beta-secret')).toBeVisible();
    });
  });

  test('scope faceted filter filters results', async () => {
    const user = userEvent.setup();

    renderListPage([
      create(SecretSchema, {
        id: 'gateway-secret',
        labels: {},
        scopes: [Scope.AI_GATEWAY],
      }),
      create(SecretSchema, {
        id: 'mcp-secret',
        labels: {},
        scopes: [Scope.MCP_SERVER],
      }),
    ]);

    await waitFor(() => {
      expect(screen.getByText('gateway-secret')).toBeVisible();
      expect(screen.getByText('mcp-secret')).toBeVisible();
    });

    // Click the "Scope" faceted filter button (not the column header one in <thead>)
    const scopeFilterButton = screen.getAllByRole('button', { name: /scope/i }).find((btn) => !btn.closest('thead'))!;
    await user.click(scopeFilterButton);

    // Select the "MCP Server" option from the filter popover
    const mcpOption = await screen.findByRole('option', { name: /mcp server/i });
    await user.click(mcpOption);

    // Only the MCP-scoped secret should remain visible
    await waitFor(() => {
      expect(screen.getByText('mcp-secret')).toBeVisible();
      expect(screen.queryByText('gateway-secret')).not.toBeInTheDocument();
    });
  });
});
