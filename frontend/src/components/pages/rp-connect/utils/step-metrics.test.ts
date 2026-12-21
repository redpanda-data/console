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

import { parsePipelineFlowTree } from './pipeline-flow-parser';
import {
  bindStepMetrics,
  buildStepMetricsModel,
  edgeRate,
  edgeWidth,
  flowChange,
  formatLatency,
  formatRate,
  formatShare,
  formatWindow,
  hasStepMetrics,
  metricPathOf,
  parseStepSeries,
  parseStepSnapshot,
  type StepMetrics,
  type StepPercentile,
  type StepSample,
  shareOverlapNotes,
  stepCardSummary,
  stepWindow,
  sumSeries,
  switchBypass,
  switchRoutes,
  withGaps,
  yamlPathOfMetric,
} from './step-metrics';
import { joinQuantiles } from './step-quantiles';
import { compareCodeUnits } from '../../../../utils/string';

// ── Fixtures ─────────────────────────────────────────────────────────────

type Series = {
  path: string;
  label?: string;
  received?: number;
  sent?: number;
  errors?: number;
  batches?: number;
  connection_failed?: number;
  cache_success?: number;
  cache_not_found?: number;
  rate_limited?: number;
  // Mean latency in ns, as `latency_sum` / `latency_count` rates.
  mean?: number;
  p50?: number;
  p90?: number;
  p99?: number;
};

const RATE_METRICS = [
  'received',
  'sent',
  'errors',
  'batches',
  'connection_failed',
  'cache_success',
  'cache_not_found',
  'rate_limited',
];

const QUANTILES = [
  ['0.5', 'p50'],
  ['0.9', 'p90'],
  ['0.99', 'p99'],
] as const;

const seriesLabels = (s: Series) => ({ path: s.path, ...(s.label ? { label: s.label } : {}) });

function rateSamples(s: Series): StepSample[] {
  const labels = seriesLabels(s);
  const rates: StepSample[] = RATE_METRICS.flatMap((metric) => {
    const value = s[metric as keyof Series];
    return typeof value === 'number' ? [{ labels: { ...labels, metric }, value: { value } }] : [];
  });
  if (s.mean === undefined) {
    return rates;
  }
  const count = s.received ?? s.sent ?? s.cache_success ?? 1;
  return [
    ...rates,
    { labels: { ...labels, metric: 'latency_sum' }, value: { value: s.mean * count } },
    { labels: { ...labels, metric: 'latency_count' }, value: { value: count } },
  ];
}

const latencySamples = (s: Series): StepSample[] =>
  QUANTILES.flatMap(([quantile, key]) =>
    s[key] === undefined ? [] : [{ labels: { ...seriesLabels(s), quantile }, value: { value: s[key] } }]
  );

// The `connect_step_rates` and `connect_step_latency` results for a list of series, shaped like the API's.
function samples(series: Series[], replicas = 1): { rates: StepSample[]; latency: StepSample[] } {
  return {
    rates: [{ labels: { metric: 'replicas' }, value: { value: replicas } }, ...series.flatMap(rateSamples)],
    latency: series.flatMap(latencySamples),
  };
}

function modelFor(yaml: string, series: Series[], percentile: StepPercentile = 'p99', replicas = 1) {
  const { nodes } = parsePipelineFlowTree(yaml);
  const bindings = bindStepMetrics(yaml, nodes);
  const { rates, latency } = samples(series, replicas);
  return { nodes, bindings, model: buildStepMetricsModel(bindings, parseStepSnapshot(rates, latency), percentile) };
}

const ESTIMATE_MARK = /^≈ /;

const nodeIdAt = (nodes: ReturnType<typeof parsePipelineFlowTree>['nodes'], yamlPathJson: string): string => {
  const node = nodes.find((n) => n.editTarget?.kind === 'path' && JSON.stringify(n.editTarget.path) === yamlPathJson);
  if (!node) {
    throw new Error(`no node at ${yamlPathJson}`);
  }
  return node.id;
};

// The probe pipeline used on a live cluster: a labelled try (with a cache call and a branch), a catch,
// a switch whose cases see no traffic, and a memory cache resource.
const PROBE = `
input:
  generate:
    interval: 20ms
    mapping: 'root = {"n": random_int(max: 100)}'
pipeline:
  processors:
    - mapping: root = this
    - label: guarded
      try:
        - mapping: root.doubled = this.n * 2
        - cache:
            resource: probe_cache
            operator: set
            key: k
            value: v
        - branch:
            request_map: root = this.n
            processors:
              - mapping: root = this * 3
            result_map: root.tripled = this
    - catch:
        - log:
            message: failed
    - switch:
        - check: this.n > 50
          processors:
            - mapping: root.big = true
        - processors:
            - sleep:
                duration: 2ms
output:
  drop: {}
cache_resources:
  - label: probe_cache
    memory: {}
`;

const PROBE_SERIES: Series[] = [
  { path: 'root.input', received: 50, batches: 50, connection_failed: 0, mean: 236_000, p50: 200_000, p99: 900_000 },
  { path: 'root.pipeline.processors.0', received: 50, sent: 50, errors: 0, batches: 50, mean: 7800, p99: 20_000 },
  {
    path: 'root.pipeline.processors.1',
    label: 'guarded',
    received: 50,
    sent: 50,
    errors: 0,
    mean: 130_000,
    p99: 600_000,
  },
  { path: 'root.pipeline.processors.1.try.0', received: 50, sent: 50, errors: 0, mean: 7200, p99: 15_000 },
  { path: 'root.pipeline.processors.1.try.1', received: 50, sent: 50, errors: 0, mean: 25_000, p99: 60_000 },
  { path: 'root.pipeline.processors.1.try.2', received: 50, sent: 50, errors: 0, mean: 88_000, p99: 400_000 },
  {
    path: 'root.pipeline.processors.1.try.2.branch.processors.0',
    received: 50,
    sent: 50,
    errors: 50,
    mean: 77_000,
    p99: 380_000,
  },
  { path: 'root.pipeline.processors.2', received: 50, sent: 50, errors: 0, mean: 23_000, p99: 50_000 },
  { path: 'root.pipeline.processors.2.catch.0', received: 50, sent: 50, errors: 0, mean: 19_000, p99: 45_000 },
  { path: 'root.pipeline.processors.3', received: 50, sent: 50, errors: 50, mean: 30_000, p99: 70_000 },
  { path: 'root.pipeline.processors.3.switch.0.processors.0', received: 0, sent: 0, errors: 0 },
  { path: 'root.pipeline.processors.3.switch.1.processors.0', received: 0, sent: 0, errors: 0 },
  { path: 'root.output', sent: 50, errors: 0, batches: 50, connection_failed: 0, mean: 520, p99: 2000 },
  { path: 'root.cache_resources', label: 'probe_cache', cache_success: 50, cache_not_found: 0, errors: 0, mean: 3400 },
];

// ── Paths ────────────────────────────────────────────────────────────────

describe('metric paths', () => {
  it('prefixes root and joins YAML segments', () => {
    expect(metricPathOf(['pipeline', 'processors', 1, 'try', 2, 'branch', 'processors', 0])).toBe(
      'root.pipeline.processors.1.try.2.branch.processors.0'
    );
  });

  it('escapes `~` and `.` inside a segment and reads them back', () => {
    const path = metricPathOf(['pipeline', 'processors', 0, 'workflow', 'branches', 'a.b~c', 'processors', 1]);
    expect(path).toBe('root.pipeline.processors.0.workflow.branches.a~1b~0c.processors.1');
    expect(yamlPathOfMetric(path)).toEqual([
      'pipeline',
      'processors',
      0,
      'workflow',
      'branches',
      'a.b~c',
      'processors',
      1,
    ]);
  });
});

// ── Bindings ─────────────────────────────────────────────────────────────

