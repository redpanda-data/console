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

import { type Document, isMap, isScalar, isSeq, parseDocument } from 'yaml';

import { buildResourceRefResolver, type PipelineFlowNode } from './pipeline-flow-parser';
import { joinedMean, joinQuantiles, mixQuantiles, type QuantileSource, type Quantiles } from './step-quantiles';
import { targetComponentPath } from './yaml';

// ============================================================================
// Per-step metrics: Connect series → canvas nodes
// ----------------------------------------------------------------------------
// Connect labels every component metric with `path` (its YAML location, `root.`-prefixed) and
// `label`. Resources share `root.<kind>_resources` and are told apart by label alone.
// ============================================================================

/** Predefined ObservabilityService queries (tag `category: pipeline-steps`). */
export const STEP_QUERY = {
  rates: 'connect_step_rates',
  latency: 'connect_step_latency',
  series: 'connect_step_series',
} as const;

export type StepPercentile = 'p50' | 'p90' | 'p99' | 'mean';
export type StepMetricsMode = 'latency' | 'throughput' | 'errors';

export const STEP_PERCENTILES: { value: StepPercentile; label: string }[] = [
  { value: 'p50', label: 'p50' },
  { value: 'p90', label: 'p90' },
  { value: 'p99', label: 'p99' },
  { value: 'mean', label: 'Mean' },
];

const QUANTILE_PERCENTILE: Partial<Record<string, Exclude<StepPercentile, 'mean'>>> = {
  '0.5': 'p50',
  '0.9': 'p90',
  '0.99': 'p99',
};

// ── Metric paths ─────────────────────────────────────────────────────────

// Connect escapes `~` and `.` inside a path segment (JSON-pointer style).
const escapeSegment = (segment: string | number): string => String(segment).replaceAll('~', '~0').replaceAll('.', '~1');
const unescapeSegment = (segment: string): string => segment.replaceAll('~1', '.').replaceAll('~0', '~');
const NUMERIC_SEGMENT = /^\d+$/;

/** The `path` label Connect gives the component at `yamlPath`. */
export function metricPathOf(yamlPath: readonly (string | number)[]): string {
  return ['root', ...yamlPath.map(escapeSegment)].join('.');
}

/** The YAML path a metric `path` label names. */
export function yamlPathOfMetric(path: string): (string | number)[] {
  return path
    .split('.')
    .slice(1)
    .map((segment) => (NUMERIC_SEGMENT.test(segment) ? Number(segment) : unescapeSegment(segment)));
}

const RESOURCE_PATH = /^root\.[a-z_]+_resources$/;
const isResourcePath = (path: string): boolean => RESOURCE_PATH.test(path);

/** Lookup key of a series: its path, plus the label for resources (which share one path). */
export function seriesKey(path: string, label = ''): string {
  return isResourcePath(path) ? `${path}\u0000${label}` : path;
}

// A workflow branch reports zeros at its own path; only its processors count.
const WORKFLOW_BRANCH_PATH = /\.workflow\.branches\.[^.]+$/;
// Under an input or output, these segments hold processors, not more inputs or outputs.
const SLOT_PROCESSOR_SEGMENTS: ReadonlySet<string> = new Set(['processors', 'batching']);

// ── Node bindings ────────────────────────────────────────────────────────

export type StepRole = 'input' | 'processor' | 'output' | 'resource';

/** How a canvas node finds its metrics. */
export type StepBinding = {
  nodeId: string;
  /** The Connect `path` label. */
  path: string;
  /** The component's `label`: it names a step on the canvas, and tells resources apart. */
  label?: string;
  role: StepRole;
  /** The `*_resources` key of a resource, or of the resource a `resource:` reference runs. */
  resourceKey?: string;
  /** For a `resource:` reference: the resource node, and how many components share it. */
  resourceNodeId?: string;
  sharedBy?: number;
  /** Drawn as a container (try, branch, broker, …). */
  group: boolean;
  /** The pipeline's top-level input, whose latency runs from read to ack. */
  topLevelInput: boolean;
  /** An output broker that writes every message to each of its outputs. */
  fanOut?: StepFanOut;
  /** A switch output with `continue` cases, which can write one message to several outputs. */
  overlaps?: boolean;
  /** A fallback output, which moves a batch that fails on one output on to the next. */
  fallback?: boolean;
  /** The component type, as the canvas draws it. */
  component?: string;
  /** Where a `resource:` reference sits in the config; its `path` is the resource's. */
  place?: string;
  /** Sibling steps that can run at the same time as this one, so their shares overlap. */
  alongside?: StepAlongside;
};

/** A fan-out broker's writers (outputs × copies), written to at once or in turn. */
export type StepFanOut = { writers: number; copies: number; sequential: boolean };

/**
 * Steps that run at the same time as a step. `always`: one workflow `order` tier, or a fan-out's writes.
 * `unlessDependent`: workflow branches Connect orders by their mappings. `whenMatched`: switch output
 * cases one message can match together, through `continue`. `self` names the step the same way.
 */
export type StepAlongside = { self: string; names: string[]; when: 'always' | 'unlessDependent' | 'whenMatched' };

type ResourceResolver = ReturnType<typeof buildResourceRefResolver>;

type BindingBase = Pick<StepBinding, 'nodeId' | 'group' | 'topLevelInput'>;

const isComponentSection = (section: PipelineFlowNode['section']): section is 'input' | 'processor' | 'output' =>
  section === 'input' || section === 'processor' || section === 'output';

function bindResource(node: PipelineFlowNode, base: BindingBase): StepBinding | undefined {
  return node.resourceKey && node.labelText
    ? {
        ...base,
        path: `root.${node.resourceKey}`,
        label: node.labelText,
        role: 'resource',
        resourceKey: node.resourceKey,
      }
    : undefined;
}

// A `resource: x` component runs the resource; it reports under the resource's label, not its own path.
function bindResourceRef(own: StepBinding, node: PipelineFlowNode, resolve: ResourceResolver): StepBinding {
  const resource = node.label === 'resource' && node.resourceRef ? resolve(node, node.resourceRef) : undefined;
  if (!(resource?.resourceKey && node.resourceRef)) {
    return own;
  }
  return {
    ...own,
    place: own.path,
    path: `root.${resource.resourceKey}`,
    label: node.resourceRef,
    resourceKey: resource.resourceKey,
    resourceNodeId: resource.id,
    sharedBy: resource.usedByCount ?? 1,
  };
}

function bindNode(node: PipelineFlowNode, doc: Document, resolve: ResourceResolver): StepBinding | undefined {
  if (!hasStepMetrics(node)) {
    return;
  }
  const base: BindingBase = {
    nodeId: node.id,
    group: node.kind === 'group',
    topLevelInput: node.section === 'input' && node.parentId === 'section-input',
  };
  if (node.section === 'resource') {
    return bindResource(node, base);
  }
  const yamlPath = node.editTarget ? targetComponentPath(doc, node.editTarget) : node.structuralPath;
  if (!(yamlPath && isComponentSection(node.section))) {
    return;
  }
  const own: StepBinding = {
    ...base,
    role: node.section,
    path: metricPathOf(yamlPath),
    component: node.label,
    ...yamlLabel(doc, yamlPath),
    ...(node.section === 'output' ? outputShapeOf(doc, yamlPath) : {}),
    ...alongsideOf(doc, yamlPath),
  };
  return bindResourceRef(own, node, resolve);
}

// Whether each fan-out pattern writes to its outputs in turn.
const FAN_OUT_SEQUENTIAL: Partial<Record<string, boolean>> = {
  fan_out: false,
  fan_out_fail_fast: false,
  fan_out_sequential: true,
  fan_out_sequential_fail_fast: true,
};

// An output broker's pattern defaults to `fan_out`; `copies` repeats its whole list of outputs.
function fanOutOf(doc: Document, yamlPath: (string | number)[]): { fanOut?: StepFanOut } {
  const outputs = doc.getIn([...yamlPath, 'broker', 'outputs']);
  const pattern = doc.getIn([...yamlPath, 'broker', 'pattern']) ?? 'fan_out';
  const copiesValue = doc.getIn([...yamlPath, 'broker', 'copies']);
  const copies = typeof copiesValue === 'number' && copiesValue >= 1 ? Math.floor(copiesValue) : 1;
  const writers = (isSeq(outputs) ? outputs.items.length : 0) * copies;
  const sequential = typeof pattern === 'string' ? FAN_OUT_SEQUENTIAL[pattern] : undefined;
  return sequential !== undefined && writers > 1 ? { fanOut: { writers, copies, sequential } } : {};
}

// A switch output case with `continue: true` passes the messages it matches on to the next cases.
function overlapsOf(doc: Document, yamlPath: (string | number)[]): { overlaps?: true } {
  const cases = doc.getIn([...yamlPath, 'switch', 'cases']);
  const overlaps = isSeq(cases) && cases.items.some((item) => isMap(item) && item.get('continue') === true);
  return overlaps ? { overlaps } : {};
}

function outputShapeOf(doc: Document, yamlPath: (string | number)[]): Partial<StepBinding> {
  const fallback = isSeq(doc.getIn([...yamlPath, 'fallback']));
  return { ...fanOutOf(doc, yamlPath), ...overlapsOf(doc, yamlPath), ...(fallback ? { fallback } : {}) };
}

// ── Steps that run at once (PRD Q2) ──────────────────────────────────────

type YamlPath = (string | number)[];

