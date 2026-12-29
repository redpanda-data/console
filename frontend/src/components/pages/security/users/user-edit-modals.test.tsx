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
import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from 'components/redpanda-ui/components/tooltip';
import type { UpdateRoleMembershipRequest } from 'protogen/redpanda/api/dataplane/v1/security_pb';
import {
  listRoles,
  updateRoleMembership,
} from 'protogen/redpanda/api/dataplane/v1/security-SecurityService_connectquery';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { anyToast, spyOnToasts } from 'test-toasts';
import { render, screen, waitFor } from 'test-utils';

import { ChangeRolesModal } from './user-edit-modals';

function renderModal() {
  const updates: UpdateRoleMembershipRequest[] = [];
  const setIsOpen = rs.fn();
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listRoles, () => ({ roles: [{ name: 'readers' }] }));
    rpc(updateRoleMembership, (request) => {
      updates.push(request);
      throw new ConnectError('permission denied', Code.PermissionDenied);
    });
  });
  render(
    <TooltipProvider>
      <ChangeRolesModal isOpen setIsOpen={setIsOpen} userName="alice" />
    </TooltipProvider>,
    { transport }
  );
  return { setIsOpen, updates };
}

describe('the ChangeRolesModal', () => {
  beforeEach(() => {
    useSupportedFeaturesStore.setState({ rolesApi: true });
  });

  test('stays open without a success toast when a membership update fails', async () => {
    const toasts = spyOnToasts();
    const user = userEvent.setup();
    const { setIsOpen, updates } = renderModal();

    await user.click(await screen.findByRole('button', { name: 'Remove readers' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(toasts).toHaveBeenCalledWith(anyToast('error')));
    expect(updates).toMatchObject([{ roleName: 'readers', remove: [{ principal: 'alice' }] }]);
    expect(toasts).not.toHaveBeenCalledWith(anyToast('success'));
    expect(setIsOpen).not.toHaveBeenCalled();
  });
});
