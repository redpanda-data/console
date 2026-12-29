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
import { restUrl, setupRestServer } from 'backend.test-utils';
import { HttpResponse, http } from 'msw';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import type { SchemaRegistrySubject, SchemaRegistrySubjectDetails, SchemaVersion } from 'state/rest-interfaces';
import { renderWithFileRoutes, screen, waitFor } from 'test-utils';

import SchemaList from './schema-list';

const GUID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';

const SUBJECTS: SchemaRegistrySubject[] = [
  { name: 'orders-value', isSoftDeleted: false },
  { name: `events-${GUID}-value`, isSoftDeleted: false },
];

const server = setupRestServer(
  http.get(restUrl('/schema-registry/subjects'), () => HttpResponse.json(SUBJECTS)),
  http.get(restUrl('/schema-registry/contexts'), () => HttpResponse.json([])),
  http.get(restUrl('/schema-registry/mode'), () => HttpResponse.json({ mode: 'READWRITE' })),
  http.get(restUrl('/schema-registry/config'), () => HttpResponse.json({ compatibility: 'BACKWARD' })),
  http.get(restUrl('/schema-registry/subjects/:subject/versions/all'), ({ params }) => {
    const details: SchemaRegistrySubjectDetails = {
      name: String(params.subject),
      type: 'AVRO',
      compatibility: 'BACKWARD',
      mode: 'READWRITE',
      latestActiveVersion: 1,
      versions: [{ version: 1, isSoftDeleted: false }],
      schemas: [],
    };
    return HttpResponse.json(details);
  })
);
const guidUsagesUrl = restUrl(`/schema-registry/schemas/guids/${GUID}/versions`);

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
  test('lists the subjects that use the schema and the subjects named like the GUID', async () => {
    const usages: SchemaVersion[] = [{ subject: 'orders-value', version: 1 }];
    server.use(http.get(guidUsagesUrl, () => HttpResponse.json(usages)));

    renderList(GUID);

    await waitFor(() => expect(subjectLinks()).toEqual(['orders-value', `events-${GUID}-value`]));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('says that the lookup failed and keeps the name matches', async () => {
    server.use(http.get(guidUsagesUrl, () => new HttpResponse(null, { status: 503 })));

    renderList(GUID);

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(`Failed to look up the subjects that use schema GUID ${GUID}`)
    );
    await waitFor(() => expect(subjectLinks()).toEqual([`events-${GUID}-value`]));
  });
});
