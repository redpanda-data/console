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

import { timestampDate, timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt';
import type { Pipeline } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useExecuteInstantQuery, useExecuteRangeQuery, useListQueries } from 'react-query/api/observability';
import { getTimeRanges, type TimeRange } from 'utils/time-range';

import type { PipelineFlowNode } from '../utils/pipeline-flow-parser';
import {
  bindStepMetrics,
  buildStepMetricsModel,
  MIN_STEP_WINDOW_S,
  parseStepSnapshot,
  STEP_QUERY,
  type StepBinding,
  type StepMetricsMode,
  type StepMetricsModel,
  type StepPercentile,
  type StepSnapshot,
  stepWindow,
} from '../utils/step-metrics';

/** The Monitor tab's choices. */
export const STEP_TIME_RANGES = getTimeRanges(12 * 60 * 60 * 1000);
const DEFAULT_RANGE: TimeRange = '15m';
const POLL_MS = 30_000;

export type StepMetricsSettings = {
  mode: StepMetricsMode;
  percentile: StepPercentile;
  range: TimeRange;
};

export const DEFAULT_STEP_METRICS_SETTINGS: StepMetricsSettings = {
  mode: 'latency',
  percentile: 'p99',
  range: DEFAULT_RANGE,
};

export type StepMetricsStatus =
  /** The dataplane serves no per-step queries. */
  | 'unavailable'
  /** The window since the last config update is too short to rate. */
  | 'collecting'
  | 'loading'
  | 'error'
  /** Queried, but no series for this pipeline in the window. */
  | 'empty'
  | 'ready';

export type StepMetricsState = {
  status: StepMetricsStatus;
  /** Whether the catalog serves the queries; undefined until it answers. */
  available?: boolean;
  model?: StepMetricsModel;
  bindings: Map<string, StepBinding>;
  /** Seconds the query covers, and whether the last config update cut it short. */
  window: { seconds: number; clamped: boolean };
  /** Epoch ms of the last config update, when known. */
  sinceMs?: number;
  updatedAt?: number;
  isFetching: boolean;
  refresh: () => void;
};

const rangeMsOf = (range: TimeRange): number => STEP_TIME_RANGES.find((r) => r.value === range)?.ms ?? 15 * 60 * 1000;

// Wall clock, ticking each poll, so the clamped window can grow without re-rendering every second.
function usePollClock(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const id = setInterval(() => setNow(Date.now()), POLL_MS);
    return () => clearInterval(id);
  }, [enabled]);
  return now;
}

// Whether the catalog serves the instant queries this view needs.
function useStepQueryCatalog(enabled: boolean) {
  const { data, isLoading, isError, refetch } = useListQueries(
    { filter: { tags: { component: 'redpanda-connect', category: 'pipeline-steps' } } },
    { enabled }
  );
  const names = new Set(data?.queries?.map((q) => q.name));
  return {
    available: names.has(STEP_QUERY.rates) && names.has(STEP_QUERY.latency),
    hasSeries: names.has(STEP_QUERY.series),
    isLoading,
    isError,
    refetch,
  };
}

function statusOf({
  enabled,
  catalog,
  window,
  queries,
  hasSeries,
}: {
  enabled: boolean;
  catalog: ReturnType<typeof useStepQueryCatalog>;
  window: { seconds: number };
  queries: { isPending: boolean; isError: boolean }[];
  hasSeries: boolean;
}): StepMetricsStatus {
  if (!enabled || catalog.isLoading) {
    return 'loading';
  }
  if (catalog.isError || !catalog.available) {
    return 'unavailable';
  }
  if (window.seconds < MIN_STEP_WINDOW_S) {
    return 'collecting';
  }
  return queryStatus(queries, hasSeries);
}

function queryStatus(queries: { isPending: boolean; isError: boolean }[], hasSeries: boolean): StepMetricsStatus {
  if (queries.some((q) => q.isError)) {
    return 'error';
  }
  if (queries.some((q) => q.isPending)) {
    return 'loading';
  }
  return hasSeries ? 'ready' : 'empty';
}

// The two instant queries for the window, polled while `ready`.
function useStepSnapshot(pipelineId: string, window: { seconds: number }, ready: boolean) {
  const request = (queryName: string) => ({
    queryName,
    params: { filters: { pipeline_id: pipelineId, window: `${window.seconds}s` } },
  });
  const opts = { enabled: ready, refetchInterval: POLL_MS } as const;
  const rates = useExecuteInstantQuery(request(STEP_QUERY.rates), opts);
  const latency = useExecuteInstantQuery(request(STEP_QUERY.latency), opts);
  const snapshot = useMemo(
    () => parseStepSnapshot(rates.data?.results ?? [], latency.data?.results ?? []),
    [rates.data, latency.data]
  );
  return {
    snapshot,
    queries: [rates, latency],
    updatedAt: Math.max(rates.dataUpdatedAt, latency.dataUpdatedAt) || undefined,
    isFetching: rates.isFetching || latency.isFetching,
    refetchRates: rates.refetch,
    refetchLatency: latency.refetch,
  };
}