const NON_TYPE_KEYS: ReadonlySet<string> = new Set(['label', 'processors']);

// A component's name for prose: its label, else its type.
function componentNameAt(doc: Document, yamlPath: YamlPath): string {
  const node = doc.getIn(yamlPath, true);
  if (!isMap(node)) {
    return 'output';
  }
  const label = node.get('label');
  const keys = node.items.map((pair) => (isScalar(pair.key) ? pair.key.value : pair.key));
  const type = keys.find((key): key is string => typeof key === 'string' && !NON_TYPE_KEYS.has(key));
  return typeof label === 'string' && label ? label : (type ?? 'output');
}

// The names of a list's components, numbered where two share one.
function memberNames(doc: Document, listPath: YamlPath, count: number, suffix: YamlPath = []): string[] {
  const names = Array.from({ length: count }, (_, i) => componentNameAt(doc, [...listPath, i, ...suffix]));
  return names.map((name, i) => (names.filter((n) => n === name).length > 1 ? `${name} #${i + 1}` : name));
}

const stringsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

// The others among `names` that run with `self`, if any.
function alongsideFrom(
  self: string,
  names: string[],
  when: StepAlongside['when'],
  keep: (i: number) => boolean = () => true
): StepAlongside | undefined {
  const others = names.filter((name, i) => name !== self && keep(i));
  return others.length > 0 ? { self, names: others, when } : undefined;
}

// Every branch of a workflow: its own, then the branch resources it pulls in.
function workflowBranchNames(doc: Document, workflowPath: YamlPath): string[] {
  const branches = doc.getIn([...workflowPath, 'branches']);
  const resources = doc.getIn([...workflowPath, 'branch_resources']);
  return [
    ...(isMap(branches) ? Object.keys(branches.toJSON()) : []),
    ...(isSeq(resources) ? stringsOf(resources.toJSON()) : []),
  ];
}

// Connect runs a workflow's branches tier by tier: from `order`, else from their mappings' dependencies.
function workflowAlongside(doc: Document, yamlPath: YamlPath): StepAlongside | undefined {
  const name = yamlPath.at(-1);
  if (yamlPath.at(-3) !== 'workflow' || yamlPath.at(-2) !== 'branches' || typeof name !== 'string') {
    return;
  }
  const workflowPath = yamlPath.slice(0, -2);
  const order = doc.getIn([...workflowPath, 'order']);
  const tiers: unknown[] = isSeq(order) ? order.toJSON() : [];
  if (tiers.length > 0) {
    const tier = tiers.map(stringsOf).find((names) => names.includes(name));
    return alongsideFrom(name, tier ?? [], 'always');
  }
  return alongsideFrom(name, workflowBranchNames(doc, workflowPath), 'unlessDependent');
}

const AT_ONCE_PATTERNS: ReadonlySet<unknown> = new Set(['fan_out', 'fan_out_fail_fast']);

// A fan-out output broker writes each batch to all its outputs at once.
function brokerAlongside(doc: Document, yamlPath: YamlPath): StepAlongside | undefined {
  const index = yamlPath.at(-1);
  if (yamlPath.at(-3) !== 'broker' || yamlPath.at(-2) !== 'outputs' || typeof index !== 'number') {
    return;
  }
  const listPath = yamlPath.slice(0, -1);
  const outputs = doc.getIn(listPath);
  if (!(isSeq(outputs) && AT_ONCE_PATTERNS.has(doc.getIn([...yamlPath.slice(0, -2), 'pattern']) ?? 'fan_out'))) {
    return;
  }
  const names = memberNames(doc, listPath, outputs.items.length);
  return alongsideFrom(names[index] ?? 'output', names, 'always');
}

// A switch output case with `continue` hands what it matches on: later cases can write it at the same time.
function switchAlongside(doc: Document, yamlPath: YamlPath): StepAlongside | undefined {
  const index = yamlPath.at(-2);
  if (yamlPath.at(-1) !== 'output' || yamlPath.at(-3) !== 'cases' || typeof index !== 'number') {
    return;
  }
  const listPath = yamlPath.slice(0, -2);
  const cases = doc.getIn(listPath);
  if (!(yamlPath.at(-4) === 'switch' && isSeq(cases))) {
    return;
  }
  const continues = cases.items.map((item) => isMap(item) && item.get('continue') === true);
  const names = memberNames(doc, listPath, cases.items.length, ['output']);
  return alongsideFrom(names[index] ?? 'output', names, 'whenMatched', (i) =>
    Boolean((i < index && continues[i]) || (i > index && continues[index]))
  );
}

function alongsideOf(doc: Document, yamlPath: YamlPath): { alongside?: StepAlongside } {
  const alongside =
    workflowAlongside(doc, yamlPath) ?? brokerAlongside(doc, yamlPath) ?? switchAlongside(doc, yamlPath);
  return alongside ? { alongside } : {};
}

// The component's own `label:`, which Connect puts on its series.
function yamlLabel(doc: Document, yamlPath: (string | number)[]): { label?: string } {
  const label = doc.getIn([...yamlPath, 'label']);
  return typeof label === 'string' && label ? { label } : {};
}

function parseConfig(yaml: string): Document | undefined {
  let doc: Document | undefined;
  try {
    doc = parseDocument(yaml, { merge: true });
  } catch {
    // Unparseable YAML: no node binds.
  }
  return doc;
}

/** Each metrics-bearing node's binding, keyed by node id. */
export function bindStepMetrics(yaml: string, nodes: PipelineFlowNode[]): Map<string, StepBinding> {
  const bindings = new Map<string, StepBinding>();
  const doc = parseConfig(yaml);
  if (!doc) {
    return bindings;
  }
  const resolve = buildResourceRefResolver(nodes.filter((n) => n.section === 'resource'));
  for (const node of nodes) {
    const binding = bindNode(node, doc, resolve);
    if (binding) {
      bindings.set(node.id, binding);
    }
  }
  return bindings;
}

/** Whether a node carries metrics (its card gets a metrics footer). */
export function hasStepMetrics(node: PipelineFlowNode): boolean {
  if (node.kind === 'section' || node.label === 'none' || node.isCase) {
    return false;
  }
  if (node.section === 'resource') {
    return Boolean(node.resourceKey && node.labelText);
  }
  const target = node.editTarget;
  return target ? target.kind !== 'switchCase' : node.structuralPath !== undefined;
}

// ── Snapshot ─────────────────────────────────────────────────────────────

/** Per-second rates and latencies (ns) of one series over the window. */
export type StepSeriesStats = {
  received?: number;
  sent?: number;
  errors?: number;
  batches?: number;
  connectionFailed?: number;
  connectionLost?: number;
  cacheSuccess?: number;
  cacheNotFound?: number;
  rateLimited?: number;
  latencySum?: number;
  latencyCount?: number;
  /** Mean latency combined from parts, in place of `latencySum / latencyCount`. */
  mean?: number;
  p50?: number;
  p90?: number;
  p99?: number;
};

type RateField = Exclude<keyof StepSeriesStats, 'p50' | 'p90' | 'p99' | 'mean'>;

const RATE_FIELDS: Partial<Record<string, RateField>> = {
  received: 'received',
  sent: 'sent',
  errors: 'errors',
  batches: 'batches',
  connection_failed: 'connectionFailed',
  connection_lost: 'connectionLost',
  cache_success: 'cacheSuccess',
  cache_not_found: 'cacheNotFound',
  rate_limited: 'rateLimited',
  latency_sum: 'latencySum',
  latency_count: 'latencyCount',
};
const RATE_KEYS = Object.values(RATE_FIELDS) as RateField[];
const QUANTILE_KEYS = ['p50', 'p90', 'p99'] as const;

export type StepEntry = {
  path: string;
  label: string;
  stats: StepSeriesStats;
  /** Latency percentiles per replica, with the batches each handled. */
  pods?: Map<string, QuantileSource>;
};
export type StepSnapshot = { entries: Map<string, StepEntry>; replicas?: number };

/** An instant-query result, as the ObservabilityService returns it (NaN arrives as no value). */
export type StepSample = { labels: Record<string, string>; value?: { value?: number } };

const sampleValue = (sample: StepSample): number | undefined => {
  const value = sample.value?.value;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

function entryFor(entries: Map<string, StepEntry>, labels: Record<string, string>): StepEntry | undefined {
  const { path, label = '' } = labels;
  if (!path) {
    return;
  }
  const key = seriesKey(path, label);
  let entry = entries.get(key);
  if (!entry) {
    entry = { path, label, stats: {} };
    entries.set(key, entry);
  }
  return entry;
}

function addRate(entries: Map<string, StepEntry>, sample: StepSample) {
  const field = RATE_FIELDS[sample.labels.metric];
  const value = sampleValue(sample);
  const entry = field && value !== undefined ? entryFor(entries, sample.labels) : undefined;
  if (entry && field && value !== undefined) {
    entry.stats[field] = (entry.stats[field] ?? 0) + value;
  }
}

function getOrSet<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const value = create();
  map.set(key, value);
  return value;
}

// Each cache operation has its own latency summary and counter on the same pod.
const latencySourceKey = ({ pod = '', operation }: Partial<Record<string, string>>): string =>
  operation ? `${pod}\u0000${operation}` : pod;

// A series' latency per replica and operation, with the batches each handled.
type LatencySources = Map<string, { labels: Record<string, string>; parts: Map<string, QuantileSource> }>;

