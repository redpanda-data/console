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
import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { describe, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import {
  type CreateSecretRequest,
  CreateSecretResponseSchema,
  SecretService,
} from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { render, screen, waitFor } from 'test-utils';

import { QuickAddSecrets } from './quick-add-secrets';

const renderBatch = (
  createSecret: (id: string) => void | Promise<void>,
  requiredSecrets = ['api-key', 'broker-password', 'token']
) => {
  const transport = createRouterTransport(({ rpc }) => {
    rpc(SecretService.method.createSecret, async (request: CreateSecretRequest) => {
      await createSecret(request.request?.id ?? '');
      return create(CreateSecretResponseSchema, {});
    });
  });
  const callbacks = { onError: rs.fn(), onSecretsCreated: rs.fn(), onUpdateEditorContent: rs.fn() };
  render(
    <QuickAddSecrets
      {...callbacks}
      enableNewSecrets
      existingSecrets={[]}
      inline
      requiredSecrets={requiredSecrets}
      scopes={[]}
    />,
    { transport }
  );
  return callbacks;
};

const fillAndSubmit = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText('API_KEY'), 'a');
  await user.type(screen.getByLabelText('BROKER_PASSWORD'), 'b');
  await user.type(screen.getByLabelText('TOKEN'), 'c');
  await user.click(screen.getByRole('button', { name: 'Create 3 secrets' }));
};

describe('QuickAddSecrets batch', () => {
  test('reports every created secret and renames every reference', async () => {
    const callbacks = renderBatch(() => undefined);
    await fillAndSubmit(userEvent.setup());

    await waitFor(() =>
      expect(callbacks.onSecretsCreated).toHaveBeenCalledExactlyOnceWith(['API_KEY', 'BROKER_PASSWORD', 'TOKEN'])
    );
    expect(callbacks.onUpdateEditorContent.mock.calls).toEqual([
      ['api-key', 'API_KEY'],
      ['broker-password', 'BROKER_PASSWORD'],
      ['token', 'TOKEN'],
    ]);
    expect(callbacks.onError).not.toHaveBeenCalled();
  });

  test('renames every spelling that is stored under the same name', async () => {
    const user = userEvent.setup();
    const callbacks = renderBatch(() => undefined, ['api-key', 'api_key']);
    await user.type(screen.getByLabelText('API_KEY'), 'a');
    await user.click(screen.getByRole('button', { name: 'Create 1 secret' }));

    await waitFor(() =>
      expect(callbacks.onUpdateEditorContent.mock.calls).toEqual([
        ['api-key', 'API_KEY'],
        ['api_key', 'API_KEY'],
      ])
    );
  });

  test('holds back the custom secret form while the batch is running', async () => {
    const user = userEvent.setup();
    const { promise, resolve } = Promise.withResolvers<void>();
    const callbacks = renderBatch(() => promise);
    await user.click(screen.getByRole('button', { name: 'Add a custom secret' }));
    await fillAndSubmit(user);

    expect(screen.getByRole('button', { name: 'Create Secret' })).toBeDisabled();

    resolve();
    await waitFor(() => expect(callbacks.onSecretsCreated).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: 'Create Secret' })).toBeEnabled();
  });

  test('keeps the form open on the secret that failed, and finishes on retry', async () => {
    const user = userEvent.setup();
    let isRejecting = true;
    const callbacks = renderBatch((id) => {
      if (id === 'BROKER_PASSWORD' && isRejecting) {
        throw new ConnectError('quota exceeded', Code.ResourceExhausted);
      }
    });
    await fillAndSubmit(user);

    await waitFor(() => expect(callbacks.onError).toHaveBeenCalledTimes(1));
    expect(callbacks.onError.mock.calls[0][0]).toEqual([expect.stringContaining('BROKER_PASSWORD')]);
    // Callers close their dialog on this callback, which would hide the failure.
    expect(callbacks.onSecretsCreated).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('API_KEY')).not.toBeInTheDocument();

    isRejecting = false;
    await user.click(screen.getByRole('button', { name: 'Create 1 secret' }));

    await waitFor(() =>
      expect(callbacks.onSecretsCreated).toHaveBeenCalledExactlyOnceWith(['API_KEY', 'TOKEN', 'BROKER_PASSWORD'])
    );
  });
});
