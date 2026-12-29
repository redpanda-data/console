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

import { createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, test } from '@rstest/core';
import { listACLs } from 'protogen/redpanda/api/dataplane/v1/acl-ACLService_connectquery';
import { useRolesStore } from 'state/backend-api';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

import { UserRoleTags } from './user-role-tags';

type Members = { name: string; principalType: 'User' | 'Group' }[];

function renderTags(props: Parameters<typeof UserRoleTags>[0], roles: Record<string, Members> = {}) {
  useRolesStore.setState({ roleMembers: new Map(Object.entries(roles)) });
  const aclPrincipals: (string | undefined)[] = [];
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listACLs, ({ filter }) => {
      aclPrincipals.push(filter?.principal);
      return {};
    });
  });
  renderWithFileRoutes(<UserRoleTags {...props} />, { transport });
  return { aclPrincipals };
}

describe('the UserRoleTags', () => {
  beforeEach(() => {
    useSupportedFeaturesStore.setState({ rolesApi: true });
  });

  test.each([
    { props: { userName: 'alice' }, principal: 'User:alice' },
    { props: { userName: 'engineering', principalType: 'Group' as const }, principal: 'Group:engineering' },
  ])('asks for the ACLs of $principal', async ({ props, principal }) => {
    const { aclPrincipals } = renderTags(props);

    await waitFor(() => expect(aclPrincipals).toEqual([principal]));
  });

  test('shows the roles a user belongs to', () => {
    renderTags({ userName: 'alice' }, { viewer: [{ name: 'alice', principalType: 'User' }] });

    expect(screen.getByText('RedpandaRole:viewer')).toBeInTheDocument();
  });

  test('tells a group from a user with the same name', () => {
    renderTags(
      { userName: 'engineering', principalType: 'Group' },
      {
        viewer: [{ name: 'engineering', principalType: 'User' }],
        admin: [{ name: 'engineering', principalType: 'Group' }],
      }
    );

    expect(screen.getByText('RedpandaRole:admin')).toBeInTheDocument();
    expect(screen.queryByText('RedpandaRole:viewer')).not.toBeInTheDocument();
  });
});
