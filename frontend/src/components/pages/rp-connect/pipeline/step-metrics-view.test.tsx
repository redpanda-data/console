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

import { create } from '@bufbuild/protobuf';
import { timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { afterEach, beforeEach, describe, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import type { ComponentList } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import {
  DataPointSchema,
  type ExecuteInstantQueryRequest,
  type ExecuteInstantQueryResponse,
  ExecuteInstantQueryResponseSchema,
  type ExecuteRangeQueryRequest,
  ExecuteRangeQueryResponseSchema,
  InstantResultSchema,
  ListQueriesResponseSchema,
  QueryMetadataSchema,
  type TimeSeries,
  TimeSeriesSchema,
} from 'protogen/redpanda/api/dataplane/v1alpha3/observability_pb';
import {
  executeInstantQuery,
  executeRangeQuery,
  listQueries,
} from 'protogen/redpanda/api/dataplane/v1alpha3/observability-ObservabilityService_connectquery';
import { type ReactNode, useState } from 'react';
import { render, screen, waitFor, within } from 'test-utils';

import { useCanvasViewPrefs } from './canvas-view-prefs';
import type { CanvasStepMetrics } from './pipeline-flow-canvas';
import { stepLink } from './step-link';
import { type StepMetricsSource, StepMetricsToolbar } from './step-metrics-panel';
import { PipelineEditorProvider } from './use-pipeline-editor-store';
import { DEFAULT_STEP_METRICS_SETTINGS, type StepMetricsState } from './use-step-metrics';
import { VisualEditorPanel } from './visual-editor-panel';
import type { StepBinding } from '../utils/step-metrics';

const DETAILS_RE = /Details/;
const ERRORS_TAB_RE = /^Errors/;

// React Flow can't measure under Happy DOM: list each card's metrics footer and offer node selection.
function MockPipelineFlowCanvas(props: {
  stepMetrics?: CanvasStepMetrics;
  onSelectNode?: (id: string, target: unknown) => void;
}) {
  return (
    <div data-testid="flow-canvas">
      {[...(props.stepMetrics?.cards ?? [])].map(([id, card]) => (
        <div data-slowest={card.slowest ? 'yes' : 'no'} data-testid={`card-${id}`} key={id}>
          {card.primary}
          {card.secondary ? ` | ${card.secondary}` : ''}
        </div>
      ))}
      {[...(props.stepMetrics?.logs ?? [])].map(([id, group]) => (
        <div data-testid={`logs-${id}`} key={id}>
          {group.errors}
        </div>
      ))}
      {props.stepMetrics?.legend ? <div data-testid="legend">{props.stepMetrics.legend}</div> : null}
      <button onClick={() => props.onSelectNode?.('proc-1', { kind: 'processor', index: 1 })} type="button">
        select-proc1
      </button>
    </div>
  );
}

rs.mock('./pipeline-flow-canvas', () => ({
  PipelineFlowCanvas: MockPipelineFlowCanvas,
}));

function MockYamlEditor(props: { value?: string }) {
  return <textarea data-testid="node-yaml" readOnly value={props.value || ''} />;
}

rs.mock('components/ui/yaml/yaml-editor', () => ({
  ...rs.requireActual<typeof import('components/ui/yaml/yaml-editor')>('components/ui/yaml/yaml-editor'),
  YamlEditor: MockYamlEditor,
}));

rs.mock('react-query/api/secret', () => ({
  useListSecretsQuery: () => ({ data: { secrets: [] } }),
}));

// recharts ResponsiveContainer needs measured dimensions.
function ResponsiveContainerStub({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}

rs.mock('recharts', () => ({
  ...rs.requireActual<typeof import('recharts')>('recharts'),
  ResponsiveContainer: ResponsiveContainerStub,
}));

const YAML = `input:
  generate:
    mapping: root = {}
pipeline:
  processors:
    - mapping: root = this
    - label: enrich
      mapping: root.n = 1
output:
  drop: {}
`;

const NOW = new Date(2026, 11, 14, 12, 0, 0).getTime();

const STEP_QUERIES = ['connect_step_rates', 'connect_step_latency', 'connect_step_series'];

type Row = { path: string; label?: string; received?: number; sent?: number; errors?: number; p99?: number };

const ROWS: Row[] = [
  { path: 'root.input', received: 50, p99: 900_000 },
  { path: 'root.pipeline.processors.0', received: 50, sent: 50, errors: 0, p99: 20_000 },
  { path: 'root.pipeline.processors.1', label: 'enrich', received: 50, sent: 50, errors: 5, p99: 380_000 },
  { path: 'root.output', sent: 50, errors: 0, p99: 2000 },
];

const sample = (labels: Record<string, string>, value: number) =>
  create(InstantResultSchema, { name: 'default', labels, value: create(DataPointSchema, { value }) });

const seriesLabels = (row: Row) => ({ path: row.path, ...(row.label ? { label: row.label } : {}) });

function instantResults(request: ExecuteInstantQueryRequest) {
  if (request.queryName === 'connect_step_latency') {
    return ROWS.flatMap((row) =>
      row.p99 === undefined ? [] : [sample({ ...seriesLabels(row), quantile: '0.99' }, row.p99)]
    );
  }
  const rates = ROWS.flatMap((row) =>
    (['received', 'sent', 'errors'] as const).flatMap((metric) => {
      const value = row[metric];
      return value === undefined ? [] : [sample({ ...seriesLabels(row), metric }, value)];
    })
  );
  return [sample({ metric: 'replicas' }, 2), ...rates];
}

// One point a minute, the last a minute before now.
const seriesOf = (labels: Record<string, string>, values: number[]) =>
  create(TimeSeriesSchema, {
    name: 'default',
    labels,
    values: values.map((value, i) =>
      create(DataPointSchema, { timestamp: timestampFromMs(NOW - (values.length - i) * 60_000), value })
    ),
  });

const P99_SERIES = [seriesOf({ metric: 'latency', quantile: '0.99' }, [300_000, 300_001, 300_002])];

function buildTransport(queryNames: string[], catalogError?: Code, series: TimeSeries[] = P99_SERIES) {
  const instant = rs.fn(
    (request: ExecuteInstantQueryRequest): ExecuteInstantQueryResponse | Promise<ExecuteInstantQueryResponse> =>
      create(ExecuteInstantQueryResponseSchema, { results: instantResults(request) })
  );
  const range = rs.fn((_request: ExecuteRangeQueryRequest) =>
    create(ExecuteRangeQueryResponseSchema, { results: series })
  );
  const transport = createRouterTransport(({ rpc }) => {
    rpc(listQueries, () => {
      if (catalogError !== undefined) {
        throw new ConnectError('catalog failed', catalogError);
      }
      return create(ListQueriesResponseSchema, {
        queries: queryNames.map((name) => create(QueryMetadataSchema, { name, tags: { category: 'pipeline-steps' } })),
      });
    });
    rpc(executeInstantQuery, instant);
    rpc(executeRangeQuery, range);
  });
  return { transport, instant, range };
}

const deployed = (updatedMsAgo = 60 * 60 * 1000): StepMetricsSource['pipeline'] => ({
  id: 'd0abcdefghijklmnopqr',
  updateTime: timestampFromMs(NOW - updatedMsAgo),
});

function renderView({
  queryNames = STEP_QUERIES,
  source = { pipeline: deployed() },
  onNavigateToYaml = rs.fn(),
  catalogError,
  series,
}: {
  queryNames?: string[];
  source?: StepMetricsSource;
  onNavigateToYaml?: () => void;
  catalogError?: Code;
  series?: TimeSeries[];
} = {}) {
  const { transport, instant, range } = buildTransport(queryNames, catalogError, series);
  render(
    <PipelineEditorProvider>
      <VisualEditorPanel
        componentList={{} as ComponentList}
        components={[]}
        mode="view"
        onNavigateToYaml={onNavigateToYaml}
        onYamlChange={rs.fn()}
        stepMetrics={source}
        yamlContent={YAML}
      />
    </PipelineEditorProvider>,
    { transport }
  );
  return { instant, range, onNavigateToYaml };
}

async function openMetrics() {
  await userEvent.setup().click(await screen.findByRole('tab', { name: 'Metrics' }));
  return screen.findByTestId('step-metrics-detail');
}

// Selects proc-1 and returns its metrics section.
async function selectEnrich(user: ReturnType<typeof userEvent.setup>) {
  renderView();
  await screen.findByText('900 µs end to end | 50/s');
  await user.click(screen.getByText('select-proc1'));
  return openMetrics();
}

describe('per-step metrics on the Visual tab', () => {
  beforeEach(() => {
    rs.setSystemTime(NOW);
    useCanvasViewPrefs.setState({ metricsDetailsOpen: false });
  });

  afterEach(() => {
    rs.useRealTimers();
  });

  test('shows each step its own numbers, the end-to-end latency on the input, and the slowest step', async () => {
    const { instant } = renderView();
    expect(await screen.findByText('900 µs end to end | 50/s')).toHaveAttribute('data-testid', 'card-input-0');
    expect(screen.getByTestId('card-proc-0')).toHaveTextContent('20 µs · 2%');
    expect(screen.getByTestId('card-proc-1')).toHaveTextContent('380 µs · 42%');
    expect(screen.getByTestId('card-proc-1')).toHaveAttribute('data-slowest', 'yes');
    expect(screen.getByTestId('card-proc-0')).toHaveAttribute('data-slowest', 'no');
    expect(screen.getByTestId('step-metrics-status')).toHaveTextContent('All 2 replicas');
    // Both queries are scoped to the pipeline over the default 15 minutes.
    expect(instant.mock.calls[0]?.[0].params?.filters).toEqual({ pipeline_id: 'd0abcdefghijklmnopqr', window: '900s' });
  });

  test('switches every card to errors, including the step that fails', async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText('900 µs end to end | 50/s');
    await user.click(screen.getByRole('tab', { name: 'Errors' }));
    expect(screen.getByTestId('card-proc-1')).toHaveTextContent('5/s errors | 10% of msgs');
    expect(screen.getByTestId('card-proc-0')).toHaveTextContent('No errors');
    expect(screen.getByTestId('card-proc-1')).toHaveAttribute('data-slowest', 'no');
  });

  describe('the selected step', () => {
    test('leads with its rates, errors, chosen latency and share', async () => {
      const detail = await selectEnrich(userEvent.setup());
      expect(within(detail).getByTestId('step-metrics-share')).toHaveTextContent('≈ 42%');
      expect(within(detail).getByText('p99').nextSibling).toHaveTextContent('380 µs');
      // Where it sits and the rest wait behind Details.
      expect(within(detail).queryByTestId('step-metrics-path')).not.toBeInTheDocument();
      expect(within(detail).queryByText('Replicas')).not.toBeInTheDocument();
    });

    test('shows its path, label and replicas under Details', async () => {
      const user = userEvent.setup();
      const detail = await selectEnrich(user);
      await user.click(within(detail).getByRole('button', { name: DETAILS_RE }));
      expect(within(detail).getByTestId('step-metrics-path')).toHaveTextContent(
        'root.pipeline.processors.1 · label enrich'
      );
      expect(within(detail).getByText('Replicas').nextSibling).toHaveTextContent('2');
      expect(
        within(detail).getByText(
          'A share is the step’s own time over end to end, never split with steps that nest or run at once, so shares needn’t add up to 100%.'
        )
      ).toBeInTheDocument();
    });

    test('opens configuration first without an empty log tab or a trend request', async () => {
      const user = userEvent.setup();
      const { range } = renderView();
      await screen.findByText('900 µs end to end | 50/s');
      await user.click(screen.getByText('select-proc1'));
      expect(await screen.findByTestId('node-config-view')).toBeInTheDocument();
      const tabs = within(screen.getByRole('tablist', { name: 'Node details' }));
      expect(tabs.getByRole('tab', { name: 'Configuration' })).toHaveAttribute('aria-selected', 'true');
      expect(tabs.getAllByRole('tab')).toHaveLength(2);
      expect(range).not.toHaveBeenCalled();
    });
  });

  test('charts the selected step by its own path and label, and opens it in YAML', async () => {
    const user = userEvent.setup();
    const { onNavigateToYaml, range } = renderView({
      source: { pipeline: deployed(), initialStep: { path: 'root.pipeline.processors.1', label: 'enrich' } },
    });
    await openMetrics();
    await waitFor(() => expect(range).toHaveBeenCalled());
    expect(range.mock.calls[0]?.[0]).toMatchObject({
      params: { filters: { path: 'root.pipeline.processors.1', label: 'enrich' } },
    });
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'View in YAML' }));
    expect(onNavigateToYaml).toHaveBeenCalled();
  });

  test('links to a step by path and label', () => {
    const binding = { path: 'root.pipeline.processors.1', label: 'enrich' } as StepBinding;
    const link = new URL(stepLink(binding, 'https://cloud.example/pipelines/p1?serverless=true&stepLabel=old'));
    expect(Object.fromEntries(link.searchParams)).toEqual({
      serverless: 'true',
      view: 'visual',
      step: 'root.pipeline.processors.1',
      stepLabel: 'enrich',
    });
    const unlabelled = new URL(stepLink({ path: 'root.output' } as StepBinding, link.toString()));
    expect(unlabelled.searchParams.get('stepLabel')).toBeNull();
  });

  test('selects the step a shared link points at', async () => {
    renderView({
      source: { pipeline: deployed(), initialStep: { path: 'root.pipeline.processors.1', label: 'enrich' } },
    });
    await openMetrics();
    expect(await screen.findByTestId('step-metrics-share')).toHaveTextContent('≈ 42%');
  });

  test('waits for two minutes of data after a config update', async () => {
    const { instant } = renderView({ source: { pipeline: deployed(30_000) } });
    expect(await screen.findByTestId('step-metrics-status')).toHaveTextContent('Collecting data');
    expect(screen.getByTestId('card-proc-0')).toHaveTextContent('Collecting data…');
    expect(instant).not.toHaveBeenCalled();
  });

  test('stays out of the way on a cluster without the per-step queries', async () => {
    renderView({ queryNames: ['connect_pipeline_input_received'] });
    await waitFor(() => expect(screen.getByTestId('flow-canvas')).toBeInTheDocument());
    // Let the catalog answer before checking that nothing appeared.
    await waitFor(() => expect(screen.queryByTestId('step-metrics-toolbar')).not.toBeInTheDocument());
    expect(screen.queryByTestId('card-proc-0')).not.toBeInTheDocument();
  });
});

