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

import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { aToast, spyOnToasts } from 'test-toasts';

const { createRoleMock, createAclsMock, navigateMock } = rs.hoisted(() => ({
  createRoleMock: rs.fn(),
  createAclsMock: rs.fn(),
  navigateMock: rs.fn(),
}));

rs.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
}));

rs.mock('../../../../state/ui-state', () => ({
  setPageHeader: rs.fn(),
}));

rs.mock('../../../../react-query/api/acl', () => ({
  useCreateAcls: () => ({ createAcls: createAclsMock }),
}));

rs.mock('../../../../react-query/api/security', () => ({
  useCreateRoleMutation: () => ({ mutateAsync: createRoleMock }),
}));

rs.mock('../acls/create-acl', () => ({
  default: ({ onSubmit }: { onSubmit: (principal: string, host: string, rules: []) => Promise<void> }) => (
    <button onClick={() => onSubmit('RedpandaRole:analytics', '*', [])} type="button">
      Create
    </button>
  ),
}));

import RoleCreatePage from './role-create-page';

describe('the RoleCreatePage', () => {
  beforeEach(() => {
    rs.clearAllMocks();
    createRoleMock.mockResolvedValue({});
    navigateMock.mockResolvedValue(undefined);
  });

  test('reports a failure to add ACLs to the created role', async () => {
    const toasts = spyOnToasts();
    createAclsMock.mockRejectedValue(new Error('cache refresh failed'));
    const user = userEvent.setup();
    render(<RoleCreatePage />);

    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(toasts).toHaveBeenCalledWith(
        aToast('error', 'Failed to create ACLs for role "analytics"', { description: 'cache refresh failed' })
      );
    });
    expect(navigateMock).not.toHaveBeenCalled();
  });

  test('skips the ACLs when the role create fails', async () => {
    createRoleMock.mockRejectedValue(new Error('already exists'));
    const user = userEvent.setup();
    render(<RoleCreatePage />);

    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(createRoleMock).toHaveBeenCalledTimes(1);
    });
    expect(createAclsMock).not.toHaveBeenCalled();
  });
});
