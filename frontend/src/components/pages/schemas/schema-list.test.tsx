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

import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import type { SchemaRegistrySubject, SchemaVersion } from 'state/rest-interfaces';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

import { SchemaList } from './schema-list';

const { guidUsages } = rs.hoisted(() => ({
  guidUsages: { data: undefined as SchemaVersion[] | undefined, isError: false },
}));

const GUID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';

const SUBJECTS: SchemaRegistrySubject[] = [
  { name: 'orders-value', isSoftDeleted: false },
  { name: `events-${GUID}-value`, isSoftDeleted: false },
];

rs.mock('react-query/api/schema-registry', () => {
  const actual = rs.requireActual<typeof import('react-query/api/schema-registry')>('react-query/api/schema-registry');
  const idle = { data: undefined, isLoading: false, isError: false };
  return {
    ...actual,
    useListSchemasQuery: () => ({ data: SUBJECTS, isLoading: false, isError: false, refetch: rs.fn() }),
    useSchemaRegistryContextsQuery: () => ({ data: [] }),
    useSchemaModeQuery: () => ({ data: 'READWRITE', refetch: rs.fn() }),
    useSchemaCompatibilityQuery: () => ({ data: 'BACKWARD', refetch: rs.fn() }),
    useSchemaDetailsByNameQuery: () => ({}),
    useSchemaUsagesByIdQuery: () => idle,
    useSchemaUsagesByGuidQuery: (guid: string | null) => (guid === null ? idle : { ...guidUsages, isLoading: false }),
  };
});

rs.mock('state/backend-api', () => {
  const actual = rs.requireActual<typeof import('state/backend-api')>('state/backend-api');
  return { ...actual, api: { ...actual.api, refreshSchemaTypes: rs.fn() } };
});

function renderList(search: string) {
  const query = `?q=${encodeURIComponent(search)}`;
  return renderWithFileRoutes(
    <NuqsTestingAdapter hasMemory searchParams={query}>
      <SchemaList />
    </NuqsTestingAdapter>,
    { initialLocation: `/schema-registry${query}` }
  );
}

const subjectLinks = () => screen.queryAllByTestId('schema-registry-table-name').map((link) => link.textContent);

describe('the SchemaList GUID search', () => {
  beforeEach(() => {
    guidUsages.data = undefined;
    guidUsages.isError = false;
  });

  test('lists the subjects that use the schema and the subjects named like the GUID', async () => {
    guidUsages.data = [{ subject: 'orders-value', version: 1 }];

    renderList(GUID);

    await waitFor(() => expect(subjectLinks()).toStrictEqual(['orders-value', `events-${GUID}-value`]));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('says that the lookup failed and keeps the name matches', async () => {
    guidUsages.isError = true;

    renderList(GUID);

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(`Failed to look up the subjects that use schema GUID ${GUID}`)
    );
    expect(subjectLinks()).toStrictEqual([`events-${GUID}-value`]);
  });
});
