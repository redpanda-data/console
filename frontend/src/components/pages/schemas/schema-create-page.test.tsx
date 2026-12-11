import { expect, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { restUrl, setupRestServer } from 'backend.test-utils';
import { HttpResponse, http } from 'msw';
import { renderWithFileRoutes, screen } from 'test-utils';

import { SchemaCreatePage } from './schema-create-page';

const subjects = Promise.withResolvers<{ name: string; isSoftDeleted: boolean }[]>();

setupRestServer(
  http.get(restUrl('/schema-registry/subjects'), async () => HttpResponse.json(await subjects.promise)),
  http.get(restUrl('/schema-registry/contexts'), () => HttpResponse.json([])),
  http.get(restUrl('/schema-registry/schemas/types'), () => HttpResponse.json({ schemaTypes: ['AVRO'] })),
  http.get(restUrl('/topics'), () => HttpResponse.json({ topics: [] }))
);

test('offers subjects that load after a reference was added', async () => {
  const user = userEvent.setup();
  renderWithFileRoutes(<SchemaCreatePage matchedPath="/schema-registry/create" />);
  await user.click(screen.getByRole('button', { name: 'Add reference' }));

  subjects.resolve([
    { name: 'orders-value', isSoftDeleted: false },
    { name: 'retired-value', isSoftDeleted: true },
  ]);
  await user.click(screen.getByTestId('schema-create-reference-subject-select-0'));

  expect(await screen.findByRole('option', { name: 'orders-value' })).toBeVisible();
  expect(screen.queryByRole('option', { name: 'retired-value' })).not.toBeInTheDocument();
});
