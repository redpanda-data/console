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

import { createContext, useCallback, useMemo } from 'react';
import { useExecuteInstantQuery, useListQueries } from 'react-query/api/observability';

import { PIPELINE_HEALTH_QUERY, type PipelineHealth, parsePipelineHealth } from '../utils/pipeline-health';

const POLL_MS = 30_000;

type Activity = ReadonlyMap<string, PipelineHealth> | 'loading' | 'unavailable';

// Changing column definitions remounts every cell, including any open row menus.
export const PipelineHealthContext = createContext<Activity>('loading');

export function usePipelineHealth(enabled: boolean) {
  const { data: catalog, refetch: reloadCatalog } = useListQueries(
    { filter: { tags: { component: 'redpanda-connect', category: 'pipeline-list' } } },
    { enabled }
  );
  const available = enabled && Boolean(catalog?.queries.some((q) => q.name === PIPELINE_HEALTH_QUERY));
  const { data, isError, isPaused, isFetchedAfterMount, refetch } = useExecuteInstantQuery(
    { queryName: PIPELINE_HEALTH_QUERY, params: { filters: {} } },
    // The federated client otherwise treats a five-minute-old snapshot as fresh.
    { enabled: available, refetchInterval: POLL_MS, staleTime: 0 }
  );
  const activity = useMemo<Activity>(() => {
    if (isError || isPaused) {
      return 'unavailable';
    }
    return data && isFetchedAfterMount ? parsePipelineHealth(data.results) : 'loading';
  }, [data, isError, isPaused, isFetchedAfterMount]);
  const refresh = useCallback(() => {
    if (enabled) {
      return available ? refetch() : reloadCatalog();
    }
  }, [available, enabled, refetch, reloadCatalog]);
  return { available, activity, refresh };
}