const enrichLine = (message: string, level = 'ERROR') => ({
  time: NOW - 60_000,
  level,
  message,
  path: 'root.pipeline.processors.1',
  label: 'enrich',
});

const LINKED_PIPELINE = deployed();

// The Visual tab with a link that a button moves to another step, as the Errors tab does.
function Relinking() {
  const [step, setStep] = useState<{ path: string; label?: string }>({
    path: 'root.pipeline.processors.1',
    label: 'enrich',
  });
  return (
    <PipelineEditorProvider>
      <button onClick={() => setStep({ path: 'root.pipeline.processors.0' })} type="button">
        relink
      </button>
      <VisualEditorPanel
        componentList={{} as ComponentList}
        components={[]}
        mode="view"
        onYamlChange={rs.fn()}
        stepMetrics={{ pipeline: LINKED_PIPELINE, initialStep: step }}
        yamlContent={YAML}
      />
    </PipelineEditorProvider>
  );
}

describe('logged errors and links on the Visual tab', () => {
  beforeEach(() => {
    rs.setSystemTime(NOW);
    useCanvasViewPrefs.setState({ metricsDetailsOpen: false });
    return () => {
      rs.useRealTimers();
    };
  });

  test('opens grouped logs only on request and keeps configuration in reach', async () => {
    const line = enrichLine('cannot multiply types null');
    const { range } = renderView({
      source: {
        pipeline: deployed(),
        records: [line, line],
        initialStep: { path: 'root.pipeline.processors.1', label: 'enrich' },
      },
    });
    const tab = await screen.findByRole('tab', { name: 'Errors 2' });
    expect(screen.queryByTestId('step-logs-section')).not.toBeInTheDocument();
    await userEvent.setup().click(tab);
    expect(range).not.toHaveBeenCalled();
    expect(screen.getByTestId('logs-proc-1')).toHaveTextContent('2');
    expect(screen.queryByTestId('logs-proc-0')).not.toBeInTheDocument();
    expect(screen.getByTestId('step-logs-section')).toHaveTextContent('cannot multiply types null');
    expect(screen.getAllByTestId('step-error-message')).toHaveLength(1);
  });

  test('shows warnings without labeling them as errors', async () => {
    renderView({
      source: {
        pipeline: deployed(),
        records: [enrichLine('retrying', 'WARN')],
        initialStep: { path: 'root.pipeline.processors.1', label: 'enrich' },
      },
    });
    const tabs = within(await screen.findByRole('tablist', { name: 'Node details' }));
    expect(tabs.queryByRole('tab', { name: ERRORS_TAB_RE })).not.toBeInTheDocument();
    await userEvent.setup().click(tabs.getByRole('tab', { name: 'Warnings 1' }));
    expect(screen.getByTestId('step-logs-section')).toHaveTextContent('retrying');
  });

  test('returns to configuration if a refresh removes the selected log tab', async () => {
    const source = { pipeline: LINKED_PIPELINE, initialStep: { path: 'root.pipeline.processors.1', label: 'enrich' } };
    const panel = (records: ReturnType<typeof enrichLine>[]) => (
      <PipelineEditorProvider>
        <VisualEditorPanel
          componentList={{} as ComponentList}
          components={[]}
          mode="view"
          onYamlChange={rs.fn()}
          stepMetrics={{ ...source, records }}
          yamlContent={YAML}
        />
      </PipelineEditorProvider>
    );
    const { rerender } = render(panel([enrichLine('retry failed')]), {
      transport: buildTransport(STEP_QUERIES).transport,
    });
    await userEvent.setup().click(await screen.findByRole('tab', { name: 'Errors 1' }));
    expect(screen.getByTestId('step-logs-section')).toBeInTheDocument();
    rerender(panel([]));
    expect(await screen.findByTestId('node-config-view')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Configuration' })).toHaveAttribute('aria-selected', 'true');
  });

  test('selects a step linked later too', async () => {
    const user = userEvent.setup();
    render(<Relinking />, { transport: buildTransport(STEP_QUERIES).transport });
    await openMetrics();
    expect(await screen.findByTestId('step-metrics-share')).toHaveTextContent('≈ 42%');
    await user.click(screen.getByRole('button', { name: 'relink' }));
    await screen.findByTestId('node-config-view');
    await openMetrics();
    await waitFor(() => expect(screen.getByTestId('step-metrics-share')).toHaveTextContent('≈ 2%'));
  });
});

describe('per-step metrics as the clock moves', () => {
  beforeEach(() => {
    rs.useFakeTimers({ shouldAdvanceTime: true });
    rs.setSystemTime(NOW);
    return () => {
      rs.useRealTimers();
    };
  });

  test('keeps the numbers up while a window that grows since a config update loads', async () => {
    const { instant } = renderView({ source: { pipeline: deployed(5 * 60 * 1000) } });
    expect(await screen.findByText('900 µs end to end | 50/s')).toBeInTheDocument();
    // The longer window never answers, so only the kept numbers can show.
    instant.mockImplementation(
      () =>
        new Promise<never>(() => {
          // Never settles.
        })
    );
    await rs.advanceTimersByTimeAsync(30_000);
    await waitFor(() =>
      expect(instant.mock.calls.at(-1)?.[0]).toMatchObject({ params: { filters: { window: '330s' } } })
    );
    expect(screen.getByText('900 µs end to end | 50/s')).toBeInTheDocument();
    expect(screen.getByTestId('step-metrics-status')).not.toHaveTextContent('Loading');
  });

  test('slides the trend’s start with the clock', async () => {
    const { range } = renderView({
      source: { pipeline: deployed(), initialStep: { path: 'root.pipeline.processors.1', label: 'enrich' } },
    });
    const startOf = (call?: [ExecuteRangeQueryRequest]) =>
      call?.[0].params?.start ? timestampMs(call[0].params.start) : 0;
    await openMetrics();
    await waitFor(() => expect(range).toHaveBeenCalled());
    const first = startOf(range.mock.calls[0]);
    expect(first).toBe(NOW - 15 * 60_000);
    await rs.advanceTimersByTimeAsync(60_000);
    await waitFor(() => expect(startOf(range.mock.calls.at(-1))).toBe(first + 60_000));
  });
});

describe('the selected step’s trend', () => {
  const enrich = { path: 'root.pipeline.processors.1', label: 'enrich' };

  beforeEach(() => {
    rs.setSystemTime(NOW);
  });

  afterEach(() => {
    rs.useRealTimers();
  });

  test('renders the snapshot without requesting a missing trend query', async () => {
    const { range } = renderView({
      queryNames: ['connect_step_rates', 'connect_step_latency'],
      source: { pipeline: deployed(), initialStep: enrich },
    });
    await openMetrics();
    expect(await screen.findByTestId('step-metrics-share')).toBeInTheDocument();
    expect(screen.queryByTestId('step-metrics-trend')).not.toBeInTheDocument();
    expect(range).not.toHaveBeenCalled();
  });

  test('keeps the trend start after a mid-minute config update', async () => {
    const age = 5 * 60_000 + 40_000;
    const { range } = renderView({ source: { pipeline: deployed(age), initialStep: enrich } });
    await openMetrics();
    await waitFor(() => expect(range).toHaveBeenCalled());
    const start = range.mock.calls[0]?.[0].params?.start;
    expect(start && timestampMs(start)).toBe(NOW - age);
  });

  test('gives its peak for scale', async () => {
    renderView({ source: { pipeline: deployed(), initialStep: enrich } });
    await openMetrics();
    expect(await screen.findByTestId('step-metrics-trend-peak')).toHaveTextContent('Peak 300 µs');
  });

  test('says so when nothing passed through the step', async () => {
    renderView({
      source: { pipeline: deployed(), initialStep: enrich },
      series: [...P99_SERIES, seriesOf({ metric: 'received' }, [0, 0, 0])],
    });
    await openMetrics();
    expect(await screen.findByText('No messages in the last 15 min.')).toBeInTheDocument();
    expect(screen.queryByTestId('step-metrics-trend-peak')).not.toBeInTheDocument();
  });
});

describe('per-step metrics when the catalog fails', () => {
  beforeEach(() => {
    rs.setSystemTime(NOW);
  });

  afterEach(() => {
    rs.useRealTimers();
  });

  test('says so, with a refresh, when the failure may pass', async () => {
    renderView({ catalogError: Code.Unavailable });
    expect(await screen.findByTestId('step-metrics-status')).toHaveTextContent('Could not load metrics');
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.getByTestId('card-proc-0')).toBeInTheDocument();
  });

  test('stays out of the way where observability is not served', async () => {
    renderView({ catalogError: Code.Unimplemented });
    await waitFor(() => expect(screen.getByTestId('flow-canvas')).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByTestId('step-metrics-toolbar')).not.toBeInTheDocument());
    expect(screen.queryByTestId('card-proc-0')).not.toBeInTheDocument();
  });
});

