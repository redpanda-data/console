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

import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { describe, expect, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { createACL } from 'protogen/redpanda/api/dataplane/v1/acl-ACLService_connectquery';
import { createRole } from 'protogen/redpanda/api/dataplane/v1/security-SecurityService_connectquery';
import { anyToast, aToast, spyOnToasts } from 'test-toasts';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

import RoleCreatePage from './role-create-page';

type Failures = { role?: ConnectError; acl?: ConnectError };

async function createAnalyticsRole(failures: Failures) {
  const roles: (string | undefined)[] = [];
  const aclPrincipals: string[] = [];
  const transport = createRouterTransport(({ rpc }) => {
    rpc(createRole, ({ role }) => {
      roles.push(role?.name);
      if (failures.role) {
        throw failures.role;
      }
      return {};
    });
    rpc(createACL, ({ principal }) => {
      aclPrincipals.push(principal);
      if (failures.acl) {
        throw failures.acl;
      }
      return {};
    });
  });
  const user = userEvent.setup();
  const { router } = renderWithFileRoutes(<RoleCreatePage />, { initialLocation: '/security/roles/create', transport });

  await user.type(await screen.findByTestId('shared-principal-input'), 'analytics');
  await user.click(screen.getByTestId('mode-allow-all-button-0'));
  await user.click(screen.getByTestId('submit-acl-button'));
  return { roles, aclPrincipals, router };
}

describe('the RoleCreatePage', () => {
  test('reports ACLs that could not be added to the created role', async () => {
    const toasts = spyOnToasts();
    const { aclPrincipals } = await createAnalyticsRole({
      acl: new ConnectError('not allowed to alter ACLs', Code.PermissionDenied),
    });

    await waitFor(() =>
      expect(toasts).toHaveBeenCalledWith(aToast('error', expect.stringContaining('not allowed to alter ACLs')))
    );
    expect(toasts).toHaveBeenCalledWith(aToast('success', 'Role "analytics" created'));
    expect(aclPrincipals).toEqual(['RedpandaRole:analytics']);
  });

  test('skips the ACLs when the role create fails', async () => {
    const toasts = spyOnToasts();
    const { roles, aclPrincipals, router } = await createAnalyticsRole({
      role: new ConnectError('already exists', Code.AlreadyExists),
    });

    await waitFor(() => expect(toasts).toHaveBeenCalledWith(anyToast('error')));
    expect(roles).toEqual(['analytics']);
    expect(aclPrincipals).toEqual([]);
    expect(router.state.location.pathname).toBe('/security/roles/create');
  });
});
