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

import { describe, expect, test } from '@rstest/core';
import { HttpResponse, http } from 'msw';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

import { describeSchemaLocator, MessageSchemaInfo } from './message-schema-info';
import type { Payload, SchemaVersion } from '../../../state/rest-interfaces';
import { schemaTestUrl, setupSchemaTestServer } from '../schemas/schema-registry.test-utils';

const GUID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';

function buildPayload(overrides: Partial<Payload> = {}) {
  const payload: Payload = {
    payload: {},
    isPayloadNull: false,
    encoding: 'avro',
    schemaId: 2,
    size: 10,
    ...overrides,
  };
  return payload;
}

describe('describeSchemaLocator', () => {
  test('describes a schema ID by its place', () => {
    expect(describeSchemaLocator({ schemaIdLocation: 'payload' })).toBe('in the payload');
    expect(describeSchemaLocator({ schemaIdLocation: 'header' })).toBe('in the record header');
  });

  test('names the GUID when the record carries one', () => {
    expect(describeSchemaLocator({ schemaGuid: GUID, schemaIdLocation: 'payload' })).toBe(
      'from the GUID in the payload'
    );
    expect(describeSchemaLocator({ schemaGuid: GUID, schemaIdLocation: 'header' })).toBe(
      'from the GUID in the record header'
    );
  });

  test('describes nothing without a location', () => {
    expect(describeSchemaLocator({})).toBeUndefined();
  });
});

describe('the MessageSchemaInfo', () => {
  const usages: SchemaVersion[] = [
    { subject: 'orders-value', version: 3 },
    { subject: ':.prod:payments-value', version: 1 },
  ];
  const usagesUrl = `${schemaTestUrl}/schemas/ids/2/versions`;
  const usagesKey = ['schemaRegistry', 'schemas', 'ids', 2, 'versions'];
  const server = setupSchemaTestServer(http.get(usagesUrl, () => HttpResponse.json(usages)));

  test('links the subject of the context that the schema ID was resolved in', async () => {
    renderWithFileRoutes(
      <MessageSchemaInfo
        payload={buildPayload({ schemaContext: '.prod', schemaIdLocation: 'payload' })}
        testId="schema-info"
      />
    );

    expect(await screen.findByRole('link', { name: ':.prod:payments-value (version 1)' })).toBeInTheDocument();
    expect(screen.getByTestId('schema-info')).toHaveTextContent('ID 2, in the payload');
    expect(screen.getByTestId('schema-info')).not.toHaveTextContent('GUID');
  });

  test('links the default context subject for the default context', async () => {
    renderWithFileRoutes(
      <MessageSchemaInfo payload={buildPayload({ schemaContext: '.', schemaIdLocation: 'header' })} />
    );

    expect(await screen.findByRole('link', { name: 'orders-value (version 3)' })).toBeInTheDocument();
  });

  test('shows the GUID that the record carries', async () => {
    renderWithFileRoutes(
      <MessageSchemaInfo
        payload={buildPayload({ schemaGuid: GUID, schemaContext: '.prod', schemaIdLocation: 'header' })}
        testId="schema-info"
      />
    );

    await screen.findByRole('link', { name: ':.prod:payments-value (version 1)' });
    expect(screen.getByTestId('schema-info')).toHaveTextContent('ID 2, from the GUID in the record header');
    expect(screen.getByTestId('schema-info')).toHaveTextContent(`GUID${GUID}`);
    expect(screen.getByRole('button', { name: 'Copy schema GUID' })).toBeInTheDocument();
  });

  test('shows an unknown subject when only another context uses the schema ID', async () => {
    const { router } = renderWithFileRoutes(
      <MessageSchemaInfo
        payload={buildPayload({ schemaContext: '.staging', schemaIdLocation: 'payload' })}
        testId="schema-info"
      />
    );

    await waitFor(() => expect(router.options.context.queryClient.getQueryData(usagesKey)).toEqual(usages));
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByTestId('schema-info')).toHaveTextContent('Unknown subject');
  });

  test('shows an unknown subject while no subject is known', async () => {
    server.use(http.get(usagesUrl, () => new HttpResponse(null, { status: 404 })));

    const { router } = renderWithFileRoutes(
      <MessageSchemaInfo payload={buildPayload({ schemaIdLocation: 'payload' })} testId="schema-info" />
    );

    await waitFor(() => expect(router.options.context.queryClient.getQueryData(usagesKey)).toEqual([]));

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByTestId('schema-info')).toHaveTextContent('Unknown subject');
    expect(screen.getByTestId('schema-info')).toHaveTextContent('ID 2, in the payload');
  });

  test('says that the subject lookup failed', async () => {
    server.use(http.get(usagesUrl, () => new HttpResponse(null, { status: 503 })));

    renderWithFileRoutes(
      <MessageSchemaInfo payload={buildPayload({ schemaIdLocation: 'payload' })} testId="schema-info" />
    );
    await screen.findByText('Subject lookup failed');

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByTestId('schema-info')).toHaveTextContent('Subject lookup failed');
    expect(screen.getByTestId('schema-info')).not.toHaveTextContent('Unknown subject');
  });
});