describe('bindStepMetrics', () => {
  it('binds every component of the probe pipeline to its own path', () => {
    const { nodes } = parsePipelineFlowTree(PROBE);
    const bindings = bindStepMetrics(PROBE, nodes);
    const paths = new Map([...bindings.values()].map((b) => [b.path + (b.label ? `#${b.label}` : ''), b]));
    expect([...paths.keys()].sort(compareCodeUnits)).toEqual(
      [
        'root.input',
        'root.pipeline.processors.0',
        // A step's YAML label rides along: the series query matches it exactly.
        'root.pipeline.processors.1#guarded',
        'root.pipeline.processors.1.try.0',
        'root.pipeline.processors.1.try.1',
        'root.pipeline.processors.1.try.2',
        'root.pipeline.processors.1.try.2.branch.processors.0',
        'root.pipeline.processors.2',
        'root.pipeline.processors.2.catch.0',
        'root.pipeline.processors.3',
        'root.pipeline.processors.3.switch.0.processors.0',
        'root.pipeline.processors.3.switch.1.processors.0',
        'root.output',
        'root.cache_resources#probe_cache',
      ].sort(compareCodeUnits)
    );
    expect(paths.get('root.input')?.topLevelInput).toBe(true);
    expect(paths.get('root.pipeline.processors.1#guarded')?.group).toBe(true);
    expect(paths.get('root.cache_resources#probe_cache')?.role).toBe('resource');
  });

  it('skips structure that reports nothing: sections, case wrappers, singleton resources', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
output:
  switch:
    cases:
      - check: this.a
        output: { drop: {} }
logger:
  level: INFO
`;
    const { nodes } = parsePipelineFlowTree(yaml);
    const bound = [...bindStepMetrics(yaml, nodes).values()].map((b) => b.path);
    expect(bound).toEqual(['root.input', 'root.output', 'root.output.switch.cases.0.output']);
    expect(nodes.filter(hasStepMetrics).map((n) => n.id)).toEqual(
      nodes.filter((n) => bindStepMetrics(yaml, nodes).has(n.id)).map((n) => n.id)
    );
  });

  it('looks through read_until to the input it wraps', () => {
    const yaml = `
input:
  read_until:
    idle_timeout: 5s
    input:
      broker:
        inputs:
          - generate: { mapping: root = 1 }
          - read_until:
              check: 'false'
              input:
                generate: { mapping: root = 2 }
output:
  drop: {}
`;
    const { nodes } = parsePipelineFlowTree(yaml);
    const paths = [...bindStepMetrics(yaml, nodes).values()].filter((b) => b.role === 'input').map((b) => b.path);
    expect(paths).toEqual([
      'root.input.read_until.input',
      'root.input.read_until.input.broker.inputs.0',
      'root.input.read_until.input.broker.inputs.1.read_until.input',
    ]);
  });

  it('binds a `resource:` reference to the resource it runs, and counts its users', () => {
    const yaml = `
input:
  resource: in_a
pipeline:
  processors:
    - resource: enrich
    - resource: enrich
output:
  drop: {}
input_resources:
  - label: in_a
    generate: { mapping: root = 1 }
processor_resources:
  - label: enrich
    mapping: root = this
`;
    const { nodes } = parsePipelineFlowTree(yaml);
    const bindings = [...bindStepMetrics(yaml, nodes).values()];
    const input = bindings.find((b) => b.topLevelInput);
    expect(input).toMatchObject({ path: 'root.input_resources', label: 'in_a', sharedBy: 1 });
    const refs = bindings.filter((b) => b.role === 'processor');
    expect(refs.map((b) => [b.path, b.label, b.sharedBy])).toEqual([
      ['root.processor_resources', 'enrich', 2],
      ['root.processor_resources', 'enrich', 2],
    ]);
  });

  it('binds input and output processors and workflow branches', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
  processors:
    - mapping: root.in = true
pipeline:
  processors:
    - workflow:
        branches:
          a:
            processors:
              - mapping: root = 1
          b:
            processors:
              - mapping: root = 2
              - mapping: root = 3
output:
  drop: {}
  processors:
    - mapping: root.out = true
`;
    const { nodes } = parsePipelineFlowTree(yaml);
    const paths = [...bindStepMetrics(yaml, nodes).values()].map((b) => b.path);
    expect(paths).toEqual([
      'root.input',
      'root.input.processors.0',
      'root.pipeline.processors.0',
      'root.pipeline.processors.0.workflow.branches.a',
      'root.pipeline.processors.0.workflow.branches.a.processors.0',
      'root.pipeline.processors.0.workflow.branches.b',
      'root.pipeline.processors.0.workflow.branches.b.processors.0',
      'root.pipeline.processors.0.workflow.branches.b.processors.1',
      'root.output.processors.0',
      'root.output',
    ]);
  });
});

// ── Snapshot ─────────────────────────────────────────────────────────────

describe('parseStepSeries', () => {
  const points = (values: number[]) => values.map((value, i) => ({ t: i * 30_000, value }));

  it('mixes every replica’s percentiles at each point, and keeps rates as they are', () => {
    const series = parseStepSeries([
      { labels: { metric: 'received' }, points: points([4, 4]) },
      { labels: { metric: 'latency', pod: 'a', quantile: '0.5' }, points: points([10, 10]) },
      { labels: { metric: 'latency', pod: 'a', quantile: '0.9' }, points: points([20, 20]) },
      { labels: { metric: 'latency', pod: 'b', quantile: '0.5' }, points: points([100, 100]) },
      { labels: { metric: 'latency', pod: 'b', quantile: '0.9' }, points: points([200, 200]) },
      { labels: { metric: 'latency_count', pod: 'a' }, points: points([2, 1]) },
      { labels: { metric: 'latency_count', pod: 'b' }, points: points([2, 0]) },
    ]);
    expect(series.get('received')).toEqual(points([4, 4]));
    const [even, alone] = series.get('latency:p50') ?? [];
    // Even load: half of all batches are under 20. Then b handles none, and a alone counts.
    expect(even?.value).toBeCloseTo(20, 6);
    expect(alone).toEqual({ t: 30_000, value: 10 });
  });

  it('weights cache operation latencies and counts calls on the same pod in both views', () => {
    const labels = { path: 'root.cache_resources', label: 'cache', pod: 'a' };
    const samples = ['get', 'set'].flatMap((operation, i) => [
      { labels: { ...labels, operation, metric: 'latency', quantile: '0.5' }, value: { value: i ? 100 : 10 } },
      { labels: { ...labels, operation, metric: 'latency', quantile: '0.9' }, value: { value: i ? 200 : 20 } },
      { labels: { ...labels, operation, metric: 'latency_count' }, value: { value: i ? 1 : 99 } },
    ]);
    const snapshot = parseStepSnapshot([], samples);
    const series = parseStepSeries(samples.map((s) => ({ labels: s.labels, points: points([s.value.value]) })));
    expect([...snapshot.entries.values()][0]?.stats.p50).toBeCloseTo(10.1, 1);
    expect(series.get('latency:p50')?.[0]?.value).toBeCloseTo(10.1, 1);
    expect(series.get('calls')).toEqual(points([100]));
  });

  it('counts failed and lost connections in error trends just as on the cards', () => {
    const series = parseStepSeries([
      { labels: { metric: 'errors' }, points: points([0, 1]) },
      { labels: { metric: 'connection_failed' }, points: points([2, 0]) },
      { labels: { metric: 'connection_lost' }, points: points([1, 0]) },
    ]);
    expect(series.get('errors')).toEqual(points([3, 1]));
  });

  it('reads a series without replicas as it is', () => {
    const series = parseStepSeries([{ labels: { metric: 'latency', quantile: '0.99' }, points: points([7, 9]) }]);
    expect(series.get('latency:p99')).toEqual(points([7, 9]));
  });
});

describe('sumSeries', () => {
  it('adds series point by point, counting a missing point as 0', () => {
    const hits = [
      { t: 0, value: 2 },
      { t: 60_000, value: 3 },
    ];
    const misses = [
      { t: 60_000, value: 1 },
      { t: 120_000, value: 4 },
    ];
    expect(sumSeries([hits, undefined, misses])).toEqual([
      { t: 0, value: 2 },
      { t: 60_000, value: 4 },
      { t: 120_000, value: 4 },
    ]);
  });
});

