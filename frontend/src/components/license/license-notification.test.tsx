// Copyright 2026 Redpanda Data, Inc.

import { create } from '@bufbuild/protobuf';
import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import { GetRedpandaInfoResponseSchema } from 'protogen/redpanda/api/console/v1alpha1/cluster_status_pb';
import { License_Source } from 'protogen/redpanda/api/console/v1alpha1/license_pb';
import { useApiStore } from 'state/backend-api';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

import { licenseExpiringIn, serveLicenses } from './license.test-utils';
import { LicenseNotification } from './license-notification';

const NOW = new Date('2026-01-15T12:00:00Z');

const openNoticeOn = (route: string) => renderWithFileRoutes(<LicenseNotification />, { initialLocation: route });

const connectToAdminApi = () =>
  useApiStore.setState(({ clusterOverview }) => ({
    clusterOverview: { ...clusterOverview, redpanda: create(GetRedpandaInfoResponseSchema) },
  }));

const licensesLoaded = () => waitFor(() => expect(useApiStore.getState().licensesLoaded).toBe('loaded'));

describe('the LicenseNotification', () => {
  beforeEach(() => {
    rs.setSystemTime(NOW);
  });

  test('reports an expired license that is in violation', async () => {
    serveLicenses([licenseExpiringIn(-1)], { violation: true });
    openNoticeOn('/overview');

    expect(await screen.findByTestId('license-notification')).toHaveTextContent(
      'Your Redpanda Enterprise license has expired.'
    );
  });

  test.each(['/upload-license', '/trial-expired'])(
    'stays off %s, which is about the license already',
    async (route) => {
      serveLicenses([licenseExpiringIn(-1)], { violation: true });
      openNoticeOn(route);
      await licensesLoaded();

      expect(screen.queryByTestId('license-notification')).not.toBeInTheDocument();
    }
  );

  test('shows nothing until the licenses have loaded', async () => {
    const licenses = Promise.withResolvers<ReturnType<typeof licenseExpiringIn>[]>();
    serveLicenses(licenses.promise, { violation: true });
    openNoticeOn('/overview');
    await waitFor(() => expect(useApiStore.getState().licenseViolation).toBe(true));
    expect(screen.queryByTestId('license-notification')).not.toBeInTheDocument();

    licenses.resolve([licenseExpiringIn(-1)]);
    expect(await screen.findByTestId('license-notification')).toBeVisible();
  });

  test('announces a license that expires within 30 days, and where to renew it', async () => {
    serveLicenses([licenseExpiringIn(28), licenseExpiringIn(28, { source: License_Source.REDPANDA_CONSOLE })], {
      features: [
        { name: 'rbac', enabled: true },
        { name: 'audit_logging', enabled: false },
      ],
    });
    connectToAdminApi();
    openNoticeOn('/overview');

    const alert = await screen.findByTestId('license-alert');
    expect(alert).toHaveTextContent('Your Redpanda Enterprise license will expire in 28 days');
    await waitFor(() => expect(alert).toHaveTextContent("You're using an enterprise feature rbac in your connected"));
    expect(alert).toHaveClass('bg-informative-wash');
    expect(screen.getByRole('link', { name: 'Request a license' })).toHaveAttribute(
      'href',
      'https://support.redpanda.com/'
    );
    expect(screen.getByRole('link', { name: 'Upload license' })).toHaveAttribute('href', '/upload-license');
  });
});
