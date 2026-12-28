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
import { render, screen } from '@testing-library/react';
import { Accordion } from 'components/redpanda-ui/components/accordion';
import type { Payload, TopicMessage } from 'state/rest-interfaces';

rs.mock('@tanstack/react-router', () => ({
  Link: MockLink,
}));

rs.mock('../../../../../react-query/api/schema-registry', () => ({
  useSchemaUsagesByIdQuery: () => ({
    data: [
      { subject: 'orders-key', version: 2 },
      { subject: ':.prod:orders-value', version: 5 },
    ],
  }),
}));

import { KeySection, ValueSection } from './detail-sections';

const GUID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';

const nullPayload: Payload = { payload: null, isPayloadNull: true, encoding: 'null', schemaId: 0, size: 0 };

function buildMessage(overrides: Partial<TopicMessage>): TopicMessage {
  return {
    partitionID: 0,
    offset: 42,
    timestamp: 0,
    compression: 'uncompressed',
    isTransactional: false,
    headers: [],
    key: nullPayload,
    value: nullPayload,
    keyJson: '',
    valueJson: '',
    keyBinHexPreview: '',
    valueBinHexPreview: '',
    ...overrides,
  };
}

function renderSections(msg: TopicMessage) {
  return render(
    <Accordion multiple value={['key', 'value']}>
      <KeySection msg={msg} />
      <ValueSection loadLargeMessage={rs.fn().mockResolvedValue(undefined)} msg={msg} />
    </Accordion>
  );
}

test('shows the schema of the key and of the value', () => {
  renderSections(
    buildMessage({
      key: {
        payload: { id: 1 },
        isPayloadNull: false,
        encoding: 'avro',
        schemaId: 7,
        schemaContext: '.',
        schemaIdLocation: 'payload',
        size: 4,
      },
      keyJson: '{"id":1}',
      value: {
        payload: { total: 3 },
        isPayloadNull: false,
        encoding: 'protobuf',
        schemaId: 7,
        schemaGuid: GUID,
        schemaContext: '.prod',
        schemaIdLocation: 'header',
        size: 9,
      },
      valueJson: '{"total":3}',
    })
  );

  const keySchema = screen.getByTestId('detail-key-schema');
  expect(keySchema).toHaveTextContent('orders-key (version 2)');
  expect(keySchema).toHaveTextContent('ID 7, in the payload');
  expect(keySchema).not.toHaveTextContent('GUID');

  const valueSchema = screen.getByTestId('detail-value-schema');
  expect(valueSchema).toHaveTextContent(':.prod:orders-value (version 5)');
  expect(valueSchema).toHaveTextContent('ID 7, from the GUID in the record header');
  expect(valueSchema).toHaveTextContent(GUID);
});

test('shows no schema for payloads without one', () => {
  renderSections(buildMessage({}));

  expect(screen.queryByTestId('detail-key-schema')).not.toBeInTheDocument();
  expect(screen.queryByTestId('detail-value-schema')).not.toBeInTheDocument();
});

function MockLink({ children, to, ...props }: { children: React.ReactNode; to: string }) {
  return (
    <a href={to} {...props}>
      {children}
    </a>
  );
}