function recordLatency(source: QuantileSource, labels: Partial<Record<string, string>>, value: number) {
  const percentile = QUANTILE_PERCENTILE[labels.quantile ?? ''];
  if (labels.metric === 'latency_count') {
    source.weight = (source.weight ?? 0) + value;
  } else if (percentile) {
    source.quantiles[percentile] = Math.max(source.quantiles[percentile] ?? 0, value);
  }
}

function addLatency(sources: LatencySources, sample: StepSample) {
  const { path, label = '' } = sample.labels;
  const value = sampleValue(sample);
  if (!path || value === undefined) {
    return;
  }
  const series = getOrSet(sources, seriesKey(path, label), () => ({ labels: sample.labels, parts: new Map() }));
  recordLatency(
    getOrSet(series.parts, latencySourceKey(sample.labels), () => ({ quantiles: {} })),
    sample.labels,
    value
  );
}

// Each series' percentiles mix those of the replicas that report it, weighted by the batches each handled.
function addLatencies(entries: Map<string, StepEntry>, latency: readonly StepSample[]) {
  const sources: LatencySources = new Map();
  for (const sample of latency) {
    addLatency(sources, sample);
  }
  for (const { labels, parts } of sources.values()) {
    const entry = entryFor(entries, labels);
    if (entry) {
      Object.assign(entry.stats, mixQuantiles([...parts.values()]));
      entry.pods = parts;
    }
  }
}

/** Index the `connect_step_rates` and `connect_step_latency` results by series. */
export function parseStepSnapshot(rates: readonly StepSample[], latency: readonly StepSample[]): StepSnapshot {
  const entries = new Map<string, StepEntry>();
  const replicasSample = rates.find((sample) => sample.labels.metric === 'replicas');
  for (const sample of rates) {
    addRate(entries, sample);
  }
  addLatencies(entries, latency);
  return { entries, replicas: replicasSample ? sampleValue(replicasSample) : undefined };
}

// ── One step over time ───────────────────────────────────────────────────

export type StepSeriesPoint = { t: number; value: number };

/** One `connect_step_series` result: its labels and points. */
export type StepSeriesResult = { labels: Partial<Record<string, string>>; name?: string; points: StepSeriesPoint[] };

// Per replica, per point in time: its percentiles and the batches it handled.
type PodPoints = Map<string, Map<number, QuantileSource>>;

function addPodPoints(pods: PodPoints, result: StepSeriesResult) {
  const byTime = getOrSet(pods, latencySourceKey(result.labels), () => new Map<number, QuantileSource>());
  for (const { t, value } of result.points) {
    recordLatency(
      getOrSet(byTime, t, () => ({ quantiles: {} })),
      result.labels,
      value
    );
  }
}

// Each percentile's points, mixed across replicas at every point in time.
function mixPodPoints(pods: PodPoints): Map<string, StepSeriesPoint[]> {
  const times = [...new Set([...pods.values()].flatMap((byTime) => [...byTime.keys()]))].sort((a, b) => a - b);
  const mixed = new Map<string, StepSeriesPoint[]>();
  for (const t of times) {
    const sources = [...pods.values()].flatMap((byTime) => byTime.get(t) ?? []);
    for (const [key, value] of Object.entries(mixQuantiles(sources))) {
      getOrSet(mixed, `latency:${key}`, () => []).push({ t, value });
    }
  }
  return mixed;
}

/**
 * The step's series by key: `received`, `sent`, `errors`, `latency_mean` and `latency:p50|p90|p99`.
 * Each percentile mixes every replica's at that time, weighted by the batches each handled.
 */
export function parseStepSeries(results: readonly StepSeriesResult[]): Map<string, StepSeriesPoint[]> {
  const byKey = new Map<string, StepSeriesPoint[]>();
  const pods: PodPoints = new Map();
  for (const result of results) {
    const metric = result.labels.metric ?? result.name ?? '';
    if (metric === 'latency' || metric === 'latency_count') {
      addPodPoints(pods, result);
    } else {
      byKey.set(metric, result.points);
    }
  }
  addTrendTotals(byKey, results);
  return new Map([...byKey, ...mixPodPoints(pods)]);
}

function addTrendTotals(series: Map<string, StepSeriesPoint[]>, results: readonly StepSeriesResult[]) {
  // Connect times each cache call once, including duplicate adds. A multi-set increments
  // the success/error counter per item, making it unsuitable for counting calls.
  const counts = results.flatMap((r) => (r.labels.metric === 'latency_count' ? [r.points] : []));
  if (counts.length) {
    series.set('calls', sumSeries(counts));
  }
  if (series.has('connection_failed') || series.has('connection_lost')) {
    series.set(
      'errors',
      sumSeries([series.get('errors'), series.get('connection_failed'), series.get('connection_lost')])
    );
  }
}

/** Series added point by point; a time missing from one counts it as 0 there. */
export function sumSeries(lists: readonly (StepSeriesPoint[] | undefined)[]): StepSeriesPoint[] {
  const byTime = new Map<number, number>();
  for (const point of lists.flatMap((list) => list ?? [])) {
    byTime.set(point.t, (byTime.get(point.t) ?? 0) + point.value);
  }
  return [...byTime].sort(([a], [b]) => a - b).map(([t, value]) => ({ t, value }));
}

/** A charted point; `null` breaks the line. */
export type StepChartPoint = { t: number; value: number | null };

// The query's step: the closest two points sit one step apart.
const stepOf = (points: readonly StepSeriesPoint[]): number =>
  points.reduce((step, point, i) => {
    const gap = i > 0 ? point.t - (points[i - 1]?.t ?? point.t) : 0;
    return gap > 0 ? Math.min(step, gap) : step;
  }, Number.POSITIVE_INFINITY);

/** The points with a break wherever samples stop for more than a step. */
export function withGaps(points: readonly StepSeriesPoint[]): StepChartPoint[] {
  const step = stepOf(points);
  return points.flatMap((point, i): StepChartPoint[] => {
    const previous = points[i - 1];
    return previous && point.t - previous.t > step * 1.5 ? [{ t: previous.t + step, value: null }, point] : [point];
  });
}

// ── Aggregation ──────────────────────────────────────────────────────────

const sumDefined = (...values: (number | undefined)[]): number | undefined => {
  const defined = values.filter((v): v is number => v !== undefined);
  return defined.length > 0 ? defined.reduce((a, b) => a + b, 0) : undefined;
};

// Members' counters add up; their latency is combined apart (see `wrapperLatency`).
const MEMBER_RATE_KEYS = RATE_KEYS.filter((key) => key !== 'latencySum' && key !== 'latencyCount');

function sumRates(list: StepSeriesStats[]): StepSeriesStats {
  const summed: StepSeriesStats = {};
  for (const key of MEMBER_RATE_KEYS) {
    const value = sumDefined(...list.map((s) => s[key]));
    if (value !== undefined) {
      summed[key] = value;
    }
  }
  return summed;
}

const FLOW_KEYS = ['received', 'sent', 'batches'] as const;

// A message a fan-out broker under `wrapper` writes to each of its outputs counts once across them.
function fanOutWeight(wrapper: string, path: string, fanOuts: ReadonlyMap<string, StepFanOut>): number {
  let weight = 1;
  for (const [broker, fanOut] of fanOuts) {
    const within = broker === wrapper || broker.startsWith(`${wrapper}.`);
    if (within && path.startsWith(`${broker}.`)) {
      weight /= fanOut.writers;
    }
  }
  return weight;
}

function weighFlow(stats: StepSeriesStats, weight: number): StepSeriesStats {
  const weighed = { ...stats };
  for (const key of FLOW_KEYS) {
    const value = weighed[key];
    if (value !== undefined) {
      weighed[key] = value * weight;
    }
  }
  return weighed;
}

/** Mean latency per batch (ns): combined from parts, else from the summed rates of `_sum` and `_count`. */
export function meanLatency(stats: StepSeriesStats): number | undefined {
  if (stats.mean !== undefined) {
    return stats.mean;
  }
  return stats.latencyCount && stats.latencyCount > 0 && stats.latencySum !== undefined
    ? stats.latencySum / stats.latencyCount
    : undefined;
}

function quantilesOf(stats: StepSeriesStats): Quantiles {
  const quantiles: Quantiles = {};
  for (const key of QUANTILE_KEYS) {
    if (stats[key] !== undefined) {
      quantiles[key] = stats[key];
    }
  }
  return quantiles;
}

/** How a wrapper's latency follows from its members'. */
export type StepCombine =
  /** Each batch goes to one member (round robin, switch, fallback, an input broker): their mixture. */
  | 'mixture'
  /** A fan-out written at once: the slowest writer. */
  | 'parallel'
  /** A fan-out written in turn: every writer, added up. */
  | 'sequential';

/**
 * Which latencies are estimated, because Connect doesn't time the node as a whole: its percentiles
 * (the mean of steps in sequence still adds up exactly), or every figure.
 */
export type StepEstimate = 'percentiles' | 'all';

/**
 * Why: steps added up (a workflow branch), writes joined (a fan-out), a batch split across cases that
 * continue, or failed writes, which Connect doesn't time (a fallback).
 */
export type StepEstimateCause = 'steps' | 'writes' | 'cases' | 'retries';

export type StepEstimateInfo = { level: StepEstimate; causes: StepEstimateCause[] };

// Latency per replica, the mean (ns), the batches per second it covers, and what is estimated.
type Latency = { pods: Map<string, QuantileSource>; mean?: number; weight?: number; estimated?: StepEstimateInfo };

