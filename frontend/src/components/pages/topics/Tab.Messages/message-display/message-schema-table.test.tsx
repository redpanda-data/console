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

import { expect, rs, test } from '@rstest/core';
import { render, screen, within } from '@testing-library/react';

import { MessageSchemaTable } from './message-schema-table';
import type { Payload, TopicMessage } from '../../../../../state/rest-interfaces';

rs.mock('@tanstack/react-router', () => ({
  Link: MockLink,
}));

rs.mock('../../../../../react-query/api/schema-registry', () => ({
  useSchemaUsagesByIdQuery: (schemaId: number | null) => {
    if (schemaId === FAILING_SCHEMA_ID) {
      return { data: undefined, isError: true };
    }
    return {
      data:
        schemaId === 7
          ? [{ subject: 'orders-key', version: 2 }]
          : [
              { subject: 'orders-value', version: 3 },
              { subject: ':.prod:orders-value', version: 5 },
            ],
      isError: false,
    };
  },
}));

const GUID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';
const FAILING_SCHEMA_ID = 13;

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

function buildMessage(overrides: Partial<TopicMessage>): TopicMessage {
  return {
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
}

const cellTexts = (testId: string) =>
  within(screen.getByTestId(testId))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

test('shows one row for the key schema and one for the value schema', () => {
  render(<MessageSchemaTable msg={buildMessage({ key: keyPayload, value: valuePayload })} />);

  expect(cellTexts('message-key-schema')).toStrictEqual(['Key', 'orders-key', '2', '7', 'ID in payload', '']);
  expect(cellTexts('message-value-schema')).toStrictEqual([
    'Value',
    ':.prod:orders-value',
    '5',
    '9',
    'GUID in header',
    GUID,
  ]);
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Copy schema GUID' })).toBeInTheDocument();
});

test('hides the GUID column when no record part carries a GUID', () => {
  render(<MessageSchemaTable msg={buildMessage({ key: keyPayload })} />);

  expect(screen.queryByRole('columnheader', { name: 'GUID' })).not.toBeInTheDocument();
  expect(cellTexts('message-key-schema')).toStrictEqual(['Key', 'orders-key', '2', '7', 'ID in payload']);
});

test('shows a row only for the part that has a schema', () => {
  render(<MessageSchemaTable msg={buildMessage({ value: valuePayload })} />);

  expect(screen.queryByTestId('message-key-schema')).not.toBeInTheDocument();
  expect(screen.getByTestId('message-value-schema')).toBeInTheDocument();
});

test('shows an unknown subject when only another context uses the schema ID', () => {
  render(<MessageSchemaTable msg={buildMessage({ value: { ...valuePayload, schemaContext: '.staging' } })} />);

  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(cellTexts('message-value-schema')).toStrictEqual([
    'Value',
    'Unknown subject',
    '',
    '9',
    'GUID in header',
    GUID,
  ]);
});

test('says that the subject lookup failed', () => {
  render(<MessageSchemaTable msg={buildMessage({ value: { ...valuePayload, schemaId: FAILING_SCHEMA_ID } })} />);

  expect(cellTexts('message-value-schema')).toStrictEqual([
    'Value',
    'Subject lookup failed',
    '',
    '13',
    'GUID in header',
    GUID,
  ]);
});

test('shows nothing for a record without a schema', () => {
  const { container } = render(<MessageSchemaTable msg={buildMessage({})} />);

  expect(container).toBeEmptyDOMElement();
});

function MockLink({ children, to, ...props }: { children: React.ReactNode; to: string }) {
  return (
    <a href={to} {...props}>
      {children}
    </a>
  );
}