describe('withGaps', () => {
  const at = (minutes: number[]) => minutes.map((m) => ({ t: m * 60_000, value: m }));

  it('breaks the line where samples stop for more than a step', () => {
    expect(withGaps(at([0, 2, 4, 10, 12]))).toEqual([
      { t: 0, value: 0 },
      { t: 120_000, value: 2 },
      { t: 240_000, value: 4 },
      { t: 360_000, value: null },
      { t: 600_000, value: 10 },
      { t: 720_000, value: 12 },
    ]);
  });

  it('leaves an unbroken series and a single point alone', () => {
    expect(withGaps(at([0, 2, 4]))).toEqual(at([0, 2, 4]));
    expect(withGaps(at([5]))).toEqual(at([5]));
  });
});

describe('parseStepSnapshot', () => {
  it('reads replicas and sums duplicate rates', () => {
    const snapshot = parseStepSnapshot(
      [
        { labels: { metric: 'replicas' }, value: { value: 2 } },
        { labels: { metric: 'received', path: 'root.input' }, value: { value: 3 } },
        // The same path under an older label, mid rollout.
        { labels: { metric: 'received', path: 'root.input', label: 'old' }, value: { value: 1 } },
      ],
      [
        { labels: { path: 'root.input', quantile: '0.99' }, value: { value: 10 } },
        // NaN arrives without a value.
        { labels: { path: 'root.input', quantile: '0.5' } },
      ]
    );
    expect(snapshot.replicas).toBe(2);
    expect(snapshot.entries.get('root.input')?.stats).toEqual({ received: 4, p99: 10 });
  });

  it('mixes the percentiles of every replica, weighted by the batches each handled', () => {
    const quantiles = (pod: string, [p50, p90, p99]: number[]): StepSample[] =>
      QUANTILES.map(([quantile], i) => ({
        labels: { path: 'root.pipeline.processors.0', pod, quantile },
        value: { value: [p50, p90, p99][i] },
      }));
    const batches = (pod: string, value: number): StepSample => ({
      labels: { path: 'root.pipeline.processors.0', pod, metric: 'latency_count' },
      value: { value },
    });
    const even = parseStepSnapshot(
      [],
      [...quantiles('a', [10, 20, 30]), ...quantiles('b', [100, 200, 300]), batches('a', 2), batches('b', 2)]
    ).entries.get('root.pipeline.processors.0')?.stats;
    // Not the slowest replica's 100/200/300: half the batches are fast.
    expect(even?.p50).toBeCloseTo(20, 6);
    expect(even?.p90).toBeCloseTo(175, 6);
    const lopsided = parseStepSnapshot(
      [],
      [...quantiles('a', [10, 20, 30]), ...quantiles('b', [100, 200, 300]), batches('a', 99), batches('b', 1)]
    ).entries.get('root.pipeline.processors.0')?.stats;
    expect(lopsided?.p50).toBeCloseTo(10.1, 1);
    expect(lopsided?.p99).toBeGreaterThan(30);
  });

  it('keeps resources apart by label', () => {
    const snapshot = parseStepSnapshot(
      [
        { labels: { metric: 'cache_success', path: 'root.cache_resources', label: 'a' }, value: { value: 1 } },
        { labels: { metric: 'cache_success', path: 'root.cache_resources', label: 'b' }, value: { value: 2 } },
      ],
      []
    );
    expect(snapshot.entries.size).toBe(2);
  });
});

// ── Model ────────────────────────────────────────────────────────────────

describe('buildStepMetricsModel', () => {
  it('reads each step its own numbers, never a same-type sibling’s', () => {
    const { nodes, model } = modelFor(PROBE, PROBE_SERIES);
    const first = model.byNode.get('proc-0');
    const nested = model.byNode.get(nodeIdAt(nodes, '["pipeline","processors",1,"try",0]'));
    // Both are `mapping` processors.
    expect(first?.latency.mean).toBe(7800);
    expect(nested?.latency.mean).toBe(7200);
    expect(first?.rateIn).toBe(50);
  });

  it('takes end-to-end latency from the input and shares from it', () => {
    const { nodes, model } = modelFor(PROBE, PROBE_SERIES, 'p99');
    expect(model.endToEnd.p99).toBe(900_000);
    const branchChild = model.byNode.get(
      nodeIdAt(nodes, '["pipeline","processors",1,"try",2,"branch","processors",0]')
    );
    expect(branchChild?.share).toBeCloseTo(380_000 / 900_000);
    expect(model.byNode.get('input-0')?.share).toBeUndefined();
  });

  it('never marks a container slowest because of a slow step inside it', () => {
    const { nodes, model } = modelFor(PROBE, PROBE_SERIES, 'p99');
    // The try (600 µs) and the branch (400 µs) are slower than anything they hold.
    const branchChildId = nodeIdAt(nodes, '["pipeline","processors",1,"try",2,"branch","processors",0]');
    expect(model.slowestNodeId).toBe(branchChildId);
    expect(model.byNode.get('proc-1')?.container).toBe(true);
    expect(model.byNode.get('proc-1')?.candidate).toBe(false);
    expect(model.byNode.get('proc-1')?.tier).toBe('none');
    expect(model.byNode.get(branchChildId)?.tier).toBe('slowest');
  });

  it('tiers candidates by their latency relative to the slowest', () => {
    const { model } = modelFor(PROBE, PROBE_SERIES, 'p99');
    // 20 µs against 380 µs is 5.3 %.
    expect(model.byNode.get('proc-0')?.tier).toBe('low');
    // The output's 2 µs is under 5 %.
    expect(model.byNode.get('output-0')?.tier).toBe('none');
  });

  it('switches the slowest step with the percentile', () => {
    const series = PROBE_SERIES.map((s) => (s.path === 'root.pipeline.processors.0' ? { ...s, mean: 500_000 } : s));
    const { model } = modelFor(PROBE, series, 'mean');
    expect(model.slowestNodeId).toBe('proc-0');
  });

  it('counts the errors a container holds, including its own', () => {
    const { model } = modelFor(PROBE, PROBE_SERIES);
    // The try reports none itself; its branch's child failed every message.
    expect(model.byNode.get('proc-1')?.errors).toBe(50);
    // A switch counts its own failed checks.
    expect(model.byNode.get('proc-3')?.errors).toBe(50);
    expect(model.byNode.get('proc-0')?.errors).toBe(0);
  });

  it('marks steps with no traffic idle, and keeps them out of the slowest', () => {
    const { nodes, model } = modelFor(PROBE, PROBE_SERIES);
    const idleCase = model.byNode.get(nodeIdAt(nodes, '["pipeline","processors",3,"switch",0,"processors",0]'));
    expect(idleCase?.idle).toBe(true);
    expect(idleCase?.rateIn).toBe(0);
  });
});

