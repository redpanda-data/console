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

import { Button } from 'components/redpanda-ui/components/button';
import { type ChartConfig, ChartContainer, ChartTooltip } from 'components/redpanda-ui/components/chart';
import { CopyButton } from 'components/redpanda-ui/components/copy-button';
import { Progress } from 'components/redpanda-ui/components/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'components/redpanda-ui/components/select';
import { ToggleGroup, ToggleGroupItem } from 'components/redpanda-ui/components/toggle-group';
import { cn } from 'components/redpanda-ui/lib/utils';
import { RefreshButton } from 'components/ui/refresh-button';
import { CodeXml, Gauge } from 'lucide-react';
import type { Pipeline } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Area, AreaChart, YAxis } from 'recharts';
import type { TimeRange } from 'utils/time-range';

import type { CanvasStepMetrics } from './pipeline-flow-canvas';
import type { CardStepMetrics } from './step-metrics-card';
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
  STEP_PERCENTILES,
  type StepBinding,
  type StepCardSummary,
  type StepCombine,
  type StepEntry,
  type StepEstimateCause,
  type StepMetrics,
  type StepMetricsMode,
  type StepMetricsModel,
  type StepPercentile,
  type StepSeriesPoint,
  shareOverlapNotes,
  stepCardSummary,
  stepWeight,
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

function replicasText(replicas: number | undefined): string | undefined {
  if (replicas === undefined) {
    return;
  }
  return replicas > 1 ? `All ${replicas} replicas` : '1 replica';
}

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
      return [
        replicasText(state.model?.replicas),
        state.window.clamped ? `since the config update ${formatWindow(state.window.seconds)} ago` : undefined,
        ago ? `updated ${ago}` : undefined,
      ]
        .filter(Boolean)
        .join(' · ');
    }
  }
}

