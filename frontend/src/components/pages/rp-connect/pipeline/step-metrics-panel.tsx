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

import { ChevronDownIcon, ClockIcon } from 'components/icons';
import { ElementTooltip } from 'components/misc/element-tooltip';
import { Button } from 'components/redpanda-ui/components/button';
import { type ChartConfig, ChartContainer, ChartTooltip } from 'components/redpanda-ui/components/chart';
import { CopyButton } from 'components/redpanda-ui/components/copy-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from 'components/redpanda-ui/components/dropdown-menu';
import { Progress } from 'components/redpanda-ui/components/progress';
import { Tabs, TabsList, TabsTrigger } from 'components/redpanda-ui/components/tabs';
import { cn } from 'components/redpanda-ui/lib/utils';
import { RefreshButton } from 'components/ui/refresh-button';
import { ChevronRight } from 'lucide-react';
import type { Pipeline } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Area, AreaChart, XAxis, YAxis } from 'recharts';
import type { TimeRange } from 'utils/time-range';

import { useCanvasViewPrefs } from './canvas-view-prefs';
import { StepLogsSection } from './pipeline-errors-panel';
import type { CanvasStepMetrics } from './pipeline-flow-canvas';
import type { CardStepMetrics } from './step-metrics-card';
import { useStepErrors } from './use-step-errors';
import {
  DEFAULT_STEP_METRICS_SETTINGS,
  STEP_TIME_RANGES,
  type StepMetricsSettings,
  type StepMetricsState,
  useStepMetrics,
  useStepSeries,
} from './use-step-metrics';
import type { PipelineFlowNode } from '../utils/pipeline-flow-parser';
import {
  edgeRate,
  edgeWidth,
  flowChange,
  formatLatency,
  formatRate,
  formatShare,
  formatWindow,
  isEstimated,
  MIN_STEP_WINDOW_S,
  percentileLabel,
  percentText,
  STEP_PERCENTILES,
  type StepBinding,
  type StepCardSummary,
  type StepChartPoint,
  type StepCombine,
  type StepEntry,
  type StepEstimateCause,
  type StepMetrics,
  type StepMetricsMode,
  type StepMetricsModel,
  type StepPercentile,
  type StepSeriesPoint,
  type SwitchRoute,
  shareOverlapNotes,
  stepCardSummary,
  stepWeight,
  switchBypass,
  switchRoutes,
  withGaps,
} from '../utils/step-metrics';

const MODES: { value: StepMetricsMode; label: string }[] = [
  { value: 'latency', label: 'Latency' },
  { value: 'throughput', label: 'Throughput' },
  { value: 'errors', label: 'Errors' },
];

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

// ── Toolbar ──────────────────────────────────────────────────────────────

// "updated 10 s ago", re-read every few seconds.
function useAgo(at: number | undefined): string | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);
  if (at === undefined) {
    return;
  }
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  return seconds < 5 ? 'just now' : `${formatWindow(seconds)} ago`;
}

// Only worth saying when the numbers combine several replicas.
const replicasText = (replicas: number | undefined): string | undefined =>
  replicas !== undefined && replicas > 1 ? `All ${replicas} replicas` : undefined;

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function statusText(state: StepMetricsState, ago: string | undefined): string {
  switch (state.status) {
    case 'unavailable':
      return 'Per-step metrics are not available on this cluster yet';
    case 'collecting':
      return `Collecting data since the config update; numbers appear after ${formatWindow(MIN_STEP_WINDOW_S)}`;
    case 'loading':
      return 'Loading metrics…';
    case 'error':
      return 'Could not load metrics';
    case 'empty':
      return 'No metrics in this window. Is the pipeline running?';
    default: {
      return capitalized(
        [
          replicasText(state.model?.replicas),
          state.window.clamped ? `since the config update ${formatWindow(state.window.seconds)} ago` : undefined,
          ago ? `updated ${ago}` : undefined,
        ]
          .filter(Boolean)
          .join(' · ')
      );
    }
  }
}

