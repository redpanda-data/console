import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { SecretService } from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { useState } from 'react';
import { render, screen, waitFor } from 'test-utils';

import { AddSecretsDialog } from './add-secrets-dialog';

const ReopenableDialog = () => {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <>
      <button onClick={() => setIsOpen(true)} type="button">
        Reopen
      </button>
      <AddSecretsDialog
        existingSecrets={[]}
        isOpen={isOpen}
        missingSecrets={['API_KEY']}
        onClose={() => setIsOpen(false)}
        onSecretsCreated={rs.fn()}
      />
    </>
  );
};

const failingTransport = createRouterTransport(({ rpc }) => {
  rpc(SecretService.method.createSecret, () => {
    throw new ConnectError('quota exceeded', Code.ResourceExhausted);
  });
});

test('forgets the last failure once it is closed', async () => {
  const user = userEvent.setup();
  render(<ReopenableDialog />, { transport: failingTransport });
  await user.type(screen.getByLabelText('API_KEY'), 'a');
  await user.click(screen.getByRole('button', { name: 'Create 1 secret' }));
  expect(await screen.findByText(/quota exceeded/)).toBeVisible();

  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Reopen' }));

  expect(await screen.findByLabelText('API_KEY')).toBeVisible();
  expect(screen.queryByText(/quota exceeded/)).not.toBeInTheDocument();
});