describe('buildStepMetricsModel across component kinds', () => {
  it('reads cache resources by label: calls, misses, latency', () => {
    const { nodes, model } = modelFor(PROBE, PROBE_SERIES);
    const cache = nodes.find((n) => n.section === 'resource' && n.kind === 'leaf');
    const m = model.byNode.get(cache?.id ?? '');
    expect(m).toMatchObject({ source: 'own', rateIn: 50, cacheMisses: 0, candidate: false });
    expect(m?.latency.mean).toBe(3400);
    expect(m?.share).toBeUndefined();
  });

  it('reports replicas and the busiest rate', () => {
    const { model } = modelFor(PROBE, PROBE_SERIES, 'p99', 3);
    expect(model.replicas).toBe(3);
    expect(model.maxRate).toBe(50);
  });

  it('reads a workflow branch as its processors in sequence', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - workflow:
        branches:
          b:
            processors:
              - mapping: root = 2
              - mapping: root = 3
output:
  drop: {}
`;
    const { model } = modelFor(
      yaml,
      [
        { path: 'root.input', received: 20, p99: 9_000_000 },
        { path: 'root.pipeline.processors.0', received: 20, sent: 20, p99: 8_000_000 },
        // A workflow branch row is always zero.
        { path: 'root.pipeline.processors.0.workflow.branches.b', received: 0, sent: 0, errors: 0 },
        {
          path: 'root.pipeline.processors.0.workflow.branches.b.processors.0',
          received: 20,
          sent: 10,
          errors: 1,
          p99: 1000,
        },
        {
          path: 'root.pipeline.processors.0.workflow.branches.b.processors.1',
          received: 10,
          sent: 10,
          errors: 2,
          p99: 3000,
        },
      ],
      'p99'
    );
    const branch = model.byNode.get('proc-0-wf-b');
    expect(branch).toMatchObject({ source: 'chain', rateIn: 20, rateOut: 10, errors: 3, container: true });
    // Connect doesn't time the branch: its steps' latencies join as independent ones, in sequence.
    expect(branch?.estimated).toEqual({ level: 'percentiles', causes: ['steps'] });
    expect(branch?.latency.p99).toBeCloseTo(joinQuantiles([{ p99: 1000 }, { p99: 3000 }], 'sum').p99 ?? 0);
    expect(stepCardSummary(branch, 'latency', 'p99').primary).toMatch(ESTIMATE_MARK);
    expect(model.byNode.get('proc-0')).toMatchObject({ container: true, candidate: false });
    expect(model.unplaced).toEqual([]);
  });

  it('lists steps drawn past the nesting limit under the leaf that holds them', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - try:
        - try:
            - try:
                - try:
                    - mapping: root = 2
output:
  drop: {}
`;
    const deep = 'root.pipeline.processors.0.try.0.try.0.try.0';
    const { model, nodes } = modelFor(yaml, [
      { path: deep, received: 5, sent: 5, p99: 10_000 },
      { path: `${deep}.try.0`, received: 5, sent: 5, p99: 9000 },
    ]);
    const leafId = nodeIdAt(nodes, '["pipeline","processors",0,"try",0,"try",0,"try",0]');
    const leaf = model.byNode.get(leafId);
    expect(leaf).toMatchObject({ container: true, candidate: false, nested: 1 });
    expect(leaf?.hidden.map((e) => e.path)).toEqual([`${deep}.try.0`]);
  });

  it('shows a resource shared by several components as shared, not as one step', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - resource: enrich
    - resource: enrich
output:
  drop: {}
processor_resources:
  - label: enrich
    mapping: root = this
`;
    const { model } = modelFor(yaml, [
      { path: 'root.input', received: 10, p99: 100_000 },
      { path: 'root.processor_resources', label: 'enrich', received: 20, sent: 20, p99: 5000 },
    ]);
    expect(model.byNode.get('proc-0')).toMatchObject({ source: 'shared', candidate: false });
    const resource = [...model.byNode.values()].find((m) => m.binding.role === 'resource');
    expect(resource).toMatchObject({ source: 'own', rateIn: 20 });
  });
});

describe('buildStepMetricsModel wrappers', () => {
  const WRAPPERS = `
input:
  broker:
    inputs:
      - generate: { mapping: root = 1 }
      - generate: { mapping: root = 2 }
output:
  fallback:
    - http_client: { url: http://a }
    - drop: {}
`;
  const WRAPPER_SERIES: Series[] = [
    { path: 'root.input.broker.inputs.0', received: 30, mean: 1_000_000, p99: 2_000_000 },
    { path: 'root.input.broker.inputs.1', received: 10, mean: 3_000_000, p99: 5_000_000 },
    // A member's own processors are not members.
    { path: 'root.input.broker.inputs.1.processors.0', received: 10, sent: 10 },
    { path: 'root.output.fallback.0', sent: 35, errors: 5, mean: 40_000_000, p99: 90_000_000 },
    { path: 'root.output.fallback.1', sent: 5, mean: 100, p99: 200 },
  ];

  it('sums the members of a wrapper input that reports nothing itself', () => {
    const { model } = modelFor(WRAPPERS, WRAPPER_SERIES);
    const broker = model.byNode.get('input-broker');
    expect(broker).toMatchObject({ source: 'members', rateIn: 40, nested: 2 });
    // Each message comes from one input: the top 1% of all 40/s is the slower input's top 4%.
    expect(broker?.latency.p99).toBeCloseTo((5_000_000 * 0.96) / 0.99);
    expect(broker?.latency.mean).toBeCloseTo((30 * 1_000_000 + 10 * 3_000_000) / 40);
    expect(broker?.combine).toBe('mixture');
    expect(model.endToEnd.p99).toBe(broker?.latency.p99);
    // The member's processor isn't drawn; it is listed under the member it belongs to.
    expect(model.byNode.get('input-broker-1')?.hidden.map((e) => e.path)).toEqual([
      'root.input.broker.inputs.1.processors.0',
    ]);
  });

  it('reads a member input as its own end-to-end latency, with no share', () => {
    const { model } = modelFor(WRAPPERS, WRAPPER_SERIES);
    const member = model.byNode.get('input-broker-0');
    expect(member?.share).toBeUndefined();
    expect(stepCardSummary(member, 'latency', 'p99')).toMatchObject({
      primary: '2.00 ms end to end',
      secondary: '30/s',
      tint: 'none',
    });
  });

  it('sums the members of a wrapper output, and lets a member be the slowest step', () => {
    const { model } = modelFor(WRAPPERS, WRAPPER_SERIES);
    const fallback = model.byNode.get('output-fallback');
    expect(fallback).toMatchObject({ source: 'members', rateOut: 40, errors: 5, container: true, candidate: false });
    // Its first output fails some writes, and Connect doesn't time those before the batch moves on.
    expect(fallback?.estimated).toEqual({ level: 'all', causes: ['retries'] });
    expect(model.byNode.get('output-fallback-0')).toMatchObject({ candidate: true, tier: 'slowest' });
  });

  const FAN_OUT = `
input:
  generate: { mapping: root = 1 }
output:
  switch:
    cases:
      - check: this.failed
        output:
          drop: {}
      - output:
          broker:
            outputs:
              - drop: {}
              - drop: {}
      - output:
          broker:
            pattern: round_robin
            outputs:
              - drop: {}
              - drop: {}
`;
  const FAN_OUT_SERIES: Series[] = [
    { path: 'root.output.switch.cases.0.output', sent: 3 },
    { path: 'root.output.switch.cases.1.output.broker.outputs.0', sent: 27, errors: 27 },
    { path: 'root.output.switch.cases.1.output.broker.outputs.1', sent: 27, errors: 27 },
    { path: 'root.output.switch.cases.2.output.broker.outputs.0', sent: 5 },
    { path: 'root.output.switch.cases.2.output.broker.outputs.1', sent: 5 },
  ];

  it('counts a message a fan-out broker writes to each of its outputs once', () => {
    const { model } = modelFor(FAN_OUT, FAN_OUT_SERIES);
    const fanOut = model.byNode.get('output-switch-1');
    expect(fanOut).toMatchObject({ rateOut: 27, errors: 54, fanOutCounted: true });
    expect(stepCardSummary(fanOut, 'errors', 'p99').secondary).toBe('100% of msgs');
    expect(model.byNode.get('output-switch-2')).toMatchObject({ rateOut: 10 });
    expect(model.byNode.get('output-switch-2')?.fanOutCounted).toBeUndefined();
    expect(model.byNode.get('output-switch')).toMatchObject({ rateOut: 40, fanOutCounted: true });
  });
});

// A switch on `this.a` with a default, or (`defaultless`) without one.
const switchYaml = ({ defaultless = false, fallthrough = false } = {}) => `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - switch:
        - check: this.a
${fallthrough ? '          fallthrough: true\n' : ''}          processors:
            - mapping: root.a = true
${
  defaultless
    ? ''
    : `        - processors:
            - mapping: root.b = true
`
}output:
  drop: {}
`;

const SWITCH_PATH = 'root.pipeline.processors.0';

// 30/s in: 20/s run case 1, 4/s the default (if any), 6/s fail a check; case 1's step errs once a second.
const switchSeries = (defaultless = false): Series[] => [
  { path: 'root.input', received: 30 },
  { path: SWITCH_PATH, received: 30, sent: 30, errors: 6 },
  { path: `${SWITCH_PATH}.switch.0.processors.0`, received: 20, sent: 20, errors: 1 },
  ...(defaultless ? [] : [{ path: `${SWITCH_PATH}.switch.1.processors.0`, received: 4, sent: 4, errors: 0 }]),
];

const routesOf = (yaml: string, series: Series[]) => {
  const { nodes, model } = modelFor(yaml, series);
  const id = metricsAt(model, SWITCH_PATH)?.nodeId ?? '';
  return switchRoutes(id, nodes, model)?.map(({ label, rate, share, derived }) => ({ label, rate, share, derived }));
};

describe('switchRoutes', () => {
  it('accounts for every message: each case, then the failed checks that ran none', () => {
    expect(routesOf(switchYaml(), switchSeries())).toEqual([
      { label: 'this.a', rate: 20, share: 20 / 30, derived: undefined },
      { label: 'Default', rate: 4, share: 4 / 30, derived: undefined },
      { label: 'Check failed, ran no case', rate: 6, share: 6 / 30, derived: undefined },
    ]);
  });

  it('adds the messages no case took on a switch without a default', () => {
    const routes = routesOf(switchYaml({ defaultless: true }), switchSeries(true));
    expect(routes?.map((r) => [r.label, r.rate])).toEqual([
      ['this.a', 20],
      ['Matched no case', 4],
      ['Check failed, ran no case', 6],
    ]);
  });

  it('leaves out what no case took when a case falls through into the next', () => {
    const routes = routesOf(switchYaml({ defaultless: true, fallthrough: true }), switchSeries(true));
    expect(routes?.map((r) => r.label)).toEqual(['this.a', 'Check failed, ran no case']);
  });

  it('works out a case whose first step is a shared resource from the rest', () => {
    // Two users, so the resource's numbers are neither one's own.
    const yaml = switchYaml()
      .replace('            - mapping: root.a = true', '            - resource: norm\n            - resource: norm')
      .concat(`
processor_resources:
  - label: norm
    mapping: root = this
`);
    const series = switchSeries().filter((s) => !s.path.endsWith('switch.0.processors.0'));
    expect(routesOf(yaml, [...series, { path: 'root.processor_resources', label: 'norm', received: 99 }])?.[0]).toEqual(
      {
        label: 'this.a',
        rate: 20,
        share: 20 / 30,
        derived: true,
      }
    );
  });

  it('is only for processor switches', () => {
    const { nodes, model } = modelFor(switchYaml(), switchSeries());
    const caseStep = metricsAt(model, `${SWITCH_PATH}.switch.0.processors.0`)?.nodeId ?? '';
    expect(switchRoutes(caseStep, nodes, model)).toBeUndefined();
  });
});

describe('switchBypass', () => {
  it('draws the failed checks past the cases, and nothing while every check passes', () => {
    const failing = modelFor(switchYaml(), switchSeries()).model;
    const id = metricsAt(failing, SWITCH_PATH)?.nodeId ?? '';
    expect(switchBypass(id, failing)?.label).toBe('check failed · 6/s');
    const passing = modelFor(
      switchYaml(),
      switchSeries().map((s) => (s.path === SWITCH_PATH ? { ...s, errors: 0 } : s))
    ).model;
    expect(switchBypass(id, passing)).toBeUndefined();
  });
});

describe('buildStepMetricsModel fallback tiers', () => {
  const ELEVEN_TIERS = `
input:
  generate: { mapping: root = 1 }
output:
  fallback:
${Array.from({ length: 11 }, () => '    - drop: {}').join('\n')}
`;
  // Tier `failing` errors; every tier writes.
  const tiers = (failing: number): Series[] => [
    { path: 'root.input', received: 10, p99: 1_000_000 },
    ...Array.from({ length: 11 }, (_, i) => ({
      path: `root.output.fallback.${i}`,
      sent: 1,
      errors: i === failing ? 1 : 0,
      mean: 100,
      p99: 200,
    })),
  ];

  it('reads tier 10 as the last resort, after tier 9', () => {
    // The last tier failing moves nothing on, so nothing went untimed.
    expect(modelFor(ELEVEN_TIERS, tiers(10)).model.byNode.get('output-fallback')?.estimated).toBeUndefined();
    expect(modelFor(ELEVEN_TIERS, tiers(9)).model.byNode.get('output-fallback')?.estimated).toEqual({
      level: 'all',
      causes: ['retries'],
    });
  });
});

describe('buildStepMetricsModel broker patterns', () => {
  const PATTERNS = `
input:
  generate: { mapping: root = 1 }
output:
  switch:
    cases:
      - check: this.a
        output:
          broker:
            outputs:
              - drop: {}
              - broker:
                  pattern: round_robin
                  outputs:
                    - drop: {}
                    - drop: {}
      - check: this.b
        output:
          broker:
            pattern: fan_out_sequential_fail_fast
            copies: 2
            outputs:
              - drop: {}
              - drop: {}
      - output:
          broker:
            pattern: fan_out_fail_fast
            copies: 3
            outputs:
              - drop: {}
`;
  const MS = 1_000_000;
  const PATTERN_SERIES: Series[] = [
    { path: 'root.output.switch.cases.0.output.broker.outputs.0', sent: 20, mean: 5 * MS, p99: 10 * MS },
    {
      path: 'root.output.switch.cases.0.output.broker.outputs.1.broker.outputs.0',
      sent: 10,
      mean: MS,
      p50: MS,
      p90: 2 * MS,
      p99: 3 * MS,
    },
    {
      path: 'root.output.switch.cases.0.output.broker.outputs.1.broker.outputs.1',
      sent: 10,
      mean: 30 * MS,
      p50: 30 * MS,
      p90: 40 * MS,
      p99: 50 * MS,
    },
    // Each message written once to each of two copies.
    { path: 'root.output.switch.cases.1.output.broker.outputs.0', sent: 16, mean: MS, p99: 2 * MS },
    { path: 'root.output.switch.cases.1.output.broker.outputs.1', sent: 16, mean: 3 * MS, p99: 4 * MS },
    { path: 'root.output.switch.cases.2.output.broker.outputs.0', sent: 15, mean: 7 * MS, p99: 9 * MS },
  ];

  it('combines member latency by how a broker writes', () => {
    const { model } = modelFor(PATTERNS, PATTERN_SERIES);
    // Round robin: each message goes to one member, so their distributions mix.
    const roundRobin = model.byNode.get('output-switch-0-1');
    expect(roundRobin).toMatchObject({ rateOut: 20, combine: 'mixture' });
    expect(roundRobin?.latency.p99).toBeCloseTo(48.89 * MS, -4);
    expect(roundRobin?.latency.mean).toBeCloseTo(15.5 * MS);
    expect(roundRobin?.estimated).toBeUndefined();
    // Fan out: written at once, so it waits for the slower of two independent writes.
    const fanOut = model.byNode.get('output-switch-0');
    expect(fanOut).toMatchObject({ rateOut: 20, combine: 'parallel', estimated: { level: 'all', causes: ['writes'] } });
    expect(fanOut?.latency.p99).toBeCloseTo(roundRobin?.latency.p99 ?? 0, -4);
    // The leaf write often outlasts a fast round-robin write, so waiting for both costs more on average.
    expect(fanOut?.latency.mean).toBeGreaterThan(roundRobin?.latency.mean ?? 0);
  });

  it('adds up the writes of a sequential fan-out, copies included, and counts each message once', () => {
    const { model } = modelFor(PATTERNS, PATTERN_SERIES);
    const sequential = model.byNode.get('output-switch-1');
    expect(sequential).toMatchObject({ rateOut: 8, combine: 'sequential', fanOutCounted: true });
    // Every batch is written to both outputs, twice over: four writes in a row.
    const writes = [{ p99: 2 * MS }, { p99: 4 * MS }];
    expect(sequential?.latency.p99).toBeCloseTo(joinQuantiles([...writes, ...writes], 'sum').p99 ?? 0, -3);
    expect(sequential?.latency.mean).toBe(2 * (1 + 3) * MS);
    expect(sequential?.estimated).toEqual({ level: 'percentiles', causes: ['writes'] });
    // The switch sends each message down one case: 20 + 8 + 5.
    expect(model.byNode.get('output-switch')).toMatchObject({ rateOut: 33, combine: 'mixture' });
  });

  it('waits for the slowest copy of a fail-fast fan-out', () => {
    const { model } = modelFor(PATTERNS, PATTERN_SERIES);
    // Three copies of one output: the slowest of three writes.
    const thrice = model.byNode.get('output-switch-2');
    expect(thrice).toMatchObject({ rateOut: 5, fanOutCounted: true });
    const writes = Array.from({ length: 3 }, () => ({ p99: 9 * MS }));
    expect(thrice?.latency.p99).toBeCloseTo(joinQuantiles(writes, 'max').p99 ?? 0, -3);
    expect(thrice?.latency.p99).toBeGreaterThan(9 * MS);
  });
});

describe('buildStepMetricsModel replicas in sequence', () => {
  const CHAIN = `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - workflow:
        branches:
          b:
            processors:
              - mapping: root = 2
              - mapping: root = 3
output:
  drop: {}
`;
  const MS = 1_000_000;
  const SLOW = { p50: 10 * MS, p90: 11 * MS, p99: 12 * MS };
  const FAST = { p50: MS, p90: 1.1 * MS, p99: 1.2 * MS };
  const step = (index: number) => `root.pipeline.processors.0.workflow.branches.b.processors.${index}`;
  // Replica a is slow at both steps and handles 60% of batches; replica b is fast at both.
  const latency: StepSample[] = [0, 1].flatMap((index) =>
    (
      [
        ['a', SLOW, 6],
        ['b', FAST, 4],
      ] as const
    ).flatMap(([pod, quantiles, count]) => [
      { labels: { path: step(index), pod, metric: 'latency_count' }, value: { value: count } },
      ...QUANTILES.map(([quantile, key]) => ({
        labels: { path: step(index), pod, quantile },
        value: { value: quantiles[key] },
      })),
    ])
  );

  it('adds up the steps a batch meets on its own replica', () => {
    const { nodes } = parsePipelineFlowTree(CHAIN);
    const rates = [0, 1].map((index) => ({ labels: { path: step(index), metric: 'received' }, value: { value: 10 } }));
    const model = buildStepMetricsModel(bindStepMetrics(CHAIN, nodes), parseStepSnapshot(rates, latency), 'p50');
    const branch = model.byNode.get('proc-0-wf-b');
    // Batches on replica a meet two slow steps: the median batch takes about 20 ms. Mixing the
    // replicas first would pair slow with fast steps and put the median near 11 ms.
    expect(branch?.latency.p50).toBeGreaterThan(18 * MS);
    expect(branch?.latency.p99).toBeLessThan(2 * SLOW.p99);
  });
});

describe('buildStepMetricsModel output intake', () => {
  const yamlFor = (cases: string) => `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - mapping: root = this
output:
  switch:
    cases:${cases}
`;
  const OVERLAPPING = yamlFor(`
      - check: this.a
        continue: true
        output: { drop: {} }
      - output: { drop: {} }`);
  const EXCLUSIVE = yamlFor(`
      - check: this.a
        output: { drop: {} }
      - check: this.b
        output: { drop: {} }`);
  const feed: Series[] = [
    { path: 'root.input', received: 30 },
    { path: 'root.pipeline.processors.0', received: 30, sent: 30 },
  ];

  it('takes in what the step before it sends, and writes a message once per case that continues', () => {
    const { model } = modelFor(OVERLAPPING, [
      ...feed,
      { path: 'root.output.switch.cases.0.output', sent: 12, p99: 1000 },
      { path: 'root.output.switch.cases.1.output', sent: 30, p99: 2000 },
    ]);
    const output = model.byNode.get('output-switch');
    expect(output).toMatchObject({ rateIn: 30, rateOut: 42, estimated: { level: 'all', causes: ['cases'] } });
    expect(flowChange(output as StepMetrics)).toMatchObject({ kind: 'split' });
    expect(stepCardSummary(output, 'throughput', 'p99')).toMatchObject({
      primary: '30/s in',
      secondary: '42/s written',
      chip: '×1.4 split',
    });
  });

  it('shows what a switch drops when no case matches', () => {
    const { model } = modelFor(EXCLUSIVE, [
      ...feed,
      { path: 'root.output.switch.cases.0.output', sent: 12 },
      { path: 'root.output.switch.cases.1.output', sent: 9 },
    ]);
    const output = model.byNode.get('output-switch');
    expect(output).toMatchObject({ rateIn: 30, rateOut: 21 });
    expect(output?.estimated).toBeUndefined();
    expect(stepCardSummary(output, 'throughput', 'p99').chip).toBe('30% dropped');
  });
});

const bindingAt = (yaml: string, path: string) =>
  [...bindStepMetrics(yaml, parsePipelineFlowTree(yaml).nodes).values()].find((b) => b.path === path);

const metricsAt = (model: ReturnType<typeof modelFor>['model'], path: string) =>
  [...model.byNode.values()].find((m) => m.binding.path === path);

const SHARE_RULE =
  'A share is the step’s own time over end to end, never split with steps that nest or run at once, so shares needn’t add up to 100%.';

const workflowYaml = (order: string) => `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - workflow:${order}
        branches:
          a: { processors: [ { mapping: root = this } ] }
          b: { processors: [ { mapping: root = this } ] }
          c: { processors: [ { mapping: root = this } ] }
output:
  drop: {}
`;

const brokerYaml = (pattern: string) => `
input:
  generate: { mapping: root = 1 }
output:
  broker:${pattern}
    outputs:
      - label: primary
        drop: {}
      - drop: {}
      - drop: {}
`;

describe('steps that run at the same time (PRD Q2)', () => {
  const branch = (name: string) => `root.pipeline.processors.0.workflow.branches.${name}`;

  it('names the branches in the same workflow tier, and none for a branch alone in its tier', () => {
    const yaml = workflowYaml('\n        order: [ [ a, b ], [ c ] ]');
    expect(bindingAt(yaml, branch('a'))?.alongside).toEqual({ self: 'a', names: ['b'], when: 'always' });
    expect(bindingAt(yaml, branch('c'))?.alongside).toBeUndefined();
  });

  it('says branches Connect orders by their mappings run together unless one needs another', () => {
    expect(bindingAt(workflowYaml(''), branch('b'))?.alongside).toEqual({
      self: 'b',
      names: ['a', 'c'],
      when: 'unlessDependent',
    });
  });

  it('names the other writes of a fan-out broker, numbering outputs of the same type', () => {
    expect(bindingAt(brokerYaml(''), 'root.output.broker.outputs.0')?.alongside).toEqual({
      self: 'primary',
      names: ['drop #2', 'drop #3'],
      when: 'always',
    });
    expect(
      bindingAt(brokerYaml('\n    pattern: fan_out_fail_fast'), 'root.output.broker.outputs.1')?.alongside
    ).toEqual({ self: 'drop #2', names: ['primary', 'drop #3'], when: 'always' });
  });

  it('names no siblings for brokers that write one output at a time', () => {
    for (const pattern of ['round_robin', 'greedy', 'fan_out_sequential']) {
      expect(
        bindingAt(brokerYaml(`\n    pattern: ${pattern}`), 'root.output.broker.outputs.0')?.alongside
      ).toBeUndefined();
    }
  });

  it('names the switch cases a continue case shares messages with', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
output:
  switch:
    cases:
      - check: 'true'
        continue: true
        output: { label: audit, drop: {} }
      - check: this.a
        output: { label: primary, drop: {} }
      - output: { drop: {} }
`;
    const at = (i: number) => bindingAt(yaml, `root.output.switch.cases.${i}.output`)?.alongside;
    expect(at(0)).toEqual({ self: 'audit', names: ['primary', 'drop'], when: 'whenMatched' });
    expect(at(1)).toEqual({ self: 'primary', names: ['audit'], when: 'whenMatched' });
    expect(at(2)).toEqual({ self: 'drop', names: ['audit'], when: 'whenMatched' });
  });
});

