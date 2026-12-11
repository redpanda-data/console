// Copyright 2026 Redpanda Data, Inc.

import { create } from '@bufbuild/protobuf';
import { timestampFromMs } from '@bufbuild/protobuf/wkt';
import { createRouterTransport } from '@connectrpc/connect';
import { expect, test } from '@rstest/core';
import { screen, waitFor } from '@testing-library/react';
import {
  DataPointSchema,
  ExecuteRangeQueryResponseSchema,
  ListQueriesResponseSchema,
  QueryMetadataSchema,
  TimeSeriesSchema,
} from 'protogen/redpanda/api/dataplane/v1alpha3/observability_pb';
import {
  executeRangeQuery,
  listQueries,
} from 'protogen/redpanda/api/dataplane/v1alpha3/observability-ObservabilityService_connectquery';

import { PipelineThroughputCard } from './pipeline-throughput-card';
import { renderWithTransport } from '../../../../browser.test-utils';

const INPUT_QUERY = 'connect_input_received';
const OUTPUT_QUERY = 'connect_output_sent';

test('draws one curve for ingress and one for egress', async () => {
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listQueries, () =>
      create(ListQueriesResponseSchema, {
        queries: [INPUT_QUERY, OUTPUT_QUERY].map((name) => create(QueryMetadataSchema, { name })),
      })
    );
    rpc(executeRangeQuery, ({ queryName, params }) => {
      const values = queryName === INPUT_QUERY ? [100, 200] : [80, 150];
      const end = Number(params?.end?.seconds) * 1000;
      return create(ExecuteRangeQueryResponseSchema, {
        results: [
          create(TimeSeriesSchema, {
            values: values.map((value, index) =>
              create(DataPointSchema, { timestamp: timestampFromMs(end - (1 - index) * 60_000), value })
            ),
          }),
        ],
      });
    });
  });

  const { container } = renderWithTransport(<PipelineThroughputCard pipelineId="orders" />, transport);

  expect(await screen.findByText('Ingress')).toBeVisible();
  expect(screen.getByText('Egress')).toBeVisible();
  await waitFor(() => {
    const curves = [...container.querySelectorAll('.recharts-area-curve')].map((curve) => curve.getAttribute('d'));
    expect(curves).toHaveLength(2);
    expect(new Set(curves).size).toBe(2);
  });
  expect(screen.queryByText('No throughput data yet')).not.toBeInTheDocument();
});