describe('the metrics toolbar’s status', () => {
  beforeEach(() => {
    rs.useFakeTimers();
    rs.setSystemTime(NOW);
    return () => {
      rs.useRealTimers();
    };
  });

  const stateOf = (overrides: Partial<StepMetricsState>): StepMetricsState => ({
    status: 'ready',
    hasSeries: true,
    bindings: new Map(),
    window: { seconds: 900, clamped: false },
    updatedAt: NOW,
    isFetching: false,
    refresh: rs.fn(),
    ...overrides,
  });
  const renderToolbar = (state: StepMetricsState) =>
    render(<StepMetricsToolbar onSettingsChange={rs.fn()} settings={DEFAULT_STEP_METRICS_SETTINGS} state={state} />);

  test('leaves when the numbers were read to the refresh button’s tooltip', () => {
    renderToolbar(stateOf({}));
    // Still announced, only not shown.
    expect(screen.getByTestId('step-metrics-status')).toHaveTextContent('Updated just now');
    expect(screen.getByTestId('step-metrics-status')).toHaveClass('sr-only');
  });

  test('shows a notice', () => {
    renderToolbar(stateOf({ status: 'error' }));
    expect(screen.getByTestId('step-metrics-status')).toHaveTextContent('Could not load metrics');
    expect(screen.getByTestId('step-metrics-status')).not.toHaveClass('sr-only');
  });
});
