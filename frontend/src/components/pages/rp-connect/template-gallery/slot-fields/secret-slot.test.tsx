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
import { createRouterTransport } from '@connectrpc/connect';
import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import { Form } from 'components/redpanda-ui/components/form';
import { ListSecretsResponseSchema } from 'protogen/redpanda/api/console/v1alpha1/secret_pb';
import { listSecrets } from 'protogen/redpanda/api/console/v1alpha1/secret-SecretService_connectquery';
import { useForm } from 'react-hook-form';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { act, render, screen } from 'test-utils';

import { SecretSlotField } from './secret-slot';
import type { SecretSlot } from '../pipeline-template-types';

const SLOT: SecretSlot = {
  id: 'dsn',
  kind: 'secret',
  label: 'Postgres connection DSN',
  section: 'source',
  suggestedName: 'POSTGRES_DSN',
  required: true,
};

function SlotForm() {
  const form = useForm();
  return (
    <Form {...form}>
      <SecretSlotField control={form.control} slot={SLOT} />
    </Form>
  );
}

function renderSlot() {
  const listSecretsCalled = rs.fn();
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listSecrets, () => {
      listSecretsCalled();
      return create(ListSecretsResponseSchema, { response: { secrets: [] } });
    });
  });
  render(<SlotForm />, { transport });
  return { listSecretsCalled };
}

describe('the secret slot', () => {
  const initialFeatures = useSupportedFeaturesStore.getState();
  // Standalone: the backend has reported its services.
  beforeEach(() => {
    useSupportedFeaturesStore.setState({
      endpointCompatibility: { kafkaVersion: '', endpoints: [] },
      rpcnSecretsApi: true,
    });
  });
  afterEach(() => {
    rs.useRealTimers();
    useSupportedFeaturesStore.setState(initialFeatures, true);
  });

  it('picks or creates a secret where there is a secret store', async () => {
    renderSlot();

    expect(await screen.findByTestId('slot-dsn-create')).toBeInTheDocument();
    expect(screen.queryByTestId('slot-dsn-needs-secret-store')).not.toBeInTheDocument();
  });

  it('without a secret store, says one is needed instead of offering secrets', () => {
    useSupportedFeaturesStore.setState({ rpcnSecretsApi: false });
    renderSlot();

    expect(screen.getByTestId('slot-dsn-needs-secret-store')).toBeInTheDocument();
    expect(screen.queryByTestId('slot-dsn-create')).not.toBeInTheDocument();
  });

  // Both cases advance the same time, so the store case proves the query would have fired.
  it.each([
    [true, 'lists'],
    [false, 'never lists'],
  ])('with a secret store: %s, %s the secrets', async (rpcnSecretsApi) => {
    rs.useFakeTimers();
    useSupportedFeaturesStore.setState({ rpcnSecretsApi });
    const { listSecretsCalled } = renderSlot();

    await act(() => rs.advanceTimersByTimeAsync(100));

    expect(listSecretsCalled.mock.calls.length > 0).toBe(rpcnSecretsApi);
  });
});
