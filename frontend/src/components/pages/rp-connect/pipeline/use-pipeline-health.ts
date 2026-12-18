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

import { useMemo } from 'react';
import { useExecuteInstantQuery, useListQueries } from 'react-query/api/observability';

import { PIPELINE_HEALTH_QUERY, type PipelineHealth, parsePipelineHealth } from '../utils/pipeline-health';

/** How often the list reads every pipeline's health again. */
export const PIPELINE_HEALTH_POLL_MS = 30_000;

const NO_HEALTH: ReadonlyMap<string, PipelineHealth> = new Map();

/**
 * Every pipeline's health, by id: undefined where the catalog doesn't serve the query, so the list
 * leaves its column out; empty until the first read.
 */
export function usePipelineHealth(enabled: boolean): ReadonlyMap<string, PipelineHealth> | undefined {
  const catalog = useListQueries(
    { filter: { tags: { component: 'redpanda-connect', category: 'pipeline-list' } } },
    { enabled }
  );
  const available = enabled && (catalog.data?.queries?.some((q) => q.name === PIPELINE_HEALTH_QUERY) ?? false);
  const { data } = useExecuteInstantQuery(
    { queryName: PIPELINE_HEALTH_QUERY, params: { filters: {} } },
    { enabled: available, refetchInterval: PIPELINE_HEALTH_POLL_MS, keepPrevious: true }
  );
  return useMemo(() => {
    if (!available) {
      return;
    }
    return data ? parsePipelineHealth(data.results) : NO_HEALTH;
  }, [available, data]);
}
