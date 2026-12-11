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

import { create } from '@bufbuild/protobuf';
import { Code, ConnectError, createClient, createRouterTransport } from '@connectrpc/connect';
import { afterEach, expect, rs, test } from '@rstest/core';
import { SecretService } from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { PipelineSchema } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';
import { reportActionError, reportBackgroundError } from 'utils/toast.utils';

import { RpConnectPipelinesEdit } from './pipelines-edit';
import { config } from '../../../runtime-config';
import { pipelinesApi, rpcnSecretManagerApi } from '../../../state/backend-api';

const PIPELINE_NAME_LABEL = /Pipeline name/;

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

test('a user who cannot list secrets opens the page without an error toast', async () => {
  config.rpcnSecretsClient = createClient(
    SecretService,
    createRouterTransport(({ rpc }) => {
      rpc(SecretService.method.listSecrets, () => {
        throw new ConnectError('listing secrets is not allowed', Code.PermissionDenied);
      });
    })
  );
  pipelinesApi.pipelines = [create(PipelineSchema, { id: 'orders', displayName: 'orders-pipeline' })];
  rpcnSecretManagerApi.secrets = [];
  rs.spyOn(RpConnectPipelinesEdit.prototype, 'refreshData').mockImplementation(() => undefined);

  renderWithFileRoutes(<RpConnectPipelinesEdit matchedPath="/rp-connect/orders/edit" pipelineId="orders" />);

  await waitFor(() =>
    expect(reportBackgroundError).toHaveBeenCalledWith(expect.objectContaining({ code: Code.PermissionDenied }))
  );
  expect(reportActionError).not.toHaveBeenCalled();
  expect(screen.getByLabelText(PIPELINE_NAME_LABEL)).toHaveValue('orders-pipeline');
});
