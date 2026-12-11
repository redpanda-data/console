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

import { expect, test } from '@rstest/core';
import { HttpResponse, http } from 'msw';
import { renderWithFileRoutes, screen, waitFor, within } from 'test-utils';

import { MessageSchemaTable } from './message-schema-table';
import type { Payload, SchemaVersion, TopicMessage } from '../../../../../state/rest-interfaces';
import { schemaTestUrl, setupSchemaTestServer } from '../../../schemas/schema-registry.test-utils';

const GUID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';
const FAILING_SCHEMA_ID = 13;
const keyUsages: SchemaVersion[] = [{ subject: 'orders-key', version: 2 }];
const valueUsages: SchemaVersion[] = [
  { subject: 'orders-value', version: 3 },
  { subject: ':.prod:orders-value', version: 5 },
];
setupSchemaTestServer(
  http.get(`${schemaTestUrl}/schemas/ids/7/versions`, () => HttpResponse.json(keyUsages)),
  http.get(`${schemaTestUrl}/schemas/ids/9/versions`, () => HttpResponse.json(valueUsages)),
  http.get(`${schemaTestUrl}/schemas/ids/${FAILING_SCHEMA_ID}/versions`, () => new HttpResponse(null, { status: 503 }))
);

const plainPayload: Payload = { payload: 'text', isPayloadNull: false, encoding: 'text', schemaId: 0, size: 4 };

const keyPayload: Payload = {
  payload: { id: 1 },
  isPayloadNull: false,
  encoding: 'avro',
  schemaId: 7,
  schemaContext: '.',
  schemaIdLocation: 'payload',
  size: 4,
};

const valuePayload: Payload = {
  payload: { total: 5 },
  isPayloadNull: false,
  encoding: 'avro',
  schemaId: 9,
  schemaGuid: GUID,
  schemaContext: '.prod',
  schemaIdLocation: 'header',
  size: 6,
};

function buildMessage(overrides: Partial<TopicMessage>) {
  const msg: TopicMessage = {
    partitionID: 0,
    offset: 42,
    timestamp: 0,
    compression: 'uncompressed',
    isTransactional: false,
    headers: [],
    key: plainPayload,
    value: plainPayload,
    keyJson: '',
    valueJson: '',
    keyBinHexPreview: '',
    valueBinHexPreview: '',
    ...overrides,
  };
  return msg;
}

const cellTexts = (testId: string) =>
  within(screen.getByTestId(testId))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

test('shows one row for the key schema and one for the value schema', async () => {
  renderWithFileRoutes(<MessageSchemaTable msg={buildMessage({ key: keyPayload, value: valuePayload })} />);

  await screen.findByRole('link', { name: 'orders-key' });
  await screen.findByRole('link', { name: ':.prod:orders-value' });
  expect(cellTexts('message-key-schema')).toEqual(['Key', 'orders-key', '2', '7', 'ID in payload', '']);
  expect(cellTexts('message-value-schema')).toEqual(['Value', ':.prod:orders-value', '5', '9', 'GUID in header', GUID]);
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Copy schema GUID' })).toBeInTheDocument();
});

test('hides the GUID column when no record part carries a GUID', async () => {
  renderWithFileRoutes(<MessageSchemaTable msg={buildMessage({ key: keyPayload })} />);

  await screen.findByRole('link', { name: 'orders-key' });
  expect(screen.queryByRole('columnheader', { name: 'GUID' })).not.toBeInTheDocument();
  expect(cellTexts('message-key-schema')).toEqual(['Key', 'orders-key', '2', '7', 'ID in payload']);
});

test('shows a row only for the part that has a schema', () => {
  renderWithFileRoutes(<MessageSchemaTable msg={buildMessage({ value: valuePayload })} />);

  expect(screen.queryByTestId('message-key-schema')).not.toBeInTheDocument();
  expect(screen.getByTestId('message-value-schema')).toBeInTheDocument();
});

test('shows an unknown subject when only another context uses the schema ID', async () => {
  const { router } = renderWithFileRoutes(
    <MessageSchemaTable msg={buildMessage({ value: { ...valuePayload, schemaContext: '.staging' } })} />
  );

  await waitFor(() =>
    expect(
      router.options.context.queryClient.getQueryData(['schemaRegistry', 'schemas', 'ids', 9, 'versions'])
    ).toEqual(valueUsages)
  );

  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(cellTexts('message-value-schema')).toEqual(['Value', 'Unknown subject', '', '9', 'GUID in header', GUID]);
});

test('says that the subject lookup failed', async () => {
  renderWithFileRoutes(
    <MessageSchemaTable msg={buildMessage({ value: { ...valuePayload, schemaId: FAILING_SCHEMA_ID } })} />
  );

  await screen.findByText('Subject lookup failed');
  expect(cellTexts('message-value-schema')).toEqual([
    'Value',
    'Subject lookup failed',
    '',
    '13',
    'GUID in header',
    GUID,
  ]);
});

test('shows nothing for a record without a schema', () => {
  const { container } = renderWithFileRoutes(<MessageSchemaTable msg={buildMessage({})} />);

  expect(container).toBeEmptyDOMElement();
});