const SINGLE_POD = '';

// A series' replicas; without per-replica batch counts (an older query), they share its count evenly.
function podsOf({ stats, pods }: StepEntry): Map<string, QuantileSource> {
  const known = pods ?? new Map<string, QuantileSource>([[SINGLE_POD, { quantiles: quantilesOf(stats) }]]);
  const counted = [...known.values()].every((source) => source.weight !== undefined);
  if (counted || stats.latencyCount === undefined) {
    return known;
  }
  const each = stats.latencyCount / known.size;
  return new Map([...known].map(([pod, source]) => [pod, { ...source, weight: source.weight ?? each }]));
}

const latencyPartOf = (entry: StepEntry): Latency => ({
  pods: podsOf(entry),
  mean: meanLatency(entry.stats),
  weight: entry.stats.latencyCount,
});

const overallOf = (latency: Latency): Quantiles => mixQuantiles([...latency.pods.values()]);

// What every replica reports for each part: a batch stays on one replica.
function byPod(parts: Latency[]): Map<string, QuantileSource[]> {
  const pods = new Map<string, QuantileSource[]>();
  for (const part of parts) {
    for (const [pod, source] of part.pods) {
      getOrSet(pods, pod, () => []).push(source);
    }
  }
  return pods;
}

function mixedMean(parts: Latency[]): number | undefined {
  const known = parts.filter((p) => p.mean !== undefined);
  const total = known.reduce((sum, p) => sum + (p.weight ?? 1), 0);
  return total > 0 ? known.reduce((sum, p) => sum + (p.mean ?? 0) * (p.weight ?? 1), 0) / total : undefined;
}

const definedOf = (values: (number | undefined)[]): number[] => values.filter((v): v is number => v !== undefined);

const maxDefined = (values: (number | undefined)[]): number | undefined => {
  const defined = definedOf(values);
  return defined.length > 0 ? Math.max(...defined) : undefined;
};

function mergeEstimates(...estimates: (StepEstimateInfo | undefined)[]): StepEstimateInfo | undefined {
  const known = estimates.filter((e): e is StepEstimateInfo => e !== undefined);
  if (known.length === 0) {
    return;
  }
  return {
    level: known.some((e) => e.level === 'all') ? 'all' : 'percentiles',
    causes: [...new Set(known.flatMap((e) => e.causes))],
  };
}

function mixLatency(parts: Latency[]): Latency {
  const pods = new Map(
    [...byPod(parts)].map(([pod, sources]) => [
      pod,
      { quantiles: mixQuantiles(sources), weight: sumDefined(...sources.map((s) => s.weight)) },
    ])
  );
  return {
    pods,
    mean: mixedMean(parts),
    weight: sumDefined(...parts.map((p) => p.weight)),
    estimated: mergeEstimates(...parts.map((p) => p.estimated)),
  };
}

const repeated = <T>(list: T[], times: number): T[] =>
  list.flatMap((item) => Array.from({ length: times }, () => item));

const perCopy = (weight: number | undefined, copies: number): number | undefined =>
  weight === undefined ? undefined : weight / copies;

// Each batch meets every part, `copies` times over: one after another they add up, at once the
// slowest counts. Percentiles join each replica's, as independent latencies. A part's series counts
// all its copies' writes, so the batches are a part's over `copies`.
function joinLatency(parts: Latency[], sequential: boolean, copies: number, cause: StepEstimateCause): Latency {
  const join = sequential ? 'sum' : 'max';
  const pods = new Map(
    [...byPod(parts)].map(([pod, sources]) => [
      pod,
      {
        quantiles: joinQuantiles(
          repeated(sources, copies).map((s) => s.quantiles),
          join
        ),
        weight: perCopy(maxDefined(sources.map((s) => s.weight)), copies),
      },
    ])
  );
  const overall = parts.map((p) => ({ quantiles: overallOf(p), mean: p.mean }));
  return {
    pods,
    mean: joinedMean(repeated(overall, copies), join),
    weight: perCopy(maxDefined(parts.map((p) => p.weight)), copies),
    estimated: mergeEstimates(
      { level: sequential ? 'percentiles' : 'all', causes: [cause] },
      ...parts.map((p) => p.estimated)
    ),
  };
}

function combineLatency(
  parts: Latency[],
  combine: StepCombine,
  copies = 1,
  cause: StepEstimateCause = 'writes'
): Latency {
  if (parts.length === 1 && copies === 1) {
    return parts[0] as Latency;
  }
  return combine === 'mixture' ? mixLatency(parts) : joinLatency(parts, combine === 'sequential', copies, cause);
}

const combineOf = (fanOut: StepFanOut | undefined): StepCombine => {
  if (!fanOut) {
    return 'mixture';
  }
  return fanOut.sequential ? 'sequential' : 'parallel';
};

type MemberContext = {
  fanOuts: ReadonlyMap<string, StepFanOut>;
  /** Switch outputs whose cases can each write the same message. */
  overlapping: ReadonlySet<string>;
  fallbacks: ReadonlySet<string>;
  /** Paths of every input and output on the canvas, shallowest first. */
  wrappers: readonly string[];
};

// A wrapper's latency over the members under it, combining through any wrapper nested in it.
function wrapperLatency(path: string, members: StepEntry[], ctx: MemberContext): Latency {
  const groups = new Map<string, StepEntry[]>();
  for (const member of members) {
    const via = ctx.wrappers.find((w) => w.startsWith(`${path}.`) && member.path.startsWith(`${w}.`)) ?? member.path;
    groups.set(via, [...(groups.get(via) ?? []), member]);
  }
  const parts = [...groups].map(([via, list]) =>
    list.length === 1 && list[0]?.path === via ? latencyPartOf(list[0]) : wrapperLatency(via, list, ctx)
  );
  const fanOut = ctx.fanOuts.get(path);
  const latency = combineLatency(parts, combineOf(fanOut), fanOut?.copies);
  const cause = unmeasuredWait(path, groups, ctx);
  return cause
    ? { ...latency, estimated: mergeEstimates(latency.estimated, { level: 'all', causes: [cause] }) }
    : latency;
}

// Time no member reports: a batch a switch splits across cases waits for all of them, and a batch a
// fallback moves on spent a failed write first (Connect times only writes that succeed).
function unmeasuredWait(
  path: string,
  groups: Map<string, StepEntry[]>,
  ctx: MemberContext
): StepEstimateCause | undefined {
  if (ctx.overlapping.has(path)) {
    return 'cases';
  }
  const tried = [...groups.values()].slice(0, -1).flat();
  return ctx.fallbacks.has(path) && tried.some((e) => (e.stats.errors ?? 0) > 0) ? 'retries' : undefined;
}

function latencyOf(stats: StepSeriesStats): Partial<Record<StepPercentile, number>> {
  const latency: Partial<Record<StepPercentile, number>> = {};
  for (const key of QUANTILE_KEYS) {
    if (stats[key] !== undefined) {
      latency[key] = stats[key];
    }
  }
  const mean = meanLatency(stats);
  if (mean !== undefined) {
    latency.mean = mean;
  }
  return latency;
}

// Entries strictly under `path`, sorted by path.
function descendantsOf(path: string, entries: StepEntry[]): StepEntry[] {
  const prefix = `${path}.`;
  return entries.filter((e) => e.path.startsWith(prefix));
}

// The inputs or outputs a wrapper (broker, fallback, read_until, …) holds: it reports nothing itself.
function memberEntries(path: string, entries: StepEntry[]): StepEntry[] {
  const prefix = `${path}.`;
  return descendantsOf(path, entries).filter(
    (e) =>
      !e.path
        .slice(prefix.length)
        .split('.')
        .some((segment) => SLOT_PROCESSOR_SEGMENTS.has(segment))
  );
}

// A workflow branch's own processors, in order.
function chainEntries(path: string, entries: StepEntry[]): StepEntry[] {
  const prefix = `${path}.processors.`;
  return entries
    .filter((e) => e.path.startsWith(prefix) && NUMERIC_SEGMENT.test(e.path.slice(prefix.length)))
    .sort((a, b) => Number(a.path.slice(prefix.length)) - Number(b.path.slice(prefix.length)));
}

// ── Per-node metrics ─────────────────────────────────────────────────────

/** Where a node's numbers come from. */
export type StepSource =
  /** Its own series. */
  | 'own'
  /** Summed over the inputs or outputs it wraps. */
  | 'members'
  /** A workflow branch: its processors in sequence. */
  | 'chain'
  /** A resource used by several components; the numbers cover all of them. */
  | 'shared'
  | 'none';

export type StepTier = 'none' | 'low' | 'high' | 'slowest';

