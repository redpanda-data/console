import { Code, ConnectError, createClient, createRouterTransport } from '@connectrpc/connect';
import { afterEach, expect, rs, test } from '@rstest/core';
import { userEvent } from '@testing-library/user-event';
import { SecretService } from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';
import { reportActionError, reportBackgroundError } from 'utils/toast.utils';

import { RpConnectPipelinesCreate } from './pipelines-create';
import { MAX_TASKS, MIN_TASKS } from './tasks';
import { config } from '../../../runtime-config';
import { pipelinesApi, rpcnSecretManagerApi } from '../../../state/backend-api';

// The compute-units field clamps on blur: clamping per keystroke makes it unclearable.
const COMPUTE_UNITS_LABEL = /Compute units/;
rs.mock('../../misc/pipelines-yaml-editor', () => ({ PipelinesYamlEditor: () => null }));
rs.mock('utils/toast.utils', () => ({
  ...rs.requireActual<typeof import('utils/toast.utils')>('utils/toast.utils'),
  reportActionError: rs.fn(),
  reportBackgroundError: rs.fn(),
}));
afterEach(() => {
  pipelinesApi.pipelines = undefined;
  rpcnSecretManagerApi.secrets = undefined;
  config.rpcnSecretsClient = undefined;
  rs.restoreAllMocks();
});

const renderCreatePage = () => {
  pipelinesApi.pipelines = [];
  rpcnSecretManagerApi.secrets = [];
  rs.spyOn(RpConnectPipelinesCreate.prototype, 'refreshData').mockImplementation(() => undefined);
  renderWithFileRoutes(<RpConnectPipelinesCreate matchedPath="/rp-connect/create" />);
};

test('defaults the compute units to the minimum', () => {
  renderCreatePage();

  expect(screen.getByLabelText(COMPUTE_UNITS_LABEL)).toHaveValue(MIN_TASKS);
});

test('clearing the compute units then typing replaces the value rather than appending to it', async () => {
  const user = userEvent.setup();
  renderCreatePage();
  const field = screen.getByLabelText(COMPUTE_UNITS_LABEL);

  await user.clear(field);
  expect(field).toHaveValue(null);

  await user.type(field, '5');
  expect(field).toHaveValue(5);
});

test('pulls a typed value above the maximum back to the bound on blur', async () => {
  const user = userEvent.setup();
  renderCreatePage();
  const field = screen.getByLabelText(COMPUTE_UNITS_LABEL);

  await user.clear(field);
  await user.type(field, '999');
  expect(field).toHaveValue(999);

  await user.tab();
  expect(field).toHaveValue(MAX_TASKS);
});

test('pulls a cleared field back to the minimum on blur', async () => {
  const user = userEvent.setup();
  renderCreatePage();
  const field = screen.getByLabelText(COMPUTE_UNITS_LABEL);

  await user.clear(field);
  await user.tab();

  expect(field).toHaveValue(MIN_TASKS);
});

test('a user who cannot list secrets opens the page without an error toast', async () => {
  config.rpcnSecretsClient = createClient(
    SecretService,
    createRouterTransport(({ rpc }) => {
      rpc(SecretService.method.listSecrets, () => {
        throw new ConnectError('listing secrets is not allowed', Code.PermissionDenied);
      });
    })
  );
  renderCreatePage();

  await waitFor(() =>
    expect(reportBackgroundError).toHaveBeenCalledWith(expect.objectContaining({ code: Code.PermissionDenied }))
  );
  expect(reportActionError).not.toHaveBeenCalled();
  expect(screen.getByLabelText(COMPUTE_UNITS_LABEL)).toHaveValue(MIN_TASKS);
});