// The mode switch: a segmented control, quieter than a toggle group's filled segment.
function ModeSwitch({ mode, onChange }: { mode: StepMetricsMode; onChange: (mode: StepMetricsMode) => void }) {
  return (
    <Tabs onValueChange={(value) => onChange(value as StepMetricsMode)} value={mode}>
      <TabsList aria-label="Metric" className="h-8">
        {MODES.map((option) => (
          <TabsTrigger key={option.value} value={option.value}>
            {option.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

// A compact menu of choices behind a button that shows the current one.
function ChoiceMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  children,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  children: ReactNode;
}) {
  const current = options.find((option) => option.value === value)?.label ?? value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button aria-label={`${label}: ${current}`} size="sm" variant="ghost" />}>
        {children}
        <ChevronDownIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          <DropdownMenuRadioGroup onValueChange={(next) => onChange(next as T)} value={value}>
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const LAST_PREFIX = /^Last /;
// "15 minutes" for "Last 15 minutes": the clock beside it already says it is a window.
const rangeShortLabel = (range: TimeRange): string =>
  (STEP_TIME_RANGES.find((r) => r.value === range)?.label ?? range).replace(LAST_PREFIX, '');

// Whether the status says more than when the numbers were read, which the refresh button's tooltip carries.
const isNotice = (state: StepMetricsState): boolean =>
  state.status !== 'ready' || state.window.clamped || replicasText(state.model?.replicas) !== undefined;

// How fresh the numbers are, beside the button that refreshes them. Shown only when it is a notice.
function FreshnessStatus({ state, inTabRow }: { state: StepMetricsState; inTabRow: boolean }) {
  const text = statusText(state, useAgo(state.updatedAt));
  const shown = isNotice(state);
  return (
    <span className={cn('flex min-w-0 items-center gap-0.5', inTabRow ? 'order-first shrink' : 'ml-auto')}>
      <ElementTooltip content={inTabRow && shown ? text : undefined}>
        <span
          aria-live="polite"
          className={cn(
            'min-w-0 truncate text-body-sm text-muted-foreground',
            state.status === 'error' && 'text-destructive',
            !shown && 'sr-only'
          )}
          data-testid="step-metrics-status"
        >
          {text}
        </span>
      </ElementTooltip>
      {/* A span holds the tooltip: the button is disabled while it refreshes, and would drop it. */}
      <ElementTooltip content={shown ? undefined : text}>
        <span className="flex">
          <RefreshButton loading={state.isFetching} onClick={state.refresh} size="icon-sm" />
        </span>
      </ElementTooltip>
    </span>
  );
}

/** Mode, percentile and window controls, with what the numbers cover: in the tab row, or a bar above the canvas. */
export function StepMetricsToolbar({
  settings,
  onSettingsChange,
  state,
  inTabRow = false,
}: {
  settings: StepMetricsSettings;
  onSettingsChange: (next: StepMetricsSettings) => void;
  state: StepMetricsState;
  inTabRow?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex items-center gap-4',
        inTabRow ? 'pointer-events-auto min-w-0' : 'flex-wrap border-b border-border bg-background px-3 py-2'
      )}
      data-testid="step-metrics-toolbar"
    >
      <span className="flex items-center gap-1">
        {/* Before the mode it qualifies ("p99 latency"), so showing it moves nothing the pointer is on. */}
        {settings.mode === 'latency' ? (
          <ChoiceMenu
            label="Percentile"
            onChange={(percentile) => onSettingsChange({ ...settings, percentile })}
            options={STEP_PERCENTILES}
            value={settings.percentile}
          >
            {percentileLabel(settings.percentile)}
          </ChoiceMenu>
        ) : null}
        <ModeSwitch mode={settings.mode} onChange={(mode) => onSettingsChange({ ...settings, mode })} />
      </span>
      <ChoiceMenu
        label="Window"
        onChange={(range) => onSettingsChange({ ...settings, range })}
        options={STEP_TIME_RANGES}
        value={settings.range}
      >
        <ClockIcon aria-hidden />
        {rangeShortLabel(settings.range)}
      </ChoiceMenu>
      <FreshnessStatus inTabRow={inTabRow} state={state} />
    </div>
  );
}

// ── Legend ───────────────────────────────────────────────────────────────

const Swatch = ({ color, strength, border }: { color: string; strength: number; border?: string }) => (
  <span
    className={cn('inline-block h-3 w-4 shrink-0 rounded-sm border', border ?? 'border-border')}
    style={{ backgroundColor: `color-mix(in srgb, ${color} ${strength}%, var(--color-card))` }}
  />
);

// The footer tints and card borders, from a small part of the slowest step's time to the slowest itself.
const LATENCY_SCALE: { color: string; strength: number; border?: string; hint: string }[] = [
  { color: 'var(--color-warning)', strength: 0, hint: 'Under 5% of the slowest step’s time' },
  { color: 'var(--color-warning)', strength: 10, hint: '5–40% of the slowest step’s time' },
  {
    color: 'var(--color-warning)',
    strength: 24,
    border: 'border-warning/70',
    hint: '40% or more of the slowest step’s time',
  },
  { color: 'var(--color-destructive)', strength: 16, border: 'border-destructive', hint: 'The slowest step' },
];

const LatencyScale = () => (
  <div className="flex items-center gap-1.5">
    Time
    <span className="flex items-center gap-0.5">
      {LATENCY_SCALE.map((step) => (
        <ElementTooltip content={step.hint} key={step.hint}>
          <span aria-label={step.hint} className="flex" role="img">
            <Swatch border={step.border} color={step.color} strength={step.strength} />
          </span>
        </ElementTooltip>
      ))}
    </span>
    slowest
  </div>
);

/** The metrics half of the canvas legend: one row. */
export function StepMetricsLegend({ mode }: { mode: StepMetricsMode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {mode === 'latency' ? <LatencyScale /> : null}
      {mode === 'errors' ? (
        <div className="flex items-center gap-1.5">
          <Swatch border="border-destructive/60" color="var(--color-destructive)" strength={10} />
          Has errors
        </div>
      ) : null}
      {mode === 'latency' ? <span>% of end to end</span> : null}
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block h-1.5 w-4 shrink-0 rounded-full bg-primary" />
        Width = msg/s
      </span>
    </div>
  );
}

// ── Canvas overlay ───────────────────────────────────────────────────────

const PLACEHOLDER_TEXT: Partial<Record<StepMetricsState['status'], string>> = {
  collecting: 'Collecting data…',
  loading: 'Loading…',
};

function placeholderCard(status: StepMetricsState['status']): StepCardSummary {
  const primary = PLACEHOLDER_TEXT[status] ?? '—';
  return { primary, tone: 'muted', tint: 'none', description: primary };
}

// Each bound node's footer: its numbers once the model is in, a placeholder until then.
function stepCards(
  bindings: Map<string, StepBinding>,
  model: StepMetricsModel | undefined,
  status: StepMetricsState['status'],
  settings: StepMetricsSettings
): Map<string, CardStepMetrics> {
  const placeholder = placeholderCard(status);
  return new Map(
    [...bindings.values()].map((binding): [string, CardStepMetrics] => {
      if (!model) {
        return [binding.nodeId, placeholder];
      }
      const summary = stepCardSummary(model.byNode.get(binding.nodeId), settings.mode, settings.percentile);
      // The slowest badge belongs to latency mode.
      return [
        binding.nodeId,
        { ...summary, slowest: settings.mode === 'latency' && model.slowestNodeId === binding.nodeId },
      ];
    })
  );
}

/** Card footers, edge widths and legend for the canvas, while metrics are on. */
export function useCanvasStepMetrics(
  state: StepMetricsState,
  settings: StepMetricsSettings
): CanvasStepMetrics | undefined {
  const { available, bindings, model, status } = state;
  return useMemo(() => {
    if (!available) {
      return;
    }
    return {
      cards: stepCards(bindings, model, status, settings),
      edgeWidth: model ? (source, target) => edgeWidth(edgeRate(source, target, model), model.maxRate) : undefined,
      edgeFlows: model ? (source, target) => (edgeRate(source, target, model) ?? 0) > 0 : undefined,
      bypass: model ? (switchId) => switchBypass(switchId, model) : undefined,
      legend: <StepMetricsLegend mode={settings.mode} />,
    };
  }, [available, bindings, model, status, settings]);
}

// ── Inspector detail ─────────────────────────────────────────────────────

type StatCell = { label: string; value: string; tone?: 'error' };

function kindOf(binding: StepBinding): 'input' | 'processor' | 'output' | 'cache' | 'rate_limit' {
  if (binding.resourceKey === 'cache_resources') {
    return 'cache';
  }
  if (binding.resourceKey === 'rate_limit_resources') {
    return 'rate_limit';
  }
  if (binding.resourceKey?.endsWith('_resources')) {
    return binding.resourceKey.replace('_resources', '') as 'input' | 'processor' | 'output';
  }
  return binding.role === 'resource' ? 'processor' : binding.role;
}

const LATENCY_CELLS: { label: string; percentile: StepPercentile }[] = [
  { label: 'p50', percentile: 'p50' },
  { label: 'p90', percentile: 'p90' },
  { label: 'p99', percentile: 'p99' },
  { label: 'Mean', percentile: 'mean' },
];

function latencyCells(m: StepMetrics): StatCell[] {
  return LATENCY_CELLS.map(({ label, percentile }) => {
    const value = formatLatency(m.latency[percentile]);
    return { label, value: isEstimated(m, percentile) && value !== '—' ? `≈ ${value}` : value };
  });
}

// An output that writes a different number of messages than it takes in shows both.
const intakeCells = (m: StepMetrics): StatCell[] =>
  m.binding.role === 'output' && flowChange(m) ? [{ label: 'In', value: formatRate(m.rateIn) }] : [];

function errorCell(m: StepMetrics, label = 'Errors'): StatCell {
  return { label, value: formatRate(m.errors), ...(m.errors ? { tone: 'error' as const } : {}) };
}

function statCells(m: StepMetrics, replicas: number | undefined): StatCell[] {
  const kind = kindOf(m.binding);
  const batch = m.batchSize === undefined ? '—' : m.batchSize.toFixed(m.batchSize < 10 ? 1 : 0);
  const tail = [...(replicas === undefined ? [] : [{ label: 'Replicas', value: String(replicas) }])];
  switch (kind) {
    case 'input':
      return [
        { label: 'Read', value: formatRate(m.rateOut) },
        errorCell(m, 'Conn. errors'),
        { label: 'Batch size', value: batch },
        ...latencyCells(m),
        ...tail,
      ];
    case 'output':
      return [
        ...intakeCells(m),
        { label: 'Written', value: formatRate(m.rateOut) },
        errorCell(m),
        { label: 'Batch size', value: batch },
        ...latencyCells(m),
        ...tail,
      ];
    case 'cache':
      return [
        { label: 'Calls', value: formatRate(m.rateIn) },
        { label: 'Misses', value: formatRate(m.cacheMisses) },
        errorCell(m),
        ...latencyCells(m),
        ...tail,
      ];
    case 'rate_limit':
      return [
        { label: 'Checks', value: formatRate(m.rateIn) },
        { label: 'Throttled', value: formatRate(m.throttled) },
        errorCell(m),
        ...tail,
      ];
    default:
      return [
        { label: 'In', value: formatRate(m.rateIn) },
        { label: 'Out', value: formatRate(m.rateOut) },
        errorCell(m),
        ...latencyCells(m),
        { label: 'Batch size', value: batch },
        ...tail,
      ];
  }
}

const LATENCY_LABELS = new Set(LATENCY_CELLS.map((c) => c.label));

// The rates, errors and the chosen latency lead; the other latencies, batch size and replicas are
// detail. An input's latency is end to end, which the line under them gives, so its batch size leads.
function splitCells(
  cells: StatCell[],
  percentile: StepPercentile,
  role: StepBinding['role']
): { headline: StatCell[]; detail: StatCell[] } {
  const chosen = LATENCY_CELLS.find((c) => c.percentile === percentile)?.label;
  const leads = (cell: StatCell) => {
    if (LATENCY_LABELS.has(cell.label)) {
      return role !== 'input' && cell.label === chosen;
    }
    if (cell.label === 'Batch size') {
      return role === 'input' && cell.value !== '—';
    }
    return cell.label !== 'Replicas';
  };
  return { headline: cells.filter(leads), detail: cells.filter((cell) => !leads(cell)) };
}

const StatGrid = ({ cells, columns = 3 }: { cells: StatCell[]; columns?: number }) => (
  <dl className="grid gap-x-3 gap-y-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
    {cells.map((cell) => (
      <div className="flex min-w-0 flex-col gap-0.5" key={cell.label}>
        <dt className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">{cell.label}</dt>
        <dd
          className={cn('truncate text-body font-semibold tabular-nums', cell.tone === 'error' && 'text-destructive')}
        >
          {cell.value}
        </dd>
      </div>
    ))}
  </dl>
);

function ShareBar({ m, model, percentile }: { m: StepMetrics; model: StepMetricsModel; percentile: StepPercentile }) {
  const total = model.endToEnd[percentile];
  const pct = percentileLabel(percentile);
  if (m.binding.role === 'input') {
    return (
      <p className="text-body-sm text-muted-foreground">
        {pct} end-to-end latency{m.binding.topLevelInput ? '' : ' of the messages this input reads'}, from read to ack:{' '}
        <span className="font-semibold text-foreground">{formatLatency(m.latency[percentile])}</span>
      </p>
    );
  }
  if (m.share === undefined) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid="step-metrics-share">
      <div className="flex items-baseline justify-between gap-2 text-body-sm">
        <span className="text-muted-foreground">
          Share of end-to-end {pct} ({formatLatency(total)})
        </span>
        <span className="font-semibold tabular-nums">{formatShare(m.share)}</span>
      </div>
      <Progress aria-label={`Share of end-to-end ${pct}`} value={Math.round(m.share * 100)} />
    </div>
  );
}

const SERIES_LABEL: Record<StepMetricsMode, string> = {
  latency: 'latency',
  throughput: 'messages per second',
  errors: 'errors per second',
};

const sparkConfig = { value: { label: 'Value', color: 'var(--color-primary)' } } satisfies ChartConfig;

// Spans the whole window on a time axis, so a stretch without samples shows as one.
function Sparkline({
  points,
  range,
  format,
  tone,
}: {
  points: StepSeriesPoint[];
  range: [number, number];
  format: (v: number) => string;
  tone?: 'error';
}) {
  const id = useId().replaceAll(':', '');
  const color = tone === 'error' ? 'var(--color-destructive)' : 'var(--color-primary)';
  return (
    <ChartContainer className="aspect-auto h-12 w-full" config={sparkConfig}>
      <AreaChart data={withGaps(points)} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={`spark-${id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.35} />
            <stop offset="95%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <XAxis dataKey="t" domain={range} hide type="number" />
        <YAxis domain={[0, 'auto']} hide />
        <ChartTooltip
          content={({ active, payload }) => {
            const point = active ? (payload?.[0]?.payload as StepChartPoint | undefined) : undefined;
            return point && point.value !== null ? (
              <div className="rounded-md border border-border bg-background px-2 py-1 text-body-sm shadow-sm">
                <div className="font-semibold tabular-nums">{format(point.value)}</div>
                <div className="text-muted-foreground">{new Date(point.t).toLocaleTimeString()}</div>
              </div>
            ) : null;
          }}
          cursor={false}
        />
        <Area
          dataKey="value"
          fill={`url(#spark-${id})`}
          isAnimationActive={false}
          stroke={color}
          strokeWidth={1.5}
          type="monotone"
        />
      </AreaChart>
    </ChartContainer>
  );
}

// The series behind a card's throughput: outputs count writes, caches every call.
const FLOW_SERIES: Partial<Record<ReturnType<typeof kindOf>, 'sent' | 'calls'>> = { output: 'sent', cache: 'calls' };

// The points the trend draws for the mode, and how to read them.
function trendPoints(
  series: ReturnType<typeof useStepSeries>,
  m: StepMetrics,
  settings: StepMetricsSettings
): { points: StepSeriesPoint[]; format: (v: number) => string } {
  if (settings.mode === 'latency') {
    return { points: series.pick(settings.percentile), format: formatLatency };
  }
  if (settings.mode === 'errors') {
    return { points: series.pick('errors'), format: formatRate };
  }
  return { points: series.pick(FLOW_SERIES[kindOf(m.binding)] ?? 'received'), format: formatRate };
}

function trendTitle(settings: StepMetricsSettings, seconds: number, m: StepMetrics): string {
  const prefix = settings.mode === 'latency' ? `${percentileLabel(settings.percentile)} ` : '';
  const label =
    settings.mode === 'throughput' && kindOf(m.binding) === 'cache' ? 'calls per second' : SERIES_LABEL[settings.mode];
  return `${prefix}${label}, last ${formatWindow(seconds)}`;
}

type Trend = ReturnType<typeof trendPoints> & { peak?: string; empty?: string };

const isFlat = (points: StepSeriesPoint[]): boolean => points.length >= 2 && points.every((p) => p.value === 0);

// Why the window has nothing to draw: no errors, or nothing passed through the step.
function emptyNote(
  series: ReturnType<typeof useStepSeries>,
  m: StepMetrics,
  settings: StepMetricsSettings,
  points: StepSeriesPoint[]
): string | undefined {
  if (settings.mode === 'errors') {
    return isFlat(points) ? 'No errors' : undefined;
  }
  const kind = kindOf(m.binding);
  const flow = settings.mode === 'throughput' ? points : series.pick(FLOW_SERIES[kind] ?? 'received');
  if (!isFlat(flow)) {
    return;
  }
  return kind === 'cache' ? 'No calls' : 'No messages';
}

// What the trend draws, its peak for scale, or why it draws nothing.
function trendOf(
  series: ReturnType<typeof useStepSeries>,
  m: StepMetrics,
  settings: StepMetricsSettings,
  seconds: number
): Trend {
  const trend = trendPoints(series, m, settings);
  const empty = emptyNote(series, m, settings, trend.points);
  if (empty) {
    return { ...trend, empty: `${empty} in the last ${formatWindow(seconds)}.` };
  }
  const peak = trend.points.length >= 2 ? Math.max(...trend.points.map((p) => p.value)) : undefined;
  return { ...trend, peak: peak === undefined ? undefined : trend.format(peak) };
}

function TrendBody({
  series,
  trend,
  tone,
}: {
  series: ReturnType<typeof useStepSeries>;
  trend: Trend | undefined;
  tone?: 'error';
}) {
  if (!series.chartable) {
    return (
      <p className="text-body-sm text-muted-foreground">
        No trend for this step: it reports through the steps it holds.
      </p>
    );
  }
  if (series.isError) {
    return <p className="text-body-sm text-destructive">Could not load the trend.</p>;
  }
  if (!trend) {
    return <div className="h-12 animate-pulse rounded bg-surface-subtle" />;
  }
  if (trend.empty || trend.points.length < 2) {
    return <p className="text-body-sm text-muted-foreground">{trend.empty ?? 'Not enough data in the window yet.'}</p>;
  }
  return <Sparkline format={trend.format} points={trend.points} range={series.range} tone={tone} />;
}

function StepTrend({
  m,
  settings,
  state,
  pipelineId,
}: {
  m: StepMetrics;
  settings: StepMetricsSettings;
  state: StepMetricsState;
  pipelineId: string;
}) {
  const series = useStepSeries({
    pipelineId,
    binding: m.source === 'own' || m.source === 'shared' ? m.binding : undefined,
    window: state.window,
    enabled: true,
  });
  const ready = series.chartable && !series.isLoading && !series.isError;
  const trend = ready ? trendOf(series, m, settings, state.window.seconds) : undefined;
  return (
    <div className="flex flex-col gap-1" data-testid="step-metrics-trend">
      <div className="flex items-baseline justify-between gap-2 text-body-sm text-muted-foreground">
        <span className="first-letter:uppercase">{trendTitle(settings, state.window.seconds, m)}</span>
        {trend?.peak ? (
          <span className="shrink-0 tabular-nums" data-testid="step-metrics-trend-peak">
            Peak <span className="text-foreground">{trend.peak}</span>
          </span>
        ) : null}
      </div>
      <TrendBody series={series} tone={settings.mode === 'errors' ? 'error' : undefined} trend={trend} />
    </div>
  );
}

const relativePath = (entry: StepEntry, base: string): string =>
  entry.path.startsWith(`${base}.`) ? entry.path.slice(base.length + 1) : entry.path;

function HiddenSteps({ m, percentile }: { m: StepMetrics; percentile: StepPercentile }) {
  if (m.hidden.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid="step-metrics-hidden">
      <span className="text-body-sm text-muted-foreground">
        {plural(m.hidden.length, 'step')} inside this one {m.hidden.length === 1 ? 'is' : 'are'} not drawn on the canvas
      </span>
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {m.hidden.map((entry) => (
          <li className="flex items-center gap-2 px-2 py-1 text-body-sm" key={`${entry.path}:${entry.label}`}>
            <code className="min-w-0 flex-1 truncate font-mono text-2xs">{relativePath(entry, m.binding.path)}</code>
            <span className="shrink-0 tabular-nums">{formatRate(entry.stats.received ?? entry.stats.sent)}</span>
            <span className="w-16 shrink-0 text-right text-muted-foreground tabular-nums">
              {formatLatency(percentile === 'mean' ? undefined : entry.stats[percentile])}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const COMBINE_NOTES: Record<StepCombine, string> = {
  mixture: 'each batch goes to one of them, so its latency mixes theirs by the batches each handles',
  parallel: 'it writes to them at once, so its latency is the slowest write’s',
  sequential: 'it writes to them in turn, so its latency adds theirs up',
};

// How a wrapper's numbers follow from the inputs or outputs it holds.
function membersNote(m: StepMetrics): string {
  const role = m.binding.role === 'input' ? 'input' : 'output';
  const clauses = [`Rates add up the ${plural(m.parts.length, role)} it holds`];
  if (m.fanOutCounted) {
    clauses.push('a message a broker writes to several outputs counts once');
  }
  if (m.binding.fallback) {
    clauses.push('each batch is written by the first that succeeds, so its latency mixes theirs');
  } else if (m.combine && !m.binding.overlaps) {
    clauses.push(COMBINE_NOTES[m.combine]);
  }
  return `${clauses.join('; ')}.`;
}

// What an output that wraps others takes in, where it differs from what it writes.
function intakeNote(m: StepMetrics): string | undefined {
  const change = m.binding.role === 'output' ? flowChange(m) : undefined;
  if (!change) {
    return;
  }
  if (change.kind === 'split') {
    return 'In counts what the step before it sends. It writes more: cases with continue write a message once each.';
  }
  const isSwitch = m.parts.some((p) => p.path.startsWith(`${m.binding.path}.switch.`));
  return `In counts what the step before it sends. It writes fewer: messages that ${isSwitch ? 'match no case, or ' : ''}fail to write.`;
}

const ESTIMATE_NOTES: Record<StepEstimateCause, string> = {
  steps:
    'Connect doesn’t time a workflow branch, so its mean adds up its steps’ means, and its percentiles (≈) are estimated from theirs, taken as independent, replica by replica.',
  writes:
    'Connect doesn’t time a fan-out broker as a whole, so latency through one (≈) is estimated from its writes’, taken as independent, replica by replica.',
  cases:
    'Cases with continue split a batch across outputs, and it waits for all of them, so its latency (≈) is estimated from its writes’.',
  retries:
    'A batch that fails on one output moves on to the next, and Connect only times writes that succeed, so its latency (≈) leaves out the failed attempts.',
};

// Why the selected step's latency is estimated; a sum of writes still has an exact mean.
function estimateNotes(m: StepMetrics): string[] {
  const causes = m.estimated?.causes ?? [];
  return causes.map((cause) =>
    cause === 'writes' && m.estimated?.level === 'percentiles'
      ? 'Connect doesn’t time a fan-out broker as a whole, so the mean through one adds up its writes’ means, and the percentiles (≈) are estimated from theirs, taken as independent, replica by replica.'
      : ESTIMATE_NOTES[cause]
  );
}

// What the selected step's numbers cover, where that is not obvious.
function detailNotes(m: StepMetrics, model: StepMetricsModel, settings: StepMetricsSettings, state: StepMetricsState) {
  const notes: [boolean, string][] = [
    [
      m.source === 'shared',
      `The ${m.binding.label} resource runs in ${m.binding.sharedBy} places; these numbers cover all of them.`,
    ],
    [m.source === 'members', membersNote(m)],
    [m.source === 'chain' && !m.estimated, 'Its latency is its one step’s.'],
    ...estimateNotes(m).map((note): [boolean, string] => [true, note]),
    [Boolean(intakeNote(m)), intakeNote(m) ?? ''],
    [
      m.container && m.source === 'own',
      `Its latency and share include the ${plural(m.nested, 'step')} it holds, so it is never marked the slowest step.`,
    ],
    [
      m.share !== undefined && stepWeight(m, settings.percentile) < 1,
      `It handles ${formatShare(m.reach)} of messages, so it counts for less of the end-to-end ${percentileLabel(settings.percentile)}.`,
    ],
    ...shareOverlapNotes(m, model).map((note): [boolean, string] => [true, note]),
    [
      (model.replicas ?? 1) > 1 && settings.percentile !== 'mean',
      `Percentiles combine all ${model.replicas} replicas by the batches each handled; rates add them up.`,
    ],
    [state.window.clamped, `Covers the ${formatWindow(state.window.seconds)} since the config was last updated.`],
  ];
  return notes.filter(([applies]) => applies).map(([, note]) => note);
}

function DetailHeader({ seconds, link }: { seconds: number; link?: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
        Metrics · last {formatWindow(seconds)}
      </h3>
      {link ? <CopyButton aria-label="Copy link to this step" content={link} size="icon-xs" variant="ghost" /> : null}
    </div>
  );
}

// The step's metric path and label: what tells it apart from another step of the same type.
const StepPath = ({ binding }: { binding: StepBinding }) => (
  <div className="flex min-w-0 items-center gap-1.5">
    <code
      className="min-w-0 flex-1 truncate rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-2xs"
      data-testid="step-metrics-path"
    >
      {binding.path}
      {binding.label ? ` · label ${binding.label}` : ''}
    </code>
    <CopyButton aria-label="Copy metric path" content={binding.path} size="icon-xs" variant="ghost" />
  </div>
);

// Where the step sits, the rest of its numbers, and what they cover; closed until asked for.
function MetricsDetails({
  m,
  cells,
  notes,
  percentile,
}: {
  m: StepMetrics;
  cells: StatCell[];
  notes: string[];
  percentile: StepPercentile;
}) {
  const open = useCanvasViewPrefs((s) => s.metricsDetailsOpen);
  const setOpen = useCanvasViewPrefs((s) => s.setMetricsDetailsOpen);
  const panelId = useId();
  return (
    <div className="flex flex-col gap-3">
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className="flex w-full items-center gap-1 rounded text-body-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={() => setOpen(!open)}
        type="button"
      >
        <span className={cn('flex transition-transform', open && 'rotate-90')}>
          <ChevronRight className="size-3.5" />
        </span>
        Details
        {notes.length > 0 ? <span className="text-muted-foreground/70">· {plural(notes.length, 'note')}</span> : null}
      </button>
      {open ? (
        <div className="flex flex-col gap-3" data-testid="step-metrics-details" id={panelId}>
          <StepPath binding={m.binding} />
          {cells.length > 0 ? <StatGrid cells={cells} /> : null}
          <HiddenSteps m={m} percentile={percentile} />
          {notes.map((note) => (
            <p className="text-2xs text-muted-foreground" key={note}>
              {note}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The selected step's numbers: its rates, errors and latency, its share and trend, then the detail. */
function routeShare({ share }: SwitchRoute): string | undefined {
  if (share === undefined) {
    return;
  }
  return share === 0 ? '0%' : percentText(share);
}

// Conditions read as code; failed checks turn red once any message hits one.
function routeTone(route: SwitchRoute): string | undefined {
  if (route.kind === 'case') {
    return 'font-mono';
  }
  return route.kind === 'skipped' && route.rate ? 'text-destructive' : 'text-muted-foreground';
}

const RouteLabel = ({ route }: { route: SwitchRoute }) => (
  <span className={cn('min-w-0 wrap-break-word', routeTone(route))}>{route.label}</span>
);

// A switch's ways out, so messages that ran no case are accounted for.
function SwitchRoutes({ routes }: { routes: SwitchRoute[] }) {
  return (
    <div className="flex flex-col gap-1.5" data-testid="step-metrics-routes">
      <span className="text-body-sm text-muted-foreground">Where messages went</span>
      <ul className="flex flex-col gap-1">
        {routes.map((route) => (
          <li className="flex items-baseline justify-between gap-3 text-body-sm" key={route.id}>
            <RouteLabel route={route} />
            <span className="shrink-0 tabular-nums">
              <span className="font-semibold">
                {route.derived ? '≈ ' : ''}
                {formatRate(route.rate)}
              </span>
              {routeShare(route) ? <span className="text-muted-foreground"> · {routeShare(route)}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StepMetricsDetail({
  metrics,
  state,
  settings,
  pipelineId,
  link,
  routes,
}: {
  metrics?: StepMetrics;
  state: StepMetricsState;
  settings: StepMetricsSettings;
  pipelineId: string;
  link?: string;
  routes?: SwitchRoute[];
}) {
  const { model } = state;
  const cells =
    metrics && model
      ? splitCells(statCells(metrics, model.replicas), settings.percentile, metrics.binding.role)
      : undefined;
  return (
    <section
      aria-label="Step metrics"
      className="flex shrink-0 flex-col gap-3 border-b border-border px-4 py-3"
      data-testid="step-metrics-detail"
    >
      <DetailHeader link={link} seconds={state.window.seconds} />
      {metrics && model && cells ? (
        <>
          <StatGrid cells={cells.headline} columns={Math.max(3, cells.headline.length)} />
          <ShareBar m={metrics} model={model} percentile={settings.percentile} />
          {routes ? <SwitchRoutes routes={routes} /> : null}
          <StepTrend key={metrics.nodeId} m={metrics} pipelineId={pipelineId} settings={settings} state={state} />
          <MetricsDetails
            cells={cells.detail}
            m={metrics}
            notes={detailNotes(metrics, model, settings, state)}
            percentile={settings.percentile}
          />
        </>
      ) : (
        <p className="text-body-sm text-muted-foreground">
          {statusText(state, undefined) || 'No metrics for this step.'}
        </p>
      )}
    </section>
  );
}

// ── Panel glue ───────────────────────────────────────────────────────────

/** A deployed pipeline whose Visual tab shows per-step metrics. */
export type StepMetricsSource = {
  pipeline: Pick<Pipeline, 'id' | 'updateTime'>;
  /** The step a shared link points at, selected once its node is known. */
  initialStep?: { path: string; label?: string };
};

const NO_PIPELINE: StepMetricsSource['pipeline'] = { id: '' };

/** URL search params that open the Visual tab on a step. */
export const STEP_LINK_PARAMS = { view: 'view', step: 'step', label: 'stepLabel' } as const;

/** A link to this page that opens the Visual tab with `binding`'s step selected. */
export function stepLink(binding: StepBinding, href: string): string {
  const url = new URL(href);
  url.searchParams.set(STEP_LINK_PARAMS.view, 'visual');
  url.searchParams.set(STEP_LINK_PARAMS.step, binding.path);
  if (binding.label) {
    url.searchParams.set(STEP_LINK_PARAMS.label, binding.label);
  } else {
    url.searchParams.delete(STEP_LINK_PARAMS.label);
  }
  return url.toString();
}

// Select each linked step once: a resource's own card wins over the components that reference it.
function useLinkedStep(
  initial: StepMetricsSource['initialStep'],
  bindings: Map<string, StepBinding>,
  onSelect: (nodeId: string) => void
) {
  const applied = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = initial && `${initial.path}\u0000${initial.label ?? ''}`;
    if (!initial || applied.current === key || bindings.size === 0) {
      return;
    }
    applied.current = key;
    const matches = [...bindings.values()].filter(
      (b) => b.path === initial.path && (b.label ?? '') === (initial.label ?? '')
    );
    const match = matches.find((b) => !b.resourceNodeId) ?? matches[0];
    if (match) {
      onSelect(match.nodeId);
    }
  }, [initial, bindings, onSelect]);
}

/** The Visual tab's metrics view: settings, data, and what the canvas draws from it. */
export function useStepMetricsView({
  source,
  enabled,
  yaml,
  nodes,
  onSelectNode,
}: {
  source?: StepMetricsSource;
  enabled: boolean;
  yaml: string;
  nodes: PipelineFlowNode[];
  onSelectNode: (nodeId: string) => void;
}) {
  const active = enabled && source !== undefined;
  const [settings, setSettings] = useState(DEFAULT_STEP_METRICS_SETTINGS);
  const state = useStepMetrics({ pipeline: source?.pipeline ?? NO_PIPELINE, yaml, nodes, settings, enabled: active });
  const canvas = useCanvasStepMetrics(state, settings);
  useLinkedStep(active ? source?.initialStep : undefined, state.bindings, onSelectNode);
  const shown = active && state.available === true;
  const errors = useStepErrors({ pipelineId: source?.pipeline.id ?? '', bindings: state.bindings, nodes, enabled: shown });
  const withLogs = useMemo(() => (canvas ? { ...canvas, logs: errors.byNode } : undefined), [canvas, errors.byNode]);
  return {
    /** Shown: the catalog serves the queries for a deployed pipeline in view mode. */
    shown,
    pipelineId: source?.pipeline.id ?? '',
    settings,
    setSettings,
    state,
    nodes,
    errors,
    canvas: active ? withLogs : undefined,
  };
}

export type StepMetricsView = ReturnType<typeof useStepMetricsView>;

/** The inspector section for the selected node, when it has metrics. */
export function StepMetricsInspectorSection({ view, nodeId }: { view: StepMetricsView; nodeId: string }) {
  const binding = view.state.bindings.get(nodeId);
  if (!(view.shown && binding)) {
    return null;
  }
  const { model } = view.state;
  const logged = view.errors.byNode.get(nodeId);
  return (
    <>
      {logged ? <StepLogsSection group={logged} /> : null}
      <StepMetricsDetail
        link={stepLink(binding, window.location.href)}
        metrics={model?.byNode.get(nodeId)}
        pipelineId={view.pipelineId}
        routes={model ? switchRoutes(nodeId, view.nodes, model) : undefined}
        settings={view.settings}
        state={view.state}
      />
    </>
  );
}
