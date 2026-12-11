import { expect, onTestFinished, test } from '@rstest/core';
import { overrideForTest } from 'scoped-override.test-utils';
import { useApiStore } from 'state/backend-api';
import type { UserData } from 'state/rest-interfaces';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { renderWithFileRoutes, screen } from 'test-utils';

import ClusterHealthOverview from './cluster-health-overview';

test.each([
  { canViewDebugBundle: true, links: ['/debug-bundle'] },
  { canViewDebugBundle: false, links: [] },
])('links to the debug bundle when the user may view it: $canViewDebugBundle', ({ canViewDebugBundle, links }) => {
  const initialState = useApiStore.getState();
  onTestFinished(() => useApiStore.setState(initialState, true));
  useApiStore.setState({ userData: { canViewDebugBundle } as UserData });
  overrideForTest(useSupportedFeaturesStore.getState(), { debugBundle: true });
  renderWithFileRoutes(<ClusterHealthOverview />, { initialLocation: '/overview' });

  expect(screen.queryAllByRole('link', { name: 'Generate new' }).map((link) => link.getAttribute('href'))).toEqual(
    links
  );
});