export type StepMetrics = {
  nodeId: string;
  binding: StepBinding;
  source: StepSource;
  /** Messages per second into and out of the step. */
  rateIn?: number;
  rateOut?: number;
  /** Errors per second, including those of the steps a container holds. */
  errors?: number;
  /** A processor switch: messages per second whose case check failed, so they ran no case. */
  skipped?: number;
  /** Latency per batch (ns). */
  latency: Partial<Record<StepPercentile, number>>;
  /** Messages per batch. */
  batchSize?: number;
  cacheMisses?: number;
  throttled?: number;
  /** A container: it holds other steps, and its latency includes theirs. */
  container: boolean;
  /** How many steps with metrics a container holds. */
  nested: number;
  /** Can be the slowest step. */
  candidate: boolean;
  /** Approximate share of end-to-end latency, 0–1: the step's own time, never split with steps it overlaps. */
  share?: number;
  /** The innermost container holding this step, whose share includes this one's. */
  within?: string;
  /** The fraction of the input's messages the step handles, 0–1. */
  reach?: number;
  tier: StepTier;
  /** No messages and no errors in the window. */
  idle: boolean;
  /** Members (wrappers) or processors (workflow branches) the numbers cover. */
  parts: StepEntry[];
  /** Members include fan-out outputs, whose messages count once. */
  fanOutCounted?: boolean;
  /** How the latency of several members combines into this wrapper's. */
  combine?: StepCombine;
  /** Latency figures estimated from the steps it holds, which Connect doesn't time as a whole. */
  estimated?: StepEstimateInfo;
  /** Steps under this node that the canvas does not draw. */
  hidden: StepEntry[];
};

type Resolved = {
  source: StepSource;
  stats?: StepSeriesStats;
  parts: StepEntry[];
  claimed: string[];
  fanOutCounted?: boolean;
  combine?: StepCombine;
  estimated?: StepEstimateInfo;
};

function resolveOwn(binding: StepBinding, own: StepEntry | undefined): Resolved | undefined {
  if (binding.resourceNodeId) {
    const shared: StepSource = (binding.sharedBy ?? 1) > 1 ? 'shared' : 'own';
    return {
      source: own ? shared : 'none',
      stats: own?.stats,
      parts: [],
      claimed: [],
    };
  }
  if (own && !WORKFLOW_BRANCH_PATH.test(binding.path)) {
    return { source: 'own', stats: own.stats, parts: [], claimed: [seriesKey(own.path, own.label)] };
  }
}

function resolveChain(binding: StepBinding, entries: StepEntry[], own?: StepEntry): Resolved | undefined {
  if (!WORKFLOW_BRANCH_PATH.test(binding.path)) {
    return;
  }
  const parts = chainEntries(binding.path, entries);
  if (parts.length === 0) {
    return;
  }
  const latency = combineLatency(parts.map(latencyPartOf), 'sequential', 1, 'steps');
  return {
    source: 'chain',
    stats: {
      received: parts[0]?.stats.received,
      sent: parts.at(-1)?.stats.sent,
      errors: sumDefined(...descendantsOf(binding.path, entries).map((e) => e.stats.errors)),
      ...overallOf(latency),
      mean: latency.mean,
    },
    parts,
    claimed: own ? [seriesKey(own.path, own.label)] : [],
    ...(parts.length > 1 ? { estimated: latency.estimated } : {}),
  };
}

function resolveMembers(binding: StepBinding, entries: StepEntry[], ctx: MemberContext): Resolved | undefined {
  const parts = memberEntries(binding.path, entries);
  if (parts.length === 0) {
    return;
  }
  const weights = parts.map((p) => fanOutWeight(binding.path, p.path, ctx.fanOuts));
  const latency = wrapperLatency(binding.path, parts, ctx);
  return {
    source: 'members',
    stats: {
      ...sumRates(parts.map((p, i) => weighFlow(p.stats, weights[i] ?? 1))),
      ...overallOf(latency),
      mean: latency.mean,
    },
    parts,
    claimed: parts.map((p) => seriesKey(p.path, p.label)),
    ...(weights.some((w) => w < 1) ? { fanOutCounted: true } : {}),
    ...(parts.length > 1 ? { combine: combineOf(ctx.fanOuts.get(binding.path)) } : {}),
    ...(latency.estimated ? { estimated: latency.estimated } : {}),
  };
}

function resolveBinding(
  binding: StepBinding,
  snapshot: StepSnapshot,
  entries: StepEntry[],
  ctx: MemberContext
): Resolved {
  const own = snapshot.entries.get(seriesKey(binding.path, binding.label));
  const direct = resolveOwn(binding, own) ?? resolveChain(binding, entries, own);
  if (direct) {
    return direct;
  }
  const members =
    binding.role === 'input' || binding.role === 'output' ? resolveMembers(binding, entries, ctx) : undefined;
  return members ?? { source: 'none', parts: [], claimed: [] };
}

// The component kind whose counters a binding reads.
function counterKind(binding: StepBinding): 'input' | 'processor' | 'output' | 'cache' | 'rate_limit' {
  switch (binding.resourceKey) {
    case 'cache_resources':
      return 'cache';
    case 'rate_limit_resources':
      return 'rate_limit';
    case 'input_resources':
      return 'input';
    case 'output_resources':
      return 'output';
    case 'processor_resources':
      return 'processor';
    default:
      return binding.role === 'resource' ? 'processor' : binding.role;
  }
}

type FlowCounts = Pick<StepMetrics, 'rateIn' | 'rateOut' | 'errors' | 'cacheMisses' | 'throttled'>;

function flowCounts(binding: StepBinding, s: StepSeriesStats): FlowCounts {
  switch (counterKind(binding)) {
    case 'input':
      return { rateIn: s.received, rateOut: s.received, errors: sumDefined(s.connectionFailed, s.connectionLost) };
    case 'output':
      return { rateIn: s.sent, rateOut: s.sent, errors: sumDefined(s.errors, s.connectionFailed, s.connectionLost) };
    case 'cache': {
      const calls = s.latencyCount ?? sumDefined(s.cacheSuccess, s.cacheNotFound, s.errors);
      return { rateIn: calls, rateOut: calls, errors: s.errors, cacheMisses: s.cacheNotFound };
    }
    case 'rate_limit':
      return { rateIn: s.received, rateOut: s.received, errors: s.errors, throttled: s.rateLimited };
    default:
      return { rateIn: s.received, rateOut: s.sent, errors: s.errors };
  }
}

function nodeMetrics(
  binding: StepBinding,
  snapshot: StepSnapshot,
  entries: StepEntry[],
  ctx: MemberContext
): StepMetrics & Resolved {
  const resolved = resolveBinding(binding, snapshot, entries, ctx);
  const stats = resolved.stats ?? {};
  const counts = flowCounts(binding, stats);
  // A processor holding processors (even one drawn as a leaf past the nesting limit) is a container.
  const nestedEntries =
    binding.role === 'processor' && resolved.source === 'own' ? descendantsOf(binding.path, entries) : [];
  const container = binding.group || nestedEntries.length > 0;
  const errors =
    nestedEntries.length > 0 ? sumDefined(counts.errors, ...nestedEntries.map((e) => e.stats.errors)) : counts.errors;
  const batchSize =
    stats.batches && stats.batches > 0 && counts.rateIn !== undefined ? counts.rateIn / stats.batches : undefined;
  return {
    ...resolved,
    ...counts,
    nodeId: binding.nodeId,
    binding,
    errors,
    // A switch's own errors are its failed checks; its cases' steps count their own.
    skipped: isProcessorSwitch(binding, resolved.source) ? (counts.errors ?? 0) : undefined,
    latency: latencyOf(stats),
    batchSize,
    container,
    nested: binding.role === 'processor' ? nestedEntries.length : resolved.parts.length,
    candidate: isCandidate(binding, resolved.source, container),
    tier: 'none',
    idle: !(counts.rateIn || counts.rateOut || errors),
    hidden: [],
  };
}

const isProcessorSwitch = (binding: StepBinding, source: StepSource): boolean =>
  binding.component === 'switch' && binding.role === 'processor' && source === 'own';

// The slowest step is a processor or output that holds no other steps (REQ-2): a container's latency
// includes its children's, and the input's is the whole pipeline's.
function isCandidate(binding: StepBinding, source: StepSource, container: boolean): boolean {
  if (container || binding.role === 'input' || binding.role === 'resource') {
    return false;
  }
  return source === 'own' || (binding.role === 'output' && source === 'members');
}

// ── Model ────────────────────────────────────────────────────────────────

export type StepMetricsModel = {
  byNode: Map<string, StepMetrics>;
  /** End-to-end latency (read to ack) of the top-level input, per percentile. */
  endToEnd: Partial<Record<StepPercentile, number>>;
  slowestNodeId?: string;
  replicas?: number;
  /** Highest message rate on any step, for scaling edge widths. */
  maxRate: number;
  /** Series no node accounts for and no node encloses. */
  unplaced: StepEntry[];
};

// Low tier floor and high tier floor, as fractions of the slowest step's latency.
const TIER_LOW = 0.05;
const TIER_HIGH = 0.4;

// The slowest fraction of messages a percentile describes.
const TAIL: Record<Exclude<StepPercentile, 'mean'>, number> = { p50: 0.5, p90: 0.1, p99: 0.01 };

/** How much a step's latency counts end to end: by its share of messages, in full once that passes the tail. */
export function stepWeight(m: StepMetrics, percentile: StepPercentile): number {
  const reach = m.reach ?? 1;
  return percentile === 'mean' ? reach : Math.min(1, reach / TAIL[percentile]);
}

function weightedLatency(m: StepMetrics, percentile: StepPercentile): number | undefined {
  const latency = m.latency[percentile];
  return latency === undefined ? undefined : latency * stepWeight(m, percentile);
}

function setReach(metrics: StepMetrics[], inputRate: number | undefined) {
  if (!inputRate || inputRate <= 0) {
    return;
  }
  for (const m of metrics) {
    if (m.binding.role !== 'input' && m.rateIn !== undefined) {
      m.reach = Math.min(1, m.rateIn / inputRate);
    }
  }
}