/** Mode, percentile and window controls above the canvas, with what the numbers cover. */
export function StepMetricsToolbar({
  settings,
  onSettingsChange,
  state,
}: {
  settings: StepMetricsSettings;
  onSettingsChange: (next: StepMetricsSettings) => void;
  state: StepMetricsState;
}) {
  const ago = useAgo(state.updatedAt);
  const text = statusText(state, ago);
  return (
    <div
      className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2"
      data-testid="step-metrics-toolbar"
    >
      <span aria-hidden className="flex text-muted-foreground">
        <Gauge className="size-4" />
      </span>
      <ToggleGroup
        aria-label="Metric"
        onValueChange={([mode]) => {
          if (mode) {
            onSettingsChange({ ...settings, mode: mode as StepMetricsMode });
          }
        }}
        size="sm"
        value={[settings.mode]}
        variant="outline"
      >
        {MODES.map((mode) => (
          <ToggleGroupItem key={mode.value} value={mode.value}>
            {mode.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Select
        items={STEP_PERCENTILES}
        onValueChange={(value) => onSettingsChange({ ...settings, percentile: value as StepPercentile })}
        value={settings.percentile}
      >
        <SelectTrigger aria-label="Percentile" className="w-20" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STEP_PERCENTILES.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        items={STEP_TIME_RANGES}
        onValueChange={(value) => onSettingsChange({ ...settings, range: value as TimeRange })}
        value={settings.range}
      >
        <SelectTrigger aria-label="Window" className="w-44" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STEP_TIME_RANGES.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span
        aria-live="polite"
        className={cn(
          'ml-auto min-w-0 truncate text-body-sm text-muted-foreground',
          state.status === 'error' && 'text-destructive'
        )}
        data-testid="step-metrics-status"
      >
        {text}
      </span>
      <RefreshButton loading={state.isFetching} onClick={state.refresh} />
    </div>
  );
}

// ── Legend ───────────────────────────────────────────────────────────────

const Swatch = ({ color, strength }: { color: string; strength: number }) => (
  <span
    className="inline-block h-3 w-5 shrink-0 rounded-sm border border-border"
    style={{ backgroundColor: `color-mix(in srgb, ${color} ${strength}%, var(--color-card))` }}
  />
);

/** The metrics half of the canvas legend. */
export function StepMetricsLegend({ mode }: { mode: StepMetricsMode }) {
  return (
    <>
      <div className="mt-1 text-2xs font-semibold tracking-wide text-muted-foreground/70 uppercase">Metrics</div>
      {mode === 'latency' ? (
        <>
          <div className="flex items-center gap-2">
            <Swatch color="var(--color-warning)" strength={0} />
            Under 5% of the slowest step
          </div>
          <div className="flex items-center gap-2">
            <Swatch color="var(--color-warning)" strength={10} />
            5–40%
          </div>
          <div className="flex items-center gap-2">
            <Swatch color="var(--color-warning)" strength={24} />
            40% and more
          </div>
          <div className="flex items-center gap-2">
            <Swatch color="var(--color-destructive)" strength={16} />
            Slowest step
          </div>
          <div>≈ % = share of end to end; nested and parallel steps overlap</div>
        </>
      ) : null}
      {mode === 'errors' ? (
        <div className="flex items-center gap-2">
          <Swatch color="var(--color-destructive)" strength={10} />
          Errors in the window
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <span className="inline-block h-1.5 w-5 shrink-0 rounded-full bg-primary" />
        Line width = messages per second
      </div>
      <div>Select any node for its detail</div>
    </>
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

const StatGrid = ({ cells }: { cells: StatCell[] }) => (
  <dl className="grid grid-cols-3 gap-x-3 gap-y-2">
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

function Sparkline({
  points,
  format,
  tone,
}: {
  points: StepSeriesPoint[];
  format: (v: number) => string;
  tone?: 'error';
}) {
  const id = useId().replaceAll(':', '');
  const color = tone === 'error' ? 'var(--color-destructive)' : 'var(--color-primary)';
  return (
    <ChartContainer className="aspect-auto h-16 w-full" config={sparkConfig}>
      <AreaChart data={points} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={`spark-${id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.35} />
            <stop offset="95%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <YAxis domain={[0, 'auto']} hide />
        <ChartTooltip
          content={({ active, payload }) => {
            const point = active ? (payload?.[0]?.payload as StepSeriesPoint | undefined) : undefined;
            return point ? (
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
  const kind = kindOf(m.binding);
  return { points: series.pick(kind === 'output' || kind === 'cache' ? 'sent' : 'received'), format: formatRate };
}

function trendTitle(settings: StepMetricsSettings, seconds: number): string {
  const prefix = settings.mode === 'latency' ? `${percentileLabel(settings.percentile)} ` : '';
  return `${prefix}${SERIES_LABEL[settings.mode]}, last ${formatWindow(seconds)}`;
}

function TrendBody({
  series,
  m,
  settings,
}: {
  series: ReturnType<typeof useStepSeries>;
  m: StepMetrics;
  settings: StepMetricsSettings;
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
  if (series.isLoading) {
    return <div className="h-16 animate-pulse rounded bg-surface-subtle" />;
  }
  const { points, format } = trendPoints(series, m, settings);
  if (points.length < 2) {
    return <p className="text-body-sm text-muted-foreground">Not enough data in the window yet.</p>;
  }
  return <Sparkline format={format} points={points} tone={settings.mode === 'errors' ? 'error' : undefined} />;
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
  return (
    <div className="flex flex-col gap-1" data-testid="step-metrics-trend">
      <span className="text-body-sm text-muted-foreground first-letter:uppercase">
        {trendTitle(settings, state.window.seconds)}
      </span>
      <TrendBody m={m} series={series} settings={settings} />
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

function DetailHeader({ seconds, onShowInYaml, link }: { seconds: number; onShowInYaml?: () => void; link?: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
        Metrics · last {formatWindow(seconds)}
      </h3>
      <div className="flex items-center gap-1">
        {onShowInYaml ? (
          <Button onClick={onShowInYaml} size="sm" variant="ghost">
            <CodeXml />
            Show in YAML
          </Button>
        ) : null}
        {link ? (
          <CopyButton content={link} size="sm" variant="ghost">
            Copy link
          </CopyButton>
        ) : null}
      </div>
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

/** The selected step's numbers: where it sits, its rates and latencies, its share and its trend. */
export function StepMetricsDetail({
  binding,
  metrics,
  state,
  settings,
  pipelineId,
  onShowInYaml,
  link,
}: {
  binding: StepBinding;
  metrics?: StepMetrics;
  state: StepMetricsState;
  settings: StepMetricsSettings;
  pipelineId: string;
  onShowInYaml?: () => void;
  link?: string;
}) {
  const { model } = state;
  return (
    <section
      aria-label="Step metrics"
      className="flex max-h-[60%] shrink-0 flex-col gap-3 overflow-y-auto border-b border-border px-4 py-3"
      data-testid="step-metrics-detail"
    >
      <DetailHeader link={link} onShowInYaml={onShowInYaml} seconds={state.window.seconds} />
      <StepPath binding={binding} />
      {metrics && model ? (
        <>
          <StatGrid cells={statCells(metrics, model.replicas)} />
          <ShareBar m={metrics} model={model} percentile={settings.percentile} />
          <StepTrend
            key={`${metrics.nodeId}:${state.window.seconds}`}
            m={metrics}
            pipelineId={pipelineId}
            settings={settings}
            state={state}
          />
          <HiddenSteps m={metrics} percentile={settings.percentile} />
          {detailNotes(metrics, model, settings, state).map((note) => (
            <p className="text-2xs text-muted-foreground" key={note}>
              {note}
            </p>
          ))}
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

// Select the linked step once: a resource's own card wins over the components that reference it.
function useLinkedStep(
  initial: StepMetricsSource['initialStep'],
  bindings: Map<string, StepBinding>,
  onSelect: (nodeId: string) => void
) {
  const done = useRef<boolean>(false);
  useEffect(() => {
    if (done.current || !initial || bindings.size === 0) {
      return;
    }
    done.current = true;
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
  return {
    /** Shown: the catalog serves the queries for a deployed pipeline in view mode. */
    shown: active && state.available === true,
    pipelineId: source?.pipeline.id ?? '',
    settings,
    setSettings,
    state,
    canvas: active ? canvas : undefined,
  };
}

export type StepMetricsView = ReturnType<typeof useStepMetricsView>;

/** The inspector section for the selected node, when it has metrics. */
export function StepMetricsInspectorSection({
  view,
  nodeId,
  onShowInYaml,
}: {
  view: StepMetricsView;
  nodeId: string;
  onShowInYaml?: () => void;
}) {
  const binding = view.state.bindings.get(nodeId);
  if (!(view.shown && binding)) {
    return null;
  }
  return (
    <StepMetricsDetail
      binding={binding}
      link={stepLink(binding, window.location.href)}
      metrics={view.state.model?.byNode.get(nodeId)}
      onShowInYaml={onShowInYaml}
      pipelineId={view.pipelineId}
      settings={view.settings}
      state={view.state}
    />
  );
}
