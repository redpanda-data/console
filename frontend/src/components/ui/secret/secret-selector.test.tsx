import { createRouterTransport } from '@connectrpc/connect';
import { describe, expect, rs, test } from '@rstest/core';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { CreateSecretRequest } from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { createSecret } from 'protogen/redpanda/api/console/v1alpha1/secret-SecretService_connectquery';
import type { ComponentProps } from 'react';
import { render, screen, waitFor } from 'test-utils';

import { SecretSelector, type SecretSelectorCustomText } from './secret-selector';

const availableSecrets = [
  { id: 'CLIENT_KEY', name: 'CLIENT_KEY' },
  { id: 'CLIENT_PASSWORD', name: 'CLIENT_PASSWORD' },
];

const customText: SecretSelectorCustomText = {
  dialogDescription: 'Create a new secret. The secret will be stored securely.',
  secretNamePlaceholder: 'CLIENT_KEY',
  secretValuePlaceholder: 'Secret value',
  secretValueDescription: 'Your secret value',
  emptyStateDescription: 'Create a secret to store a sensitive value securely.',
};

function renderSelector(props: Partial<ComponentProps<typeof SecretSelector>> = {}) {
  const requests: CreateSecretRequest[] = [];
  const transport = createRouterTransport(({ rpc }) => {
    rpc(createSecret, (request) => {
      requests.push(request);
      return {};
    });
  });
  const onChange = rs.fn<(value: string) => void>();
  const selector = (current: typeof props) => (
    <SecretSelector
      availableSecrets={availableSecrets}
      customText={customText}
      onChange={onChange}
      scopes={[]}
      value=""
      {...current}
    />
  );
  const { rerender } = render(selector(props), { transport });
  return { onChange, requests, update: (next: typeof props) => rerender(selector({ ...props, ...next })) };
}

async function fillNewSecret(user: UserEvent, name: string, value: string) {
  await user.click(screen.getByRole('button', { name: /create secret/i }));
  await user.type(screen.getByLabelText(/secret name/i), name);
  await user.type(screen.getByLabelText(/secret value/i), value);
}

const submitButton = () => screen.getByRole('button', { name: /^create secret$/i });

describe('SecretSelector', () => {
  test.each([
    { value: '${secrets.CLIENT_KEY}', shown: 'CLIENT_KEY' },
    { value: 'CLIENT_PASSWORD', shown: 'CLIENT_PASSWORD' },
    { value: '', shown: 'Select from secrets store or create new' },
  ])('shows "$shown" for the value "$value"', ({ value, shown }) => {
    renderSelector({ value });

    expect(screen.getByRole('combobox').textContent).toBe(shown);
  });

  test('creates a secret from the empty state and selects it', async () => {
    const user = userEvent.setup();
    const { onChange, requests, update } = renderSelector({ availableSecrets: [] });
    await fillNewSecret(user, 'MY_NEW_SECRET', 'a-long-enough-secret-value');
    await waitFor(() => expect(submitButton()).toBeEnabled());
    await user.click(submitButton());

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('MY_NEW_SECRET'));
    expect(requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        id: 'MY_NEW_SECRET',
        secretData: new TextEncoder().encode('a-long-enough-secret-value'),
      }),
    ]);

    update({ availableSecrets: [{ id: 'MY_NEW_SECRET', name: 'MY_NEW_SECRET' }], value: 'MY_NEW_SECRET' });
    expect(screen.getByRole('combobox')).toHaveTextContent('MY_NEW_SECRET');
  });

  test('rejects short values by default, as API keys are long', async () => {
    const user = userEvent.setup();
    renderSelector({ availableSecrets: [] });
    await fillNewSecret(user, 'MY_SECRET', 'short');

    expect(await screen.findByText('Secret value must be at least 20 characters')).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();
  });

  test('accepts short values when minValueLength allows them, as for Basic passwords', async () => {
    const user = userEvent.setup();
    const { onChange } = renderSelector({ availableSecrets: [], minValueLength: 1 });
    await fillNewSecret(user, 'SR_PASSWORD', 'short');
    await waitFor(() => expect(submitButton()).toBeEnabled());
    await user.click(submitButton());

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('SR_PASSWORD'));
  });

  test('forwards form wiring props to the combobox trigger', () => {
    renderSelector({ 'aria-describedby': 'hint', id: 'password-field' });

    const trigger = screen.getByRole('combobox');
    expect(trigger).toHaveAttribute('id', 'password-field');
    expect(trigger).toHaveAttribute('aria-describedby', 'hint');
  });
});
