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

import { describe, expect, rs, test } from '@rstest/core';
import { render, screen } from '@testing-library/react';

import type { Payload, SchemaVersion } from '../../../state/rest-interfaces';

const { usagesById, lookup } = rs.hoisted(() => ({
  usagesById: new Map<number, SchemaVersion[]>(),
  lookup: { failed: false },
}));

rs.mock('@tanstack/react-router', () => ({
  Link: MockLink,
}));

rs.mock('../../../react-query/api/schema-registry', () => ({
  useSchemaUsagesByIdQuery: (schemaId: number | null) => ({
    data: schemaId === null || lookup.failed ? undefined : usagesById.get(schemaId),
    isError: lookup.failed,
  }),
}));

import { describeSchemaLocator, MessageSchemaInfo } from './message-schema-info';

const GUID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';

function buildPayload(overrides: Partial<Payload> = {}): Payload {
  return {
    payload: {},
    isPayloadNull: false,
    encoding: 'avro',
    schemaId: 2,
    size: 10,
    ...overrides,
  };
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
  // Schema ID 2 names one schema in the default context and another in .prod.
  const usages: SchemaVersion[] = [
    { subject: 'orders-value', version: 3 },
    { subject: ':.prod:payments-value', version: 1 },
  ];

  test('links the subject of the context that the schema ID was resolved in', () => {
    usagesById.set(2, usages);

    render(
      <MessageSchemaInfo
        payload={buildPayload({ schemaContext: '.prod', schemaIdLocation: 'payload' })}
        testId="schema-info"
      />
    );

    expect(screen.getByRole('link')).toHaveTextContent(':.prod:payments-value (version 1)');
    expect(screen.getByTestId('schema-info')).toHaveTextContent('ID 2, in the payload');
    expect(screen.getByTestId('schema-info')).not.toHaveTextContent('GUID');
  });

  test('links the default context subject for the default context', () => {
    usagesById.set(2, usages);

    render(<MessageSchemaInfo payload={buildPayload({ schemaContext: '.', schemaIdLocation: 'header' })} />);

    expect(screen.getByRole('link')).toHaveTextContent('orders-value (version 3)');
  });

  test('shows the GUID that the record carries', () => {
    usagesById.set(2, usages);

    render(
      <MessageSchemaInfo
        payload={buildPayload({ schemaGuid: GUID, schemaContext: '.prod', schemaIdLocation: 'header' })}
        testId="schema-info"
      />
    );

    expect(screen.getByTestId('schema-info')).toHaveTextContent('ID 2, from the GUID in the record header');
    expect(screen.getByTestId('schema-info')).toHaveTextContent(`GUID${GUID}`);
    expect(screen.getByRole('button', { name: 'Copy schema GUID' })).toBeInTheDocument();
  });

  test('shows an unknown subject when only another context uses the schema ID', () => {
    usagesById.set(2, usages);

    render(
      <MessageSchemaInfo
        payload={buildPayload({ schemaContext: '.staging', schemaIdLocation: 'payload' })}
        testId="schema-info"
      />
    );

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByTestId('schema-info')).toHaveTextContent('Unknown subject');
  });

  test('shows an unknown subject while no subject is known', () => {
    usagesById.clear();

    render(<MessageSchemaInfo payload={buildPayload({ schemaIdLocation: 'payload' })} testId="schema-info" />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByTestId('schema-info')).toHaveTextContent('Unknown subject');
    expect(screen.getByTestId('schema-info')).toHaveTextContent('ID 2, in the payload');
  });

  test('says that the subject lookup failed', () => {
    usagesById.set(2, usages);
    lookup.failed = true;

    render(<MessageSchemaInfo payload={buildPayload({ schemaIdLocation: 'payload' })} testId="schema-info" />);
    lookup.failed = false;

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByTestId('schema-info')).toHaveTextContent('Subject lookup failed');
    expect(screen.getByTestId('schema-info')).not.toHaveTextContent('Unknown subject');
  });
});

function MockLink({ children, to, ...props }: { children: React.ReactNode; to: string }) {
  return (
    <a href={to} {...props}>
      {children}
    </a>
  );
}