function tierFor(latency: number | undefined, slowest: number): StepTier {
  if (latency === undefined || slowest <= 0) {
    return 'none';
  }
  const relative = latency / slowest;
  if (relative >= TIER_HIGH) {
    return 'high';
  }
  return relative >= TIER_LOW ? 'low' : 'none';
}

// Hand each unclaimed series to the deepest node whose path encloses it.
function assignHidden(metrics: StepMetrics[], unclaimed: StepEntry[]): StepEntry[] {
  const byDepth = [...metrics].sort((a, b) => b.binding.path.length - a.binding.path.length);
  const unplaced: StepEntry[] = [];
  for (const entry of unclaimed) {
    const owner = byDepth.find((m) => !m.binding.resourceNodeId && entry.path.startsWith(`${m.binding.path}.`));
    if (owner) {
      owner.hidden.push(entry);
    } else {
      unplaced.push(entry);
    }
  }
  return unplaced;
}

function pickSlowest(metrics: StepMetrics[], percentile: StepPercentile): StepMetrics | undefined {
  let slowest: StepMetrics | undefined;
  let slowestLatency = 0;
  for (const m of metrics) {
    const latency = weightedLatency(m, percentile);
    if (m.candidate && !m.idle && latency !== undefined && latency > slowestLatency) {
      slowest = m;
      slowestLatency = latency;
    }
  }
  return slowest;
}

// Every binding's metrics, and the series they account for.
function collectMetrics(bindings: Map<string, StepBinding>, snapshot: StepSnapshot, entries: StepEntry[]) {
  const list = [...bindings.values()];
  const ctx: MemberContext = {
    fanOuts: new Map(list.flatMap((b) => (b.fanOut ? [[b.path, b.fanOut] as const] : []))),
    overlapping: new Set(list.flatMap((b) => (b.overlaps ? [b.path] : []))),
    fallbacks: new Set(list.flatMap((b) => (b.fallback ? [b.path] : []))),
    wrappers: [...new Set(list.flatMap((b) => (b.role === 'input' || b.role === 'output' ? [b.path] : [])))].sort(
      (a, b) => a.length - b.length
    ),
  };
  const resolved = list.map((binding) => nodeMetrics(binding, snapshot, entries, ctx));
  const claimed = new Set(resolved.flatMap((r) => r.claimed));
  const metrics: StepMetrics[] = resolved.map(({ claimed: _keys, ...m }) => m);
  // Workflow branch rows are always zero; their processors carry the numbers.
  const unclaimed = entries.filter(
    (e) => !(claimed.has(seriesKey(e.path, e.label)) || isResourcePath(e.path) || WORKFLOW_BRANCH_PATH.test(e.path))
  );
  return { metrics, unclaimed };
}

// Before the top-level output: the last of its own processors, else the pipeline's, else the input's.
const OUTPUT_FEEDERS = ['root.output.processors', 'root.pipeline.processors', 'root.input.processors'];

function lastProcessor(prefix: string, metrics: StepMetrics[]): StepMetrics | undefined {
  let last: StepMetrics | undefined;
  let lastIndex = -1;
  for (const m of metrics) {
    const rest = m.binding.path.startsWith(`${prefix}.`) ? m.binding.path.slice(prefix.length + 1) : '';
    if (NUMERIC_SEGMENT.test(rest) && Number(rest) > lastIndex) {
      last = m;
      lastIndex = Number(rest);
    }
  }
  return last;
}

// An output that wraps others reports only what they write; what it takes in is what the step before it sends.
function setOutputIntake(metrics: StepMetrics[]) {
  const output = metrics.find((m) => m.binding.path === 'root.output' && m.source === 'members');
  if (!output) {
    return;
  }
  const feeder =
    OUTPUT_FEEDERS.map((prefix) => lastProcessor(prefix, metrics)).find(Boolean) ??
    metrics.find((m) => m.binding.topLevelInput);
  if (feeder && feeder.source !== 'shared' && feeder.source !== 'none' && feeder.rateOut !== undefined) {
    output.rateIn = feeder.rateOut;
  }
}

/** Whether a node's latency at `percentile` is estimated from the steps it holds. */
export function isEstimated(m: StepMetrics, percentile: StepPercentile): boolean {
  return m.estimated?.level === 'all' || (m.estimated?.level === 'percentiles' && percentile !== 'mean');
}

// The slowest step, unless even it is a negligible part of the end to end.
function slowestStep(metrics: StepMetrics[], total: number | undefined, percentile: StepPercentile) {
  const slowest = pickSlowest(metrics, percentile);
  const latency = slowest ? weightedLatency(slowest, percentile) : undefined;
  return total && latency !== undefined && latency / total < TIER_LOW ? undefined : slowest;
}

// Set each step's share of end to end, and the latency tiers against the slowest step.
function rankMetrics(
  metrics: StepMetrics[],
  total: number | undefined,
  slowest: StepMetrics | undefined,
  percentile: StepPercentile
) {
  const slowestLatency = slowest ? (weightedLatency(slowest, percentile) ?? 0) : 0;
  for (const m of metrics) {
    const latency = weightedLatency(m, percentile);
    // An input's latency is already read to ack, so it has no share of it.
    if (total && total > 0 && latency !== undefined && m.binding.role !== 'input' && m.binding.role !== 'resource') {
      m.share = Math.min(1, latency / total);
    }
    if (m.candidate) {
      m.tier = m === slowest ? 'slowest' : tierFor(latency, slowestLatency);
    }
  }
  setWithin(metrics);
}

// Each step with a share gets the innermost container whose share includes it.
function setWithin(metrics: StepMetrics[]) {
  const containers = metrics
    .filter((m) => m.container && m.share !== undefined)
    .sort((a, b) => b.binding.path.length - a.binding.path.length);
  for (const m of metrics) {
    const place = m.binding.place ?? m.binding.path;
    const holder = containers.find((c) => c !== m && place.startsWith(`${c.binding.path}.`));
    if (holder && m.share !== undefined) {
      m.within = holder.nodeId;
    }
  }
}

const WORKFLOW_BRANCH_NAME = /\.workflow\.branches\.([^.]+)$/;

/** A step's name for prose: its label, its workflow branch's name, or "the <type>". */
export function stepName(binding: StepBinding): string {
  const branch = WORKFLOW_BRANCH_NAME.exec(binding.path)?.[1];
  if (binding.label) {
    return binding.label;
  }
  return branch ? `branch ${branch}` : `the ${binding.component ?? 'step'}`;
}

// "a", "a and b", "a, b and c", "a, b and 3 more".
function nameList(names: string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : (shown[0] ?? '');
}

// The step's own view: what runs at the same time as it.
const ALONGSIDE_NOTES: Record<StepAlongside['when'], (names: string) => string> = {
  always: (names) => `Runs at the same time as ${names}, so their shares overlap: only the slowest adds to end to end.`,
  unlessDependent: (names) =>
    `Runs at the same time as ${names} unless one needs another’s result, so their shares can overlap.`,
  whenMatched: (names) =>
    `Writes at the same time as ${names} for messages that match more than one case, so their shares can overlap.`,
};

// A container's view: which of the steps it holds run at the same time.
const HELD_ALONGSIDE_NOTES: Record<StepAlongside['when'], (a: StepAlongside) => string> = {
  always: (a) =>
    `Inside it, ${nameList([a.self, ...a.names])} run at the same time, so their shares overlap: only the slowest adds to its time.`,
  unlessDependent: (a) =>
    `Inside it, ${nameList([a.self, ...a.names])} run at the same time unless one needs another’s result, so their shares can overlap.`,
  whenMatched: (a) =>
    `Inside it, ${a.self} writes at the same time as ${nameList(a.names)} for messages that match more than one case, so their shares can overlap.`,
};

const pairKey = (a: string, b: string): string => JSON.stringify(a < b ? [a, b] : [b, a]);

// The pairs of steps a group says run together: all of them, or only with `self` for switch cases.
function pairsOf(group: StepAlongside): string[] {
  const members = [group.self, ...group.names];
  return group.when === 'whenMatched'
    ? group.names.map((name) => pairKey(group.self, name))
    : members.flatMap((a, i) => members.slice(i + 1).map((b) => pairKey(a, b)));
}

// One note per group of held steps that run together, skipping groups earlier notes already cover.
function heldAlongsideNotes(m: StepMetrics, model: StepMetricsModel): string[] {
  const groups = [...model.byNode.values()]
    .flatMap((c) => (c.within === m.nodeId && c.binding.alongside ? [c.binding.alongside] : []))
    .sort((a, b) => b.names.length - a.names.length);
  const covered = new Set<string>();
  return groups.flatMap((group) => {
    const pairs = pairsOf(group);
    if (pairs.every((pair) => covered.has(pair))) {
      return [];
    }
    for (const pair of pairs) {
      covered.add(pair);
    }
    return [HELD_ALONGSIDE_NOTES[group.when](group)];
  });
}

/**
 * How a step's share overlaps others' (PRD Q2). A share is always the step's own time over end to end,
 * never split: these say which container's share includes it, and which steps run at the same time.
 */
export function shareOverlapNotes(m: StepMetrics, model: StepMetricsModel): string[] {
  if (m.share === undefined) {
    return [];
  }
  const holder = m.within ? model.byNode.get(m.within) : undefined;
  const { alongside } = m.binding;
  return [
    holder?.share === undefined
      ? undefined
      : `Part of ${stepName(holder.binding)}’s ${formatShare(holder.share)}, which includes this step’s time.`,
    alongside ? ALONGSIDE_NOTES[alongside.when](nameList(alongside.names)) : undefined,
    ...(m.container ? heldAlongsideNotes(m, model) : []),
    'A share is the step’s own time over end to end, never split with steps that nest or run at once, so shares needn’t add up to 100%.',
  ].filter((note): note is string => note !== undefined);
}