// The canvas nodes' bindings, and their metrics for the percentile.
function useStepModel(
  enabled: boolean,
  yaml: string,
  nodes: PipelineFlowNode[],
  snapshot: StepSnapshot,
  percentile: StepPercentile
) {
  const bindings = useMemo(
    () => (enabled ? bindStepMetrics(yaml, nodes) : new Map<string, StepBinding>()),
    [enabled, yaml, nodes]
  );
  const model = useMemo(() => buildStepMetricsModel(bindings, snapshot, percentile), [bindings, snapshot, percentile]);
  return { bindings, model };
}

/** Per-step metrics of a deployed pipeline over the selected window, polled while shown. */
export function useStepMetrics({
  pipeline,
  yaml,
  nodes,
  settings,
  enabled,
}: {
  pipeline: Pick<Pipeline, 'id' | 'updateTime'>;
  yaml: string;
  nodes: PipelineFlowNode[];
  settings: StepMetricsSettings;
  enabled: boolean;
}): StepMetricsState {
  const catalog = useStepQueryCatalog(enabled);
  const now = usePollClock(enabled);
  const sinceMs = pipeline.updateTime ? timestampMs(pipeline.updateTime) : undefined;
  const window = stepWindow(rangeMsOf(settings.range), now, sinceMs);
  const data = useStepSnapshot(
    pipeline.id,
    window,
    enabled && catalog.available && window.seconds >= MIN_STEP_WINDOW_S
  );
  const { bindings, model } = useStepModel(enabled, yaml, nodes, data.snapshot, settings.percentile);
  const refresh = useCallback(() => {
    // Each refetch reports its own failure through the query state shown in the toolbar.
    catalog.refetch();
    data.refetchRates();
    data.refetchLatency();
  }, [catalog.refetch, data.refetchRates, data.refetchLatency]);
  const status = statusOf({
    enabled,
    catalog,
    window,
    queries: data.queries,
    hasSeries: data.snapshot.entries.size > 0,
  });
  return {
    status,
    available: enabled && !catalog.isLoading ? catalog.available && !catalog.isError : undefined,
    model: status === 'ready' ? model : undefined,
    bindings,
    window,
    sinceMs,
    updatedAt: data.updatedAt,
    isFetching: data.isFetching,
    refresh,
  };
}

// ── One step over time ───────────────────────────────────────────────────

// The series query's filters only take plain path segments and labels.
const SERIES_PATH = /^root(\.[A-Za-z0-9_-]+)*$/;
const SERIES_LABEL = /^[A-Za-z0-9_-]*$/;

export type StepSeriesPoint = { t: number; value: number };

const QUANTILE_OF: Record<Exclude<StepPercentile, 'mean'>, string> = { p50: '0.5', p90: '0.9', p99: '0.99' };

/** Whether a step's series can be charted. */
export function canChartStep(binding: StepBinding): boolean {
  return SERIES_PATH.test(binding.path) && SERIES_LABEL.test(binding.label ?? '');
}

/** The selected step's latency and rates over the window, for the inspector's trend. */
export function useStepSeries({
  pipelineId,
  binding,
  window,
  enabled,
}: {
  pipelineId: string;
  binding?: StepBinding;
  window: { seconds: number };
  enabled: boolean;
}) {
  const [end] = useState(() => Date.now());
  const chartable = Boolean(binding && canChartStep(binding));
  const startMs = end - window.seconds * 1000;
  const query = useExecuteRangeQuery(
    {
      queryName: STEP_QUERY.series,
      params: {
        start: timestampFromMs(Math.floor(startMs / 60_000) * 60_000),
        filters: { pipeline_id: pipelineId, path: binding?.path ?? '', label: binding?.label ?? '' },
      },
    },
    { enabled: enabled && chartable && window.seconds >= MIN_STEP_WINDOW_S, refetchInterval: POLL_MS }
  );
  const series = useMemo(() => {
    const byKey = new Map<string, StepSeriesPoint[]>();
    for (const result of query.data?.results ?? []) {
      const metric = result.labels.metric ?? result.name;
      const key = metric === 'latency' ? `latency:${result.labels.quantile ?? ''}` : metric;
      const points: StepSeriesPoint[] = [];
      for (const point of result.values) {
        if (point.timestamp && typeof point.value === 'number' && Number.isFinite(point.value)) {
          points.push({ t: timestampDate(point.timestamp).getTime(), value: point.value });
        }
      }
      byKey.set(key, points);
    }
    return byKey;
  }, [query.data]);
  const pick = useCallback(
    (selector: StepPercentile | 'received' | 'sent' | 'errors'): StepSeriesPoint[] => {
      if (selector === 'mean') {
        return series.get('latency_mean') ?? [];
      }
      if (selector === 'p50' || selector === 'p90' || selector === 'p99') {
        return series.get(`latency:${QUANTILE_OF[selector]}`) ?? [];
      }
      return series.get(selector) ?? [];
    },
    [series]
  );
  return { chartable, pick, isLoading: query.isLoading, isError: query.isError };
}