describe('shares that overlap (PRD Q2)', () => {
  it('places each step inside the innermost container whose share includes it', () => {
    const { model } = modelFor(PROBE, PROBE_SERIES);
    const guarded = metricsAt(model, 'root.pipeline.processors.1');
    expect(metricsAt(model, 'root.pipeline.processors.1.try.0')?.within).toBe(guarded?.nodeId);
    expect(metricsAt(model, 'root.pipeline.processors.1.try.2.branch.processors.0')?.within).toBe(
      metricsAt(model, 'root.pipeline.processors.1.try.2')?.nodeId
    );
    expect(metricsAt(model, 'root.pipeline.processors.0')?.within).toBeUndefined();
  });

  it('says which container a step is part of, and keeps every share whole', () => {
    const { model } = modelFor(PROBE, PROBE_SERIES);
    const inTry = metricsAt(model, 'root.pipeline.processors.1.try.0') as StepMetrics;
    const inBranch = metricsAt(model, 'root.pipeline.processors.1.try.2.branch.processors.0') as StepMetrics;
    expect(shareOverlapNotes(inTry, model)).toEqual([
      'Part of guarded’s ≈ 67%, which includes this step’s time.',
      SHARE_RULE,
    ]);
    expect(shareOverlapNotes(inBranch, model)[0]).toBe('Part of the branch’s ≈ 44%, which includes this step’s time.');
    expect(shareOverlapNotes(metricsAt(model, 'root.pipeline.processors.0') as StepMetrics, model)).toEqual([
      SHARE_RULE,
    ]);
    expect(shareOverlapNotes(metricsAt(model, 'root.input') as StepMetrics, model)).toEqual([]);
  });

  it('says which workflow branches run at the same time, with their own full shares', () => {
    const { model } = modelFor(workflowYaml('\n        order: [ [ a, b ], [ c ] ]'), [
      { path: 'root.input', received: 10, p99: 1_000_000 },
      { path: 'root.pipeline.processors.0', received: 10, sent: 10, p99: 500_000 },
      { path: 'root.pipeline.processors.0.workflow.branches.a.processors.0', received: 10, sent: 10, p99: 300_000 },
      { path: 'root.pipeline.processors.0.workflow.branches.b.processors.0', received: 10, sent: 10, p99: 400_000 },
      { path: 'root.pipeline.processors.0.workflow.branches.c.processors.0', received: 10, sent: 10, p99: 100_000 },
    ]);
    const a = metricsAt(model, 'root.pipeline.processors.0.workflow.branches.a') as StepMetrics;
    expect(a.share).toBeCloseTo(0.3);
    expect(shareOverlapNotes(a, model)).toEqual([
      'Part of the workflow’s ≈ 50%, which includes this step’s time.',
      'Runs at the same time as b, so their shares overlap: only the slowest adds to end to end.',
      SHARE_RULE,
    ]);
    const inA = metricsAt(model, 'root.pipeline.processors.0.workflow.branches.a.processors.0') as StepMetrics;
    expect(shareOverlapNotes(inA, model)[0]).toBe('Part of branch a’s ≈ 30%, which includes this step’s time.');
    // A branch selects its workflow, so the workflow says which of its branches run together.
    expect(shareOverlapNotes(metricsAt(model, 'root.pipeline.processors.0') as StepMetrics, model)).toEqual([
      'Inside it, a and b run at the same time, so their shares overlap: only the slowest adds to its time.',
      SHARE_RULE,
    ]);
  });

  it('says which switch cases write a message at the same time, once per pair of cases', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
output:
  switch:
    cases:
      - continue: true
        output: { label: x, drop: {} }
      - continue: true
        output: { label: y, drop: {} }
      - output: { label: z, drop: {} }
`;
    const { model } = modelFor(yaml, [
      { path: 'root.input', received: 10, p99: 1_000_000 },
      { path: 'root.output.switch.cases.0.output', label: 'x', sent: 10, p99: 1000 },
      { path: 'root.output.switch.cases.1.output', label: 'y', sent: 10, p99: 2000 },
      { path: 'root.output.switch.cases.2.output', label: 'z', sent: 10, p99: 3000 },
    ]);
    expect(shareOverlapNotes(metricsAt(model, 'root.output') as StepMetrics, model)).toEqual([
      'Inside it, x writes at the same time as y and z for messages that match more than one case, so their shares can overlap.',
      'Inside it, y writes at the same time as x and z for messages that match more than one case, so their shares can overlap.',
      SHARE_RULE,
    ]);
    expect(shareOverlapNotes(metricsAt(model, 'root.output.switch.cases.2.output') as StepMetrics, model)[1]).toBe(
      'Writes at the same time as x and y for messages that match more than one case, so their shares can overlap.'
    );
  });
});

describe('buildStepMetricsModel weighting by reach', () => {
  const RARE_STEP = `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - switch:
        - check: this.miss
          processors:
            - sleep: { duration: 30ms }
    - sleep: { duration: 12ms }
output:
  drop: {}
`;
  const RARE_STEP_SERIES: Series[] = [
    { path: 'root.input', received: 50, p50: 13_000_000, p99: 44_000_000 },
    { path: 'root.pipeline.processors.0', received: 50, sent: 50, p50: 10_000, p99: 33_000_000 },
    {
      path: 'root.pipeline.processors.0.switch.0.processors.0',
      received: 0.75,
      sent: 0.75,
      p50: 31_000_000,
      p99: 33_000_000,
    },
    { path: 'root.pipeline.processors.1', received: 50, sent: 50, p50: 13_000_000, p99: 15_000_000 },
    { path: 'root.output', sent: 50, p50: 500, p99: 1600 },
  ];

  it('weighs a step by the share of messages it handles', () => {
    const p99 = modelFor(RARE_STEP, RARE_STEP_SERIES, 'p99');
    const rare = nodeIdAt(p99.nodes, '["pipeline","processors",0,"switch",0,"processors",0]');
    // 1.5% of messages: past the p99's 1% tail, so it counts in full there.
    expect(p99.model.slowestNodeId).toBe(rare);
    const p50 = modelFor(RARE_STEP, RARE_STEP_SERIES, 'p50').model;
    expect(p50.slowestNodeId).toBe('proc-1');
    expect(p50.byNode.get(rare)?.share).toBeCloseTo((31_000_000 * (0.015 / 0.5)) / 13_000_000);
    expect(stepCardSummary(p50.byNode.get(rare), 'latency', 'p50').chip).toBe('1.5% of msgs');
    expect(modelFor(RARE_STEP, RARE_STEP_SERIES, 'mean').model.byNode.get(rare)?.reach).toBeCloseTo(0.015);
  });

  it('flags no slowest step when even the slowest is a negligible part of the end to end', () => {
    const yaml = 'input:\n  generate: { mapping: root = 1 }\noutput:\n  drop: {}\n';
    const { model } = modelFor(yaml, [
      { path: 'root.input', received: 10, p99: 79_000 },
      { path: 'root.output', sent: 10, p99: 1200 },
    ]);
    expect(model.slowestNodeId).toBeUndefined();
    expect(model.byNode.get('output-0')).toMatchObject({ tier: 'none', share: 1200 / 79_000 });
  });
});

// ── Edges and throughput ─────────────────────────────────────────────────

describe('edges', () => {
  it('carries what the target takes in, or what the source sends into a join', () => {
    const { model } = modelFor(PROBE, PROBE_SERIES);
    expect(edgeRate('input-0', 'proc-0', model)).toBe(50);
    expect(edgeRate('proc-3-merge', 'output-0', model)).toBe(50);
    expect(edgeRate('proc-3', 'proc-3-merge', model)).toBe(50);
  });

  it('gives each broker member its own share into the hub', () => {
    const yaml = `
input:
  broker:
    inputs:
      - generate: { mapping: root = 1 }
      - generate: { mapping: root = 2 }
output:
  drop: {}
`;
    const { model } = modelFor(yaml, [
      { path: 'root.input.broker.inputs.0', received: 30 },
      { path: 'root.input.broker.inputs.1', received: 10 },
    ]);
    expect(edgeRate('input-broker-1', 'input-broker', model)).toBe(10);
  });

  it('scales width by log rate between a floor and a ceiling', () => {
    expect(edgeWidth(undefined, 100)).toBe(1.5);
    expect(edgeWidth(0, 100)).toBe(1.5);
    expect(edgeWidth(100, 100)).toBe(7);
    const mid = edgeWidth(10, 100);
    expect(mid).toBeGreaterThan(1.5);
    expect(mid).toBeLessThan(7);
  });

  it('flags processors that drop or split messages', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - mapping: root = deleted()
    - unarchive: { format: json_array }
    - mapping: root = this
output:
  drop: {}
`;
    const { model } = modelFor(yaml, [
      { path: 'root.pipeline.processors.0', received: 100, sent: 40 },
      { path: 'root.pipeline.processors.1', received: 40, sent: 120 },
      { path: 'root.pipeline.processors.2', received: 120, sent: 119.5 },
    ]);
    const change = (id: string) => {
      const m = model.byNode.get(id);
      return m ? flowChange(m) : undefined;
    };
    expect(change('proc-0')).toEqual({ kind: 'drop', ratio: 0.4 });
    expect(change('proc-1')).toEqual({ kind: 'split', ratio: 3 });
    expect(change('proc-2')).toBeUndefined();
  });
});