/** Each bound node's metrics for `percentile`, plus the pipeline-wide figures. */
export function buildStepMetricsModel(
  bindings: Map<string, StepBinding>,
  snapshot: StepSnapshot,
  percentile: StepPercentile
): StepMetricsModel {
  // Numeric, so a fallback's tier 10 sorts after tier 2.
  const entries = [...snapshot.entries.values()].sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
  const { metrics, unclaimed } = collectMetrics(bindings, snapshot, entries);
  const unplaced = assignHidden(metrics, unclaimed);
  setOutputIntake(metrics);
  const input = metrics.find((m) => m.binding.topLevelInput);
  const endToEnd = input?.latency ?? {};
  setReach(metrics, input?.rateIn);
  const slowest = slowestStep(metrics, endToEnd[percentile], percentile);
  rankMetrics(metrics, endToEnd[percentile], slowest, percentile);
  return {
    byNode: new Map(metrics.map((m) => [m.nodeId, m])),
    endToEnd,
    slowestNodeId: slowest?.nodeId,
    replicas: snapshot.replicas,
    maxRate: Math.max(0, ...metrics.map((m) => Math.max(m.rateIn ?? 0, m.rateOut ?? 0))),
    unplaced,
  };
}

// ── Edges ────────────────────────────────────────────────────────────────

const EDGE_MIN_W = 1.5;
const EDGE_MAX_W = 7;

/** Messages per second along a canvas edge: what its target takes in, else what its source sends. */
export function edgeRate(source: string, target: string, model: StepMetricsModel): number | undefined {
  const into = model.byNode.get(target);
  // A fan-in hub (broker input) sums its members; each member's edge carries only its own share.
  const intoHub = into?.binding.group && into.binding.role === 'input';
  if (into && !intoHub && into.source !== 'shared' && into.rateIn !== undefined) {
    return into.rateIn;
  }
  const from = model.byNode.get(source.endsWith('-merge') ? source.slice(0, -'-merge'.length) : source);
  return from?.source === 'shared' ? undefined : from?.rateOut;
}

/** Stroke width for `rate`, log-scaled against the busiest step. */
export function edgeWidth(rate: number | undefined, maxRate: number): number {
  if (rate === undefined || rate <= 0 || maxRate <= 0) {
    return EDGE_MIN_W;
  }
  return EDGE_MIN_W + ((EDGE_MAX_W - EDGE_MIN_W) * Math.log1p(rate)) / Math.log1p(maxRate);
}

// ── Switch routes ────────────────────────────────────────────────────────

/** One way out of a processor switch: a case, or past every case. */
export type SwitchRoute = {
  id: string;
  kind: 'case' | 'default' | 'unmatched' | 'skipped';
  label: string;
  /** Messages per second. */
  rate?: number;
  /** Of the switch's messages, 0–1. */
  share?: number;
  /** Worked out from the switch's other routes, not measured. */
  derived?: boolean;
};

// What a case takes in: its first step's intake, unless those numbers are a shared resource's.
function caseRate(caseId: string, nodes: readonly PipelineFlowNode[], model: StepMetricsModel): number | undefined {
  const entry = nodes.find((n) => n.parentId === caseId);
  const m = entry ? model.byNode.get(entry.id) : undefined;
  return m && m.source !== 'shared' ? m.rateIn : undefined;
}

// Messages no case took, on a switch without a default: what the cases and failed checks leave over.
function unmatchedRate(
  m: StepMetrics,
  cases: readonly PipelineFlowNode[],
  rates: (number | undefined)[]
): number | undefined {
  const counted = !cases.some((c) => c.isDefault || c.fallsThrough) && rates.every((r) => r !== undefined);
  if (!counted || m.rateIn === undefined || m.skipped === undefined) {
    return;
  }
  return Math.max(0, m.rateIn - m.skipped - rates.reduce<number>((sum, r) => sum + (r ?? 0), 0));
}

// With a default, every message runs a case or fails a check, so the one case the metrics
// can't see (its first step is a shared resource) takes what the rest leave over.
function leftOverCase(
  m: StepMetrics,
  cases: readonly PipelineFlowNode[],
  rates: (number | undefined)[]
): number | undefined {
  const closed = cases.some((c) => c.isDefault) && !cases.some((c) => c.fallsThrough);
  const unknown = rates.filter((r) => r === undefined).length;
  if (!closed || unknown !== 1 || m.rateIn === undefined || m.skipped === undefined) {
    return;
  }
  return Math.max(0, m.rateIn - m.skipped - rates.reduce<number>((sum, r) => sum + (r ?? 0), 0));
}

/** A processor switch's ways out, with the messages each took: its cases, then past every case. */
export function switchRoutes(
  switchId: string,
  nodes: readonly PipelineFlowNode[],
  model: StepMetricsModel
): SwitchRoute[] | undefined {
  const m = model.byNode.get(switchId);
  if (m?.skipped === undefined) {
    return;
  }
  const cases = nodes.filter((n) => n.parentId === switchId && n.isCase);
  const rates = cases.map((c) => caseRate(c.id, nodes, model));
  const unmatched = unmatchedRate(m, cases, rates);
  const leftOver = leftOverCase(m, cases, rates);
  const routes: SwitchRoute[] = [
    ...cases.map(
      (c, i): SwitchRoute => ({
        id: c.id,
        kind: c.isDefault ? 'default' : 'case',
        label: c.condition ?? 'Default',
        rate: rates[i] ?? leftOver,
        ...(rates[i] === undefined && leftOver !== undefined ? { derived: true } : {}),
      })
    ),
    ...(unmatched === undefined
      ? []
      : [{ id: 'unmatched', kind: 'unmatched' as const, label: 'Matched no case', rate: unmatched }]),
    { id: 'skipped', kind: 'skipped', label: 'Check failed, ran no case', rate: m.skipped },
  ];
  return routes.map((r) => ({ ...r, share: r.rate !== undefined && m.rateIn ? r.rate / m.rateIn : undefined }));
}

/** The edge past a switch's cases, while messages take it: its width and label. */
export function switchBypass(switchId: string, model: StepMetricsModel): { width: number; label: string } | undefined {
  const skipped = model.byNode.get(switchId)?.skipped;
  return skipped
    ? { width: edgeWidth(skipped, model.maxRate), label: `check failed · ${formatRate(skipped)}` }
    : undefined;
}

// ── Throughput change ────────────────────────────────────────────────────

// Below this relative difference, in and out count as equal (messages in flight at the window edges).
const FLOW_CHANGE_TOLERANCE = 0.02;

/**
 * A processor that drops messages (out < in) or splits them (out > in), or an output that writes
 * fewer than it takes in (no case matches) or more (cases that `continue`).
 */
export function flowChange(m: StepMetrics): { kind: 'drop' | 'split'; ratio: number } | undefined {
  const counted =
    (m.binding.role === 'processor' && m.source === 'own') || (m.binding.role === 'output' && m.source === 'members');
  if (!(counted && m.rateIn) || m.rateOut === undefined) {
    return;
  }
  const ratio = m.rateOut / m.rateIn;
  if (ratio < 1 - FLOW_CHANGE_TOLERANCE) {
    return { kind: 'drop', ratio };
  }
  return ratio > 1 + FLOW_CHANGE_TOLERANCE ? { kind: 'split', ratio } : undefined;
}

// ── Window ───────────────────────────────────────────────────────────────

/** Shortest window worth querying: rates need two scrapes, and production scrapes every minute. */
export const MIN_STEP_WINDOW_S = 120;
// Window lengths move in these steps so the query key holds still between polls.
const WINDOW_QUANTUM_S = 30;

/**
 * The query window in seconds: the selected range, cut back to the last config update so numbers from
 * an earlier config never land on today's steps.
 */
export function stepWindow(rangeMs: number, nowMs: number, sinceMs?: number): { seconds: number; clamped: boolean } {
  const full = Math.round(rangeMs / 1000);
  if (sinceMs === undefined || !Number.isFinite(sinceMs)) {
    return { seconds: full, clamped: false };
  }
  const elapsed = Math.floor((nowMs - sinceMs) / 1000 / WINDOW_QUANTUM_S) * WINDOW_QUANTUM_S;
  return elapsed < full ? { seconds: Math.max(elapsed, 0), clamped: true } : { seconds: full, clamped: false };
}

// ── Formatting ───────────────────────────────────────────────────────────

const integerFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const compactFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** A per-second rate: `0/s`, `0.53/s`, `4.2/s`, `212/s`, `1,180/s`, `1.2M/s`. */
export function formatRate(rate: number | undefined): string {
  if (rate === undefined) {
    return '—';
  }
  if (rate === 0) {
    return '0/s';
  }
  if (rate < 0.01) {
    return '<0.01/s';
  }
  if (rate < 10) {
    return `${Number(rate.toPrecision(2))}/s`;
  }
  return `${rate < 100_000 ? integerFormat.format(rate) : compactFormat.format(rate)}/s`;
}

