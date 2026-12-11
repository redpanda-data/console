import { createClient, createRouterTransport } from '@connectrpc/connect';
import { beforeEach, expect, onTestFinished, test } from '@rstest/core';
import { renderHook, waitFor } from '@testing-library/react';
import { restUrl, setupRestServer } from 'backend.test-utils';
import { config } from 'config';
import { HttpResponse, http } from 'msw';
import { SecurityService } from 'protogen/redpanda/api/console/v1alpha1/security_pb';
import { overrideForTest } from 'scoped-override.test-utils';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { compareCodeUnits } from 'utils/string';

import { useRefreshUserAccessData } from './use-user-details';
import { AuthenticationMethod } from '../../../../protogen/redpanda/api/console/v1alpha1/authentication_pb';
import { appGlobal } from '../../../../state/app-global';
import { useApiStore, useRolesStore } from '../../../../state/backend-api';
import type { UserData } from '../../../../state/rest-interfaces';

const server = setupRestServer();

function serveAccessData() {
  const reads: string[] = [];
  server.use(
    http.get(restUrl('/acls'), () => {
      reads.push('acls');
      return HttpResponse.json({ aclResources: [], isAuthorizerEnabled: true });
    })
  );
  const transport = createRouterTransport(({ service }) => {
    service(SecurityService, {
      listRoles: () => {
        reads.push('roles');
        return { response: { roles: [{ name: 'viewer' }] } };
      },
      getRole: ({ request }) => {
        reads.push(`members of ${request?.roleName}`);
        return { response: { role: { name: 'viewer' }, members: [{ principal: 'User:alice' }] } };
      },
    });
  });
  overrideForTest(config, { securityClient: createClient(SecurityService, transport) });
  return reads;
}

beforeEach(() => {
  const apiState = useApiStore.getState();
  const rolesState = useRolesStore.getState();
  onTestFinished(() => {
    useApiStore.setState(apiState, true);
    useRolesStore.setState(rolesState, true);
  });
  useSupportedFeaturesStore.setState({ rolesApi: true });
});

test('loads ACLs and roles, then role members, on mount and on every app refresh', async () => {
  const reads = serveAccessData();
  renderHook(() => useRefreshUserAccessData());
  await waitFor(() =>
    expect(useRolesStore.getState().roleMembers.get('viewer')).toMatchObject([{ name: 'alice', principalType: 'User' }])
  );
  expect([...reads].toSorted(compareCodeUnits)).toEqual(['acls', 'members of viewer', 'roles']);
  expect(reads.at(-1)).toBe('members of viewer');

  appGlobal.onRefresh();

  await waitFor(() => expect(reads).toHaveLength(6));
  expect(reads.at(-1)).toBe('members of viewer');
});

const userWithoutAclAccess: UserData = {
  displayName: 'viewer',
  avatarUrl: '',
  authenticationMethod: AuthenticationMethod.UNSPECIFIED,
  canViewConsoleUsers: false,
  canListAcls: false,
  canListQuotas: false,
  canReassignPartitions: false,
  canPatchConfigs: false,
  canCreateRoles: false,
  canManageUsers: false,
  canViewPermissionsList: false,
  canManageLicense: false,
  canViewSchemas: false,
  canCreateSchemas: false,
  canDeleteSchemas: false,
  canManageSchemaRegistry: false,
  canViewDebugBundle: false,
  canListTransforms: false,
  canCreateTransforms: false,
  canDeleteTransforms: false,
};

test('loads nothing until the user may list ACLs', async () => {
  const reads = serveAccessData();
  useApiStore.setState({ userData: userWithoutAclAccess });
  renderHook(() => useRefreshUserAccessData());
  appGlobal.onRefresh();

  useApiStore.setState({ userData: { ...userWithoutAclAccess, canListAcls: true } });
  appGlobal.onRefresh();

  await waitFor(() => expect(reads).toContain('members of viewer'));
  expect(reads).toHaveLength(3);
});
