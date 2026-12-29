// Copyright 2026 Redpanda Data, Inc.

import { createClient, createRouterTransport } from '@connectrpc/connect';
import { expect, test } from '@rstest/core';
import { config } from 'config';
import {
  DebugBundleService,
  DebugBundleStatus_Status as Status,
} from 'protogen/redpanda/api/console/v1alpha1/debug_bundle_pb';
import { useApiStore } from 'state/backend-api';
import { renderWithFileRoutes, screen } from 'test-utils';

import AdminPageDebugBundleProgress from './admin-debug-bundle-progress';
import { overrideForTest } from '../../../scoped-override.test-utils';

const PATH = '/debug-bundle/progress/job-1';

function openProgress(statuses: Status[]) {
  const transport = createRouterTransport(({ service }) =>
    service(DebugBundleService, {
      getDebugBundleStatus: () => ({
        hasDebugProcess: true,
        brokerStatuses: statuses.map((status, brokerId) => ({
          brokerId,
          value: { case: 'bundleStatus', value: { jobId: 'job-1', status, filename: 'job-1.zip' } },
        })),
      }),
    })
  );
  overrideForTest(config, { debugBundleClient: createClient(DebugBundleService, transport) });
  overrideForTest(useApiStore.getState(), { debugBundleStatuses: [] });
  renderWithFileRoutes(<AdminPageDebugBundleProgress matchedPath={PATH} />, { initialLocation: PATH });
}

test.each([
  { state: 'running', statuses: [Status.RUNNING, Status.SUCCESS], text: 'Generating bundle...', action: 'Stop' },
  { state: 'failed', statuses: [Status.ERROR], text: 'Your debug bundle was not generated.', action: 'Try again' },
  { state: 'finished', statuses: [Status.ERROR, Status.SUCCESS], text: 'Debug bundle complete:', action: 'Done' },
])('a $state bundle offers $action', async ({ statuses, text, action }) => {
  openProgress(statuses);

  expect(await screen.findByText(text)).toBeVisible();
  expect(screen.getAllByRole('button').map((button) => button.textContent)).toContain(action);
});

test('an expired bundle cannot be downloaded', async () => {
  openProgress([Status.EXPIRED]);

  expect(await screen.findByText('Your previous bundle has expired and cannot be downloaded.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'debug-bundle.zip' })).not.toBeInTheDocument();
});