// ── Window ───────────────────────────────────────────────────────────────

describe('stepWindow', () => {
  const MIN = 60_000;
  it('uses the selected range when the config is older', () => {
    expect(stepWindow(15 * MIN, 1_000_000_000, 1_000_000_000 - 60 * MIN)).toEqual({ seconds: 900, clamped: false });
    expect(stepWindow(15 * MIN, 1_000_000_000)).toEqual({ seconds: 900, clamped: false });
  });

  it('starts at the last config update, in 30 s steps', () => {
    expect(stepWindow(15 * MIN, 1_000_000_000, 1_000_000_000 - 5 * MIN - 17_000)).toEqual({
      seconds: 300,
      clamped: true,
    });
    expect(stepWindow(15 * MIN, 1_000_000_000, 1_000_000_000 + 5000)).toEqual({ seconds: 0, clamped: true });
  });
});

// ── Formatting ───────────────────────────────────────────────────────────

describe('formatting', () => {
  it('formats rates', () => {
    expect(formatRate(undefined)).toBe('—');
    expect(formatRate(0)).toBe('0/s');
    expect(formatRate(0.004)).toBe('<0.01/s');
    expect(formatRate(0.532)).toBe('0.53/s');
    expect(formatRate(4.24)).toBe('4.2/s');
    expect(formatRate(212.4)).toBe('212/s');
    expect(formatRate(1180)).toBe('1,180/s');
    expect(formatRate(1_234_567)).toBe('1.2M/s');
  });

  it('formats latencies from nanoseconds', () => {
    expect(formatLatency(undefined)).toBe('—');
    expect(formatLatency(850)).toBe('850 ns');
    expect(formatLatency(4917)).toBe('4.9 µs');
    expect(formatLatency(300_000)).toBe('300 µs');
    expect(formatLatency(4_254_000)).toBe('4.25 ms');
    expect(formatLatency(186_400_000)).toBe('186 ms');
    expect(formatLatency(1_250_000_000)).toBe('1.25 s');
  });

  it('formats shares and windows', () => {
    expect(formatShare(0.876)).toBe('≈ 88%');
    expect(formatShare(0.004)).toBe('< 1%');
    expect(formatWindow(90)).toBe('90 s');
    expect(formatWindow(900)).toBe('15 min');
    expect(formatWindow(43_200)).toBe('12 h');
  });
});

