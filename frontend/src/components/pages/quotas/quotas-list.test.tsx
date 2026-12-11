import { createRouterTransport } from '@connectrpc/connect';
import { expect, test } from '@rstest/core';
import { type ListQuotasRequest, Quota_EntityType, Quota_ValueType } from 'protogen/redpanda/api/dataplane/v1/quota_pb';
import { listQuotas } from 'protogen/redpanda/api/dataplane/v1/quota-QuotaService_connectquery';
import { renderOnRoute, screen } from 'test-utils';

import QuotasList from './quotas-list';

const quotas = Array.from({ length: 140 }, (_, index) => ({
  entity: { entityType: Quota_EntityType.CLIENT_ID, entityName: `client-${index + 1}` },
  values: [{ valueType: Quota_ValueType.PRODUCER_BYTE_RATE, value: 1024 }],
}));

const API_DEFAULT_PAGE_SIZE = 100;
const pageOf = ({ pageSize }: ListQuotasRequest) =>
  pageSize < 0 ? quotas : quotas.slice(0, pageSize || API_DEFAULT_PAGE_SIZE);

test('lists every quota, not just the first page the API would return', async () => {
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listQuotas, (request) => ({ quotas: pageOf(request) }));
  });
  await renderOnRoute(<QuotasList />, '/quotas?page=6&pageSize=20', { transport });

  expect(await screen.findByText('client-140')).toBeInTheDocument();
  expect(screen.getByText('Page 7 of 7')).toBeInTheDocument();
});
