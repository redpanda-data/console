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

import { createClient, createRouterTransport } from '@connectrpc/connect';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { config } from 'config';
import { ConsoleService } from 'protogen/redpanda/api/console/v1alpha1/console_service_pb';
import type { PublishMessageRequest } from 'protogen/redpanda/api/console/v1alpha1/publish_messages_pb';
import { useApiStore } from 'state/backend-api';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

import { TopicProducePage } from './topic-produce';

const originalClient = config.consoleClient;
const { refreshTopics, refreshSchemaSubjects } = useApiStore.getState();
const publishMessage = rs.fn((request: PublishMessageRequest) => ({
  topic: request.topic,
  partitionId: 0,
  offset: 1n,
}));

beforeEach(() => {
  const transport = createRouterTransport(({ service }) => {
    service(ConsoleService, { publishMessage });
  });
  config.consoleClient = createClient(ConsoleService, transport);
  useApiStore.setState({ refreshTopics: rs.fn().mockResolvedValue(undefined), refreshSchemaSubjects: rs.fn() });
});

afterEach(() => {
  config.consoleClient = originalClient;
  useApiStore.setState({ refreshTopics, refreshSchemaSubjects });
  publishMessage.mockClear();
});

function renderProducer() {
  const user = userEvent.setup();
  renderWithFileRoutes(<TopicProducePage topicName="orders" />, { initialLocation: '/topics/orders/produce-record' });
  return { user, addRow: () => user.click(screen.getByTestId('produce-headers-add')) };
}

test('accepts empty header values and skips only fully blank rows', async () => {
  const { user, addRow } = renderProducer();
  await addRow();
  await user.type(screen.getByTestId('produce-headers-key-0'), 'marker');
  expect(screen.getByTestId('produce-headers-value-0')).not.toHaveAttribute('aria-invalid');
  await addRow();
  await user.type(screen.getByTestId('produce-headers-value-1'), 'x');
  await addRow();
  await user.click(screen.getByTestId('produce-button'));

  await waitFor(() => expect(publishMessage).toHaveBeenCalledTimes(1));
  expect(publishMessage.mock.calls[0]?.[0]).toMatchObject({
    topic: 'orders',
    headers: [
      { key: 'marker', value: new Uint8Array(0) },
      { key: '', value: new TextEncoder().encode('x') },
    ],
  });
});

test('removing a header keeps the other row and updates its accessible labels', async () => {
  const { user, addRow } = renderProducer();
  await addRow();
  await user.type(screen.getByRole('textbox', { name: 'Header 1 key' }), 'discard');
  await addRow();
  await user.type(screen.getByRole('textbox', { name: 'Header 2 key' }), 'keep');
  await user.type(screen.getByRole('textbox', { name: 'Header 2 value' }), 'second');
  await user.click(screen.getByRole('button', { name: 'Delete header 1' }));

  expect(screen.getByRole('textbox', { name: 'Header 1 key' })).toHaveValue('keep');
  expect(screen.getByRole('textbox', { name: 'Header 1 value' })).toHaveValue('second');
  expect(screen.queryByRole('button', { name: 'Delete header 2' })).not.toBeInTheDocument();
});

async function deleteWithKeyboard(user: UserEvent, name: string) {
  screen.getByRole('button', { name }).focus();
  await user.keyboard('{Enter}');
}

test('deleting a header hands focus to the next row, then the previous row, then "Add row"', async () => {
  const { user, addRow } = renderProducer();
  await addRow();
  await addRow();
  await addRow();

  await deleteWithKeyboard(user, 'Delete header 1');
  expect(screen.getByRole('button', { name: 'Delete header 1' })).toHaveFocus();
  await deleteWithKeyboard(user, 'Delete header 2');
  expect(screen.getByRole('button', { name: 'Delete header 1' })).toHaveFocus();
  await deleteWithKeyboard(user, 'Delete header 1');
  expect(screen.getByTestId('produce-headers-add')).toHaveFocus();
});