// Each unit up to (not including) `below` nanoseconds, with its precision.
const LATENCY_SCALES = [
  { below: 1000, divisor: 1, digits: 0, unit: 'ns' },
  { below: 10_000, divisor: 1000, digits: 1, unit: 'µs' },
  { below: 1_000_000, divisor: 1000, digits: 0, unit: 'µs' },
  { below: 10_000_000, divisor: 1_000_000, digits: 2, unit: 'ms' },
  { below: 1_000_000_000, divisor: 1_000_000, digits: 0, unit: 'ms' },
  { below: Number.POSITIVE_INFINITY, divisor: 1_000_000_000, digits: 2, unit: 's' },
] as const;

/** A latency in nanoseconds: `850 ns`, `4.9 µs`, `300 µs`, `4.25 ms`, `186 ms`, `1.25 s`. */
export function formatLatency(ns: number | undefined): string {
  if (ns === undefined) {
    return '—';
  }
  const scale = LATENCY_SCALES.find((s) => ns < s.below) ?? LATENCY_SCALES.at(-1);
  return scale ? `${(ns / scale.divisor).toFixed(scale.digits)} ${scale.unit}` : '—';
}

/** An approximate share: `≈ 88%`, `< 1%`. */
export function formatShare(share: number | undefined): string {
  if (share === undefined) {
    return '—';
  }
  const percent = share * 100;
  return percent < 1 ? '< 1%' : `≈ ${Math.round(percent)}%`;
}

/** A window length: `15 min`, `2 h`, `90 s`. */
export function formatWindow(seconds: number): string {
  if (seconds < 120) {
    return `${seconds} s`;
  }
  if (seconds < 7200) {
    return `${Math.round(seconds / 60)} min`;
  }
  return `${Math.round(seconds / 3600)} h`;
}

/** The step's latency label for `percentile`: `p99 latency`, `Mean latency`. */
export function percentileLabel(percentile: StepPercentile): string {
  return percentile === 'mean' ? 'Mean' : percentile;
}

// ── Card summary ─────────────────────────────────────────────────────────

/** What a canvas card's metrics footer shows. */
export type StepCardSummary = {
  primary: string;
  secondary?: string;
  /** A short note between the two: a drop/split ratio, a container's step count. */
  chip?: string;
  tone: 'default' | 'muted' | 'error';
  /** Latency heat (latency mode) or `error` (errors mode). */
  tint: StepTier | 'error';
  /** Spoken and tooltip text: the numbers with their meaning. */
  description: string;
};

const NO_DATA: StepCardSummary = {
  primary: 'No data',
  tone: 'muted',
  tint: 'none',
  description: 'No metrics for this step in the selected window.',
};

/** A fraction as a percentage: `<1%`, `4.2%`, `37%`. */
export const percentText = (value: number): string => {
  const percent = value * 100;
  if (percent < 1) {
    return '<1%';
  }
  return percent < 10 ? `${Number(percent.toPrecision(2))}%` : `${Math.round(percent)}%`;
};

// A card's share: the footer drops the `≈` the panels use, since every share is one.
const cardShare = (share: number): string => (share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);

const heldSteps = (m: StepMetrics): string | undefined =>
  m.container && m.nested > 0 ? `the ${m.nested} ${m.nested === 1 ? 'step' : 'steps'} it holds` : undefined;

const IDLE_SUMMARY: StepCardSummary = {
  primary: 'No traffic',
  secondary: '0/s',
  tone: 'muted',
  tint: 'none',
  description: 'No messages in the window.',
};

// A step with no latency to rank: one without traffic or latency, or an input (whose latency is read to ack).
function unrankedSummary(m: StepMetrics, percentile: StepPercentile): StepCardSummary | undefined {
  if (m.idle && !m.binding.topLevelInput) {
    return IDLE_SUMMARY;
  }
  if (Object.keys(m.latency).length === 0) {
    return throughputSummary(m);
  }
  if (m.binding.role !== 'input') {
    return;
  }
  const latency = formatLatency(m.latency[percentile]);
  const rate = formatRate(m.rateIn ?? m.rateOut);
  return {
    primary: `${latency} end to end`,
    secondary: rate,
    tone: 'default',
    tint: 'none',
    description: `${percentileLabel(percentile)} end-to-end latency ${latency}, read to ack. ${rate} read.`,
  };
}

// What a latency footer says aloud and in its tooltip, the rate included.
function latencyDescription(
  m: StepMetrics,
  percentile: StepPercentile,
  shown: { latency: string; share?: string; chip?: string }
): string {
  const held = heldSteps(m);
  return [
    `${percentileLabel(percentile)} latency ${shown.latency} per batch`,
    isEstimated(m, percentile) ? 'estimated from the steps it holds' : undefined,
    shown.share ? `${shown.share} of end to end` : undefined,
    held ? `includes ${held}` : undefined,
    shown.chip ? `handles ${shown.chip}` : undefined,
    `${formatRate(m.rateIn ?? m.rateOut)} in`,
  ]
    .filter(Boolean)
    .join(', ');
}

function latencySummary(m: StepMetrics, percentile: StepPercentile): StepCardSummary {
  const unranked = unrankedSummary(m, percentile);
  if (unranked) {
    return unranked;
  }
  const latency = `${isEstimated(m, percentile) ? '≈ ' : ''}${formatLatency(m.latency[percentile])}`;
  const share = m.share === undefined ? undefined : cardShare(m.share);
  // A step that handles few messages says so: it counts for less of the end to end. Edge widths
  // carry the rate, so the footer leaves it to the description.
  const chip = !heldSteps(m) && stepWeight(m, percentile) < 1 ? `${percentText(m.reach ?? 1)} of msgs` : undefined;
  return {
    primary: share ? `${latency} · ${share}` : latency,
    ...(chip ? { chip } : {}),
    tone: 'default',
    tint: m.tier,
    description: latencyDescription(m, percentile, { latency, share, chip }),
  };
}

// Two rates side by side: `12/s calls · 3/s misses`.
function pairSummary(first: string, second: string, chip?: string, muted = false): StepCardSummary {
  return {
    primary: first,
    secondary: second,
    ...(chip ? { chip } : {}),
    tone: muted ? 'muted' : 'default',
    tint: 'none',
    description: [first, second, chip].filter(Boolean).join(', '),
  };
}

function changeChip(m: StepMetrics): string | undefined {
  const change = flowChange(m);
  if (!change) {
    return;
  }
  return change.kind === 'drop' ? `${percentText(1 - change.ratio)} dropped` : `×${change.ratio.toFixed(1)} split`;
}

// An input reads, an output writes; an output that writes a different number than it takes in shows both.
function endpointSummary(m: StepMetrics, kind: 'input' | 'output'): StepCardSummary {
  const change = changeChip(m);
  if (kind === 'output' && change) {
    return pairSummary(`${formatRate(m.rateIn)} in`, `${formatRate(m.rateOut)} written`, change);
  }
  const text = `${formatRate(m.rateOut)} ${kind === 'input' ? 'read' : 'written'}`;
  const held = heldSteps(m);
  return {
    primary: text,
    tone: 'default',
    tint: 'none',
    description: held ? `${text}, including ${held}` : text,
  };
}

function throughputSummary(m: StepMetrics): StepCardSummary {
  const kind = counterKind(m.binding);
  if (kind === 'cache') {
    return pairSummary(`${formatRate(m.rateIn)} calls`, `${formatRate(m.cacheMisses)} misses`);
  }
  if (kind === 'rate_limit') {
    return pairSummary(`${formatRate(m.rateIn)} checks`, `${formatRate(m.throttled)} throttled`);
  }
  if (kind === 'input' || kind === 'output') {
    return endpointSummary(m, kind);
  }
  return pairSummary(`${formatRate(m.rateIn)} in`, `${formatRate(m.rateOut)} out`, changeChip(m), m.idle);
}

function errorsSummary(m: StepMetrics): StepCardSummary {
  const what = counterKind(m.binding) === 'input' ? 'connection errors' : 'errors';
  if (m.errors === undefined) {
    return { ...NO_DATA, primary: '—', description: `No ${what} reported.` };
  }
  if (m.errors === 0) {
    return { primary: `No ${what}`, tone: 'muted', tint: 'none', description: `No ${what} in the window.` };
  }
  const rate = formatRate(m.errors);
  // Fan-out writes can fail more than once per message.
  const ofMessages = m.rateIn ? `${percentText(Math.min(1, m.errors / m.rateIn))} of msgs` : undefined;
  return {
    primary: `${rate} ${what}`,
    ...(ofMessages ? { secondary: ofMessages } : {}),
    tone: 'error',
    tint: 'error',
    description: [`${rate} ${what}`, ofMessages, m.container ? 'including the steps it holds' : undefined]
      .filter(Boolean)
      .join(', '),
  };
}

/** The footer a node's card shows in `mode`. */
export function stepCardSummary(
  m: StepMetrics | undefined,
  mode: StepMetricsMode,
  percentile: StepPercentile
): StepCardSummary {
  if (!m || m.source === 'none') {
    return NO_DATA;
  }
  if (m.source === 'shared') {
    return {
      primary: 'Shared resource',
      secondary: `${m.binding.sharedBy} uses`,
      tone: 'muted',
      tint: 'none',
      description: `Runs the ${m.binding.label} resource, which ${m.binding.sharedBy} components share. Its card shows their combined numbers.`,
    };
  }
  if (mode === 'throughput') {
    return throughputSummary(m);
  }
  return mode === 'errors' ? errorsSummary(m) : latencySummary(m, percentile);
}
