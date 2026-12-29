// Copyright 2026 Redpanda Data, Inc.

import { createClient, createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import { config } from 'config';
import { ClusterStatusService, KafkaDistribution } from 'protogen/redpanda/api/console/v1alpha1/cluster_status_pb';
import { type License, License_Source, License_Type } from 'protogen/redpanda/api/console/v1alpha1/license_pb';
import { overrideForTest } from 'scoped-override.test-utils';
import { useApiStore } from 'state/backend-api';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

import { licenseExpiringIn, serveLicenses } from './license.test-utils';
import { OverviewLicenseNotification } from './overview-license-notification';

const { REDPANDA_CONSOLE, REDPANDA_CORE } = License_Source;
const TRIAL_NOTICE = 'This cluster is on an Enterprise trial';

const bakedInTrial = (source: License_Source) =>
  licenseExpiringIn(30, {
    source,
    type: License_Type.TRIAL,
    organization: 'Redpanda Built-In Evaluation Period',
  });

const enterprise = (source: License_Source, days: number) => licenseExpiringIn(days, { source });

function serveRedpandaCluster() {
  const transport = createRouterTransport(({ service }) => {
    service(ClusterStatusService, {
      getKafkaInfo: () => ({ distribution: KafkaDistribution.REDPANDA }),
      getRedpandaInfo: () => ({}),
      getKafkaAuthorizerInfo: () => ({}),
      getConsoleInfo: () => ({}),
      getKafkaConnectInfo: () => ({}),
    });
  });
  overrideForTest(config, { clusterStatusClient: createClient(ClusterStatusService, transport) });
}

async function openOverview(licenses: () => License[]) {
  serveRedpandaCluster();
  serveLicenses(licenses());
  renderWithFileRoutes(<OverviewLicenseNotification />, { initialLocation: '/overview' });
  await waitFor(() =>
    expect(useApiStore.getState()).toMatchObject({
      licensesLoaded: 'loaded',
      clusterOverview: { kafka: { distribution: KafkaDistribution.REDPANDA } },
    })
  );
}

describe('the OverviewLicenseNotification', () => {
  beforeEach(() => {
    rs.setSystemTime(new Date('2026-01-15T12:00:00Z'));
  });

  test.each([
    ['while the cluster is on its built-in trial', () => [bakedInTrial(REDPANDA_CONSOLE), bakedInTrial(REDPANDA_CORE)]],
    [
      'when the cluster enterprise license has expired',
      () => [bakedInTrial(REDPANDA_CONSOLE), enterprise(REDPANDA_CORE, -1)],
    ],
    [
      'when only Console holds an enterprise license',
      () => [enterprise(REDPANDA_CONSOLE, 90), bakedInTrial(REDPANDA_CORE)],
    ],
  ])('shows the trial notice %s', async (_case, licenses) => {
    await openOverview(licenses);

    expect(await screen.findByRole('alert')).toHaveTextContent(TRIAL_NOTICE);
  });

  test('hides the trial notice once the cluster holds an active enterprise license', async () => {
    await openOverview(() => [bakedInTrial(REDPANDA_CONSOLE), enterprise(REDPANDA_CORE, 90)]);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