// ── Card summaries ───────────────────────────────────────────────────────

const probe = (percentile: StepPercentile = 'p99') => modelFor(PROBE, PROBE_SERIES, percentile);
const BRANCH_CHILD = '["pipeline","processors",1,"try",2,"branch","processors",0]';

describe('stepCardSummary', () => {
  it('reads the input as end-to-end latency', () => {
    const { model } = probe();
    expect(stepCardSummary(model.byNode.get('input-0'), 'latency', 'p99')).toMatchObject({
      primary: '900 µs end to end',
      secondary: '50/s',
      tint: 'none',
    });
  });

  it('gives a step its latency and share, and the slowest its tint', () => {
    const { nodes, model } = probe();
    const summary = stepCardSummary(model.byNode.get(nodeIdAt(nodes, BRANCH_CHILD)), 'latency', 'p99');
    expect(summary).toMatchObject({ primary: '380 µs · 42%', tint: 'slowest' });
    // Edge widths carry the rate, so only the description says it.
    expect(summary.secondary).toBeUndefined();
    expect(summary.description).toContain('p99 latency 380 µs per batch');
    expect(summary.description).toContain('50/s in');
  });

  it('says how many steps a container holds only in its description, and never tints it', () => {
    const { model } = probe();
    const summary = stepCardSummary(model.byNode.get('proc-1'), 'latency', 'p99');
    expect(summary).toMatchObject({ tint: 'none' });
    expect(summary.chip).toBeUndefined();
    expect(summary.description).toContain('includes the 4 steps it holds');
  });

  it('says a step without traffic has none', () => {
    const { nodes, model } = probe();
    const idle = model.byNode.get(nodeIdAt(nodes, '["pipeline","processors",3,"switch",0,"processors",0]'));
    expect(stepCardSummary(idle, 'latency', 'p99')).toMatchObject({ primary: 'No traffic', tone: 'muted' });
  });

  it('shows the rates of a step that reports no latency, such as a rate limit', () => {
    const yaml = `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - rate_limit: { resource: per_second }
output:
  drop: {}
rate_limit_resources:
  - label: per_second
    local: { count: 30, interval: 1s }
`;
    const limit: Series = { path: 'root.rate_limit_resources', label: 'per_second', received: 44, rate_limited: 14 };
    const { nodes, model } = modelFor(yaml, [limit]);
    const node = nodes.find((n) => n.section === 'resource' && n.kind === 'leaf');
    expect(stepCardSummary(model.byNode.get(node?.id ?? ''), 'latency', 'p99')).toMatchObject({
      primary: '44/s checks',
      secondary: '14/s throttled',
    });
  });

  it('shows what each kind of step moves in throughput mode', () => {
    const { nodes, model } = probe();
    const cache = nodes.find((n) => n.section === 'resource' && n.kind === 'leaf');
    const summary = (id: string) => stepCardSummary(model.byNode.get(id), 'throughput', 'p99');
    expect(summary(cache?.id ?? '')).toMatchObject({ primary: '50/s calls', secondary: '0/s misses' });
    expect(summary('input-0')).toMatchObject({ primary: '50/s read' });
    expect(summary('output-0')).toMatchObject({ primary: '50/s written' });
    expect(summary('proc-0')).toMatchObject({ primary: '50/s in', secondary: '50/s out' });
    expect(summary('proc-0').chip).toBeUndefined();
  });

  it('marks a processor that drops or splits messages', () => {
    const series = PROBE_SERIES.map((s) => {
      if (s.path === 'root.pipeline.processors.0') {
        return { ...s, sent: 20 };
      }
      return s.path === 'root.pipeline.processors.2' ? { ...s, sent: 150 } : s;
    });
    const { model } = modelFor(PROBE, series);
    expect(stepCardSummary(model.byNode.get('proc-0'), 'throughput', 'p99').chip).toBe('60% dropped');
    expect(stepCardSummary(model.byNode.get('proc-2'), 'throughput', 'p99').chip).toBe('×3.0 split');
  });

  it('shows errors per second and their share of messages in errors mode', () => {
    const { model } = probe();
    expect(stepCardSummary(model.byNode.get('proc-3'), 'errors', 'p99')).toMatchObject({
      primary: '50/s errors',
      secondary: '100% of msgs',
      tone: 'error',
      tint: 'error',
    });
    expect(stepCardSummary(model.byNode.get('proc-0'), 'errors', 'p99')).toMatchObject({ primary: 'No errors' });
    expect(stepCardSummary(model.byNode.get('input-0'), 'errors', 'p99').primary).toBe('No connection errors');
  });

  it('follows the percentile', () => {
    const { model } = probe('mean');
    expect(stepCardSummary(model.byNode.get('proc-0'), 'latency', 'mean').primary).toBe('7.8 µs · 3%');
  });

  it('says when a step has no data, and when a reference runs a shared resource', () => {
    expect(stepCardSummary(undefined, 'latency', 'p99')).toMatchObject({ primary: 'No data', tone: 'muted' });
    const yaml = `
input:
  generate: { mapping: root = 1 }
pipeline:
  processors:
    - resource: enrich
    - resource: enrich
output:
  drop: {}
processor_resources:
  - label: enrich
    mapping: root = this
`;
    const { model } = modelFor(yaml, [{ path: 'root.processor_resources', label: 'enrich', received: 20, sent: 20 }]);
    expect(stepCardSummary(model.byNode.get('proc-0'), 'latency', 'p99')).toMatchObject({
      primary: 'Shared resource',
      secondary: '2 uses',
    });
  });
});
