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

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, rs } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { type EdgeProps, Position, ReactFlowProvider, useStoreApi } from '@xyflow/react';
import { useEffect } from 'react';
import { render, screen, waitFor, within } from 'test-utils';

import { useCanvasViewPrefs } from './canvas-view-prefs';
import { PipelineFlowCanvas, PipelineMiniMap } from './pipeline-flow-canvas';
import { MAX_REGION_PIECE_PX } from './pipeline-flow-geometry';
import { flowEdgeTypes } from './pipeline-flow-renderers';
import type { CardStepMetrics } from './step-metrics-card';
import { compareCodeUnits } from '../../../../utils/string';

// The merge/join node's tooltip title; matched loosely so wording tweaks don't break the test.
const JOIN_NAME_RE = /branches reconverge/i;

// React Flow needs ResizeObserver + measurable container dimensions to mount nodes in Happy DOM.
class ResizeObserverMock {
  observe() {}
  disconnect() {}
  unobserve() {}
}

let originalClientWidth: PropertyDescriptor | undefined;
let originalClientHeight: PropertyDescriptor | undefined;

beforeAll(() => {
  rs.stubGlobal('ResizeObserver', ResizeObserverMock);
  originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 800 });
});

afterAll(() => {
  rs.unstubAllGlobals();
  if (originalClientWidth) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
  }
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
  }
});

// Exercises every control-flow construct: broker (fan-in), branch, switch (with a default and an
// errored() error lane), and try/catch.
const CONTROL_FLOW_YAML = `input:
  broker:
    inputs:
      - kafka_franz: { topics: [in_a] }
      - kafka_franz: { topics: [in_b] }
pipeline:
  processors:
    - branch:
        request_map: 'root = this.user'
        processors:
          - http: { url: http://enrich }
        result_map: 'root.enriched = this'
    - switch:
        - check: this.region == "us"
          processors: [{ mapping: 'root = this' }]
        - check: errored()
          processors: [{ log: { message: dropped } }]
        - processors: [{ mapping: 'root.region = "other"' }]
    - try:
        - mapping: 'root = this'
    - catch:
        - log: { message: oops }
output:
  drop: {}`;

// Valid pipeline with no output — the canvas renders an output placeholder card.
const NO_OUTPUT_YAML = `input:
  generate:
    mapping: 'root = {}'`;
const ADD_OUTPUT_RE = /add output/i;
const YAML_TAB_HINT_RE = /fix the YAML in the YAML tab/i;
const NO_OUTPUT_NOTE_RE = /no output configured/i;
const STALE_LAYOUT_RE = /showing the last valid layout/i;

// An input card's stop row: its visible text, then what it does.
const STOP_BUTTON_RE = /stop condition for generate$/;

// The minimap svg's accessible name.
const OVERVIEW_LABEL_RE = /pipeline overview/i;

// A complete valid pipeline used as the last-good baseline for the resilient-parse test.
const VALID_PIPELINE_YAML = `input:
  generate:
    mapping: 'root = {}'
output:
  drop: {}`;

// A pipeline whose single switch fans out to `caseCount` cases.
function tallSwitchYaml(caseCount: number): string {
  const cases = Array.from(
    { length: caseCount },
    (_, i) => `      - check: this.x == ${i}\n        processors:\n          - mapping: 'root.y = ${i}'`
  ).join('\n');
  return `input:\n  generate:\n    mapping: 'root = {}'\npipeline:\n  processors:\n    - switch:\n${cases}\noutput:\n  drop: {}`;
}

// Fill pieces render into React Flow's viewport portal, tagged data-region-fill (the border is a
// single SVG path, excluded here).
function regionFillPieces(container: HTMLElement): HTMLElement[] {
  const portal = container.querySelector('.react-flow__viewport-portal');
  return portal ? Array.from(portal.querySelectorAll<HTMLElement>('[data-region-fill]')) : [];
}

describe('the PipelineFlowCanvas — placeholder cards', () => {
  it('renders a non-interactive "No output configured" note in read-only mode', async () => {
    // No edit callbacks → viewer mode; a disabled "Add output" would read as broken permissions.
    render(<PipelineFlowCanvas configYaml={NO_OUTPUT_YAML} />);
    expect(await screen.findByText('No output configured')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ADD_OUTPUT_RE })).not.toBeInTheDocument();
  });

  it('renders an enabled "Add output" button in edit mode', async () => {
    render(<PipelineFlowCanvas configYaml={NO_OUTPUT_YAML} onAddConnector={rs.fn()} />);
    expect(await screen.findByRole('button', { name: ADD_OUTPUT_RE })).toBeEnabled();
  });
});

const METRICS_PIPELINE = `input:
  generate:
    mapping: 'root = {}'
pipeline:
  processors:
    - mapping: root = this
output:
  drop: {}`;

const metricsCard = (primary: string, extra: Partial<CardStepMetrics> = {}): CardStepMetrics => ({
  primary,
  tone: 'default',
  tint: 'none',
  description: `${primary} described`,
  ...extra,
});

// Reports each element only once, so nothing re-measures a node after a rebuild: its handle bounds
// have to survive on their own.
class MeasureOnceResizeObserver {
  private readonly seen = new WeakSet<Element>();
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    if (!this.seen.has(target)) {
      this.seen.add(target);
      const size = [{ inlineSize: 200, blockSize: 80 }];
      const entry = { target, contentRect: target.getBoundingClientRect(), borderBoxSize: size, contentBoxSize: size };
      queueMicrotask(() => this.callback([entry as unknown as ResizeObserverEntry], this as unknown as ResizeObserver));
    }
  }
  unobserve() {}
  disconnect() {}
}

describe('the PipelineFlowCanvas — measured nodes', () => {
  const restoreSizes: (() => void)[] = [];
  beforeEach(() => {
    rs.stubGlobal('ResizeObserver', MeasureOnceResizeObserver);
    for (const [prop, size] of [
      ['offsetWidth', 200],
      ['offsetHeight', 80],
    ] as const) {
      const spy = rs.spyOn(HTMLElement.prototype, prop, 'get').mockReturnValue(size);
      restoreSizes.push(() => spy.mockRestore());
    }
  });
  afterEach(() => {
    for (const restore of restoreSizes.splice(0)) {
      restore();
    }
    rs.stubGlobal('ResizeObserver', ResizeObserverMock);
  });

  it('widens each edge by the messages per second it carries', async () => {
    const { container } = render(
      <PipelineFlowCanvas
        configYaml={METRICS_PIPELINE}
        stepMetrics={{
          cards: new Map([['proc-0', metricsCard('380 µs')]]),
          edgeWidth: (source) => (source === 'input-0' ? 6.5 : 2),
        }}
      />
    );
    await waitFor(() => {
      const widths = [...container.querySelectorAll<SVGPathElement>('.react-flow__edge-path')].map((path) =>
        Number.parseFloat(path.style.strokeWidth)
      );
      expect(widths).toEqual(expect.arrayContaining([6.5, 2]));
    });
  });

  it('keeps its edges when a re-render rebuilds the node objects', async () => {
    const { container, rerender } = render(<PipelineFlowCanvas configYaml={VALID_PIPELINE_YAML} />);
    await waitFor(() => expect(container.querySelectorAll('.react-flow__edge')).toHaveLength(1));

    // Selection re-decorates every node into a new object; no new measurement follows.
    rerender(<PipelineFlowCanvas configYaml={VALID_PIPELINE_YAML} selectedNodeId="input-0" />);
    await waitFor(() => expect(container.querySelector('.ring-primary')).not.toBeNull());
    expect(container.querySelectorAll('.react-flow__edge')).toHaveLength(1);
  });
});

describe('the PipelineFlowCanvas — deprecated components', () => {
  it('badges a deprecated node, with the warning as its tooltip', async () => {
    const user = userEvent.setup();
    render(
      <PipelineFlowCanvas
        configYaml={VALID_PIPELINE_YAML}
        deprecationsByNode={new Map([['input-0', ['generate is deprecated. Use the redpanda input instead.']]])}
      />
    );

    const badge = await screen.findByText('Deprecated');
    await user.hover(badge);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'generate is deprecated. Use the redpanda input instead.'
    );
  });
});

describe('the PipelineFlowCanvas — invalid YAML from the start', () => {
  it('shows a persistent (non-dismissible) banner pointing at the YAML tab', async () => {
    // Unparseable from the first render: no last-good graph to fall back to, so the banner must
    // stay up (no close button).
    const { container } = render(<PipelineFlowCanvas configYaml={'input: [unclosed'} />);
    expect(await screen.findByText(YAML_TAB_HINT_RE)).toBeInTheDocument();
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });
});

describe('the PipelineFlowCanvas — resilient parse', () => {
  it('holds the last valid layout (flagged stale) when an edit leaves valid YAML that no longer describes a pipeline', async () => {
    const { rerender } = render(<PipelineFlowCanvas configYaml={VALID_PIPELINE_YAML} />);
    // Baseline: a real pipeline renders (input generate → drop output), not the empty placeholders.
    expect(await screen.findByText('generate')).toBeInTheDocument();
    expect(screen.queryByText(NO_OUTPUT_NOTE_RE)).not.toBeInTheDocument();

    // One bad edit: still valid YAML, but the input/output/pipeline sections are gone. The canvas
    // must NOT collapse to `input: none` placeholders — it holds the last valid layout and flags it.
    rerender(<PipelineFlowCanvas configYaml={'renamed_root:\n  generate: {}'} />);
    expect(await screen.findByText(STALE_LAYOUT_RE)).toBeInTheDocument();
    expect(screen.getByText('generate')).toBeInTheDocument();
    expect(screen.queryByText(NO_OUTPUT_NOTE_RE)).not.toBeInTheDocument();
  });

  it('does not flag a valid but still-incomplete pipeline as stale while authoring from blank', async () => {
    const { rerender } = render(<PipelineFlowCanvas configYaml={''} />);
    // `input:` is valid YAML, just not yet a pipeline — a blank start has no real layout to fall back
    // to, so this must render as the empty state, NOT a false "last valid layout" banner.
    rerender(<PipelineFlowCanvas configYaml={'input:'} />);
    expect(await screen.findByText(NO_OUTPUT_NOTE_RE)).toBeInTheDocument();
    expect(screen.queryByText(STALE_LAYOUT_RE)).not.toBeInTheDocument();
  });
});

describe('the PipelineFlowCanvas — control-flow render', () => {
  it('renders the Dagre split → merge DAG without crashing', async () => {
    render(<PipelineFlowCanvas configYaml={CONTROL_FLOW_YAML} />);

    // A processor inside the branch body renders as a node.
    expect(await screen.findByText('http')).toBeInTheDocument();

    // Control-flow processors render as compact split markers (not growing containers).
    expect(screen.getAllByText('switch').length).toBeGreaterThan(0);
    expect(screen.getAllByText('branch').length).toBeGreaterThan(0);
    // The construct name can also appear as a faint scope-region label, so allow more than one match.
    expect(screen.getAllByText('catch').length).toBeGreaterThan(0);

    // Each marker carries a descriptor of what it encloses: the switch counts its 3 cases; catch
    // labels its error role.
    expect(screen.getByText('3 cases')).toBeInTheDocument();
    expect(screen.getByText('on error')).toBeInTheDocument();

    // Branches reconverge at explicit join nodes (branch + switch + try/catch).
    expect(screen.getAllByRole('img', { name: JOIN_NAME_RE }).length).toBeGreaterThan(0);
    // Edge labels (the case conditions) render via EdgeLabelRenderer, which Happy DOM doesn't lay out;
    // asserted in the parser unit test instead.
  });

  // A switch fanning out to many cases makes its scope region very tall; a single fill div that tall
  // exceeds the browser's max paintable size and silently stops painting. Fix: stacked, size-capped
  // pieces so the background always renders.
  it('caps every scope-region fill piece so a tall area still renders its background', async () => {
    const { container } = render(<PipelineFlowCanvas configYaml={tallSwitchYaml(60)} />);
    // The switch marker also surfaces as a faint scope-region label, so there are several matches.
    await screen.findAllByText('switch');

    const pieces = regionFillPieces(container);
    const heights = pieces.map((el) => Number.parseFloat(el.style.height));

    expect(pieces.length).toBeGreaterThan(0);
    // No piece exceeds the cap — this is what keeps the fill paintable.
    for (const h of heights) {
      expect(h).toBeLessThanOrEqual(MAX_REGION_PIECE_PX);
    }
    // Split into several stacked pieces — proof the capping engaged (a single giant div would be one).
    expect(pieces.length).toBeGreaterThan(3);
  });
});

// Drives the RF store directly so the test controls pane size and transform without RF measuring Happy DOM.
function SetFlowState({
  transform,
  width,
  height,
}: {
  transform: [number, number, number];
  width: number;
  height: number;
}) {
  const store = useStoreApi();
  useEffect(() => {
    store.setState({ transform, width, height });
  }, [store, transform, width, height]);
  return null;
}

type AttrBox = { x: number; y: number; w: number; h: number };

// An svg element's numeric geometry attributes (absent ones read as 0).
function attrBox(el: Element): AttrBox {
  return {
    x: Number(el.getAttribute('x')),
    y: Number(el.getAttribute('y')),
    w: Number(el.getAttribute('width')),
    h: Number(el.getAttribute('height')),
  };
}

function expectBoxWithin(box: AttrBox, width: number, height: number) {
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.w).toBeLessThanOrEqual(width);
  expect(box.y + box.h).toBeLessThanOrEqual(height);
}

describe('the PipelineMiniMap — viewport outside the pan extent', () => {
  it('keeps the viewport rect fully inside the svg when the transform sticks out of the extent', () => {
    // An insert re-runs Dagre and moves `translateExtent`, but RF doesn't re-clamp the current
    // transform — so the live viewport can sit partly outside the extent until the next pan.
    // tx=150 → viewLeft = -150, left of the extent's minX=0 (and viewTop = -80 above minY=0).
    render(
      <ReactFlowProvider>
        <SetFlowState height={800} transform={[150, 80, 1]} width={1200} />
        <PipelineMiniMap
          nodes={[]}
          translateExtent={[
            [0, 0],
            [2000, 1500],
          ]}
        />
      </ReactFlowProvider>
    );

    const svg = screen.getByRole('img', { name: OVERVIEW_LABEL_RE });
    const svgWidth = Number(svg.getAttribute('width'));
    const svgHeight = Number(svg.getAttribute('height'));
    // With no nodes there are no blips, so the only rect is the viewport rect.
    const view = svg.querySelector('rect');
    if (!view) {
      throw new Error('viewport rect not rendered');
    }
    expectBoxWithin(attrBox(view), svgWidth, svgHeight);
  });
});

describe('the PipelineFlowCanvas — stop conditions', () => {
  const BROKER_YAML = `input:
  broker:
    inputs:
      - read_until:
          idle_timeout: 30s
          input:
            kafka_franz: { topics: [a] }
      - aws_s3: { bucket: b }
      - redpanda: { topics: [c] }
output:
  drop: {}`;

  const renderEditableCanvas = () => {
    const onSelectNode = rs.fn();
    const onSetStopCondition = rs.fn(() => true);
    render(
      <PipelineFlowCanvas
        configYaml={VALID_PIPELINE_YAML}
        onSelectNode={onSelectNode}
        onSetStopCondition={onSetStopCondition}
        onSlotInsert={rs.fn()}
      />
    );
    return { onSelectNode, onSetStopCondition };
  };

  it('gives every input card a row saying how it stops, and sums them up on the broker', async () => {
    render(<PipelineFlowCanvas configYaml={BROKER_YAML} />);
    const rows = await screen.findAllByTestId('stop-row');
    expect(rows.map((r) => r.textContent ?? '').toSorted(compareCodeUnits)).toEqual(
      [
        'Stopsafter 30s idle',
        'Stopswhen its data runs out',
        'Continuousno stop condition',
        'Continuous1 of 3 inputs never stops',
      ].toSorted(compareCodeUnits)
    );
  });

  it('opens the editor without selecting the card behind it', async () => {
    const user = userEvent.setup();
    const { onSelectNode, onSetStopCondition } = renderEditableCanvas();
    await user.click(await screen.findByRole('button', { name: STOP_BUTTON_RE }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('When should generate stop?');
    expect(onSelectNode).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: 'When it goes idle' }));
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onSetStopCondition).toHaveBeenCalledWith('input-0', { idleTimeout: '30s' });
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('is read-only in view mode', async () => {
    const user = userEvent.setup();
    render(<PipelineFlowCanvas configYaml={VALID_PIPELINE_YAML} />);
    await user.click(await screen.findByRole('button', { name: STOP_BUTTON_RE }));
    expect(
      await screen.findByText('Generates messages until the pipeline is stopped.', { exact: false })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
  });

  // The zoom tool paints its cursor on React Flow's pane while Z is held.
  const paneCursor = () => document.querySelector<HTMLElement>('.react-flow__pane')?.style.cursor;

  it('leaves Z to the stop editor', async () => {
    const user = userEvent.setup();
    renderEditableCanvas();
    await user.click(await screen.findByRole('button', { name: STOP_BUTTON_RE }));
    screen.getByRole('radio', { name: 'When it goes idle' }).focus();
    await user.keyboard('{z>}');
    expect(paneCursor()).toBe('');
  });

  it('still zooms on Z inside a dialog that hosts the canvas', async () => {
    const user = userEvent.setup();
    render(
      <div role="dialog">
        <PipelineFlowCanvas configYaml={VALID_PIPELINE_YAML} />
      </div>
    );
    (await screen.findByRole('button', { name: STOP_BUTTON_RE })).focus();
    await user.keyboard('{z>}');
    expect(paneCursor()).toBe('zoom-in');
  });
});

// A step's latest log lines: errors, and a warning newer than any of them.
const LOGGED = new Map([
  [
    'proc-0',
    {
      key: 'proc-0',
      nodeId: 'proc-0',
      path: 'root.pipeline.processors.0',
      errors: 12,
      warnings: 1,
      lastTime: 2000,
      messages: [
        { level: 'warn' as const, text: 'slow write', count: 1, lastTime: 2000 },
        { level: 'error' as const, text: 'cannot multiply types null', count: 12, lastTime: 1000 },
      ],
    },
  ],
]);

describe('the PipelineFlowCanvas — per-step metrics', () => {
  beforeEach(() => {
    useCanvasViewPrefs.setState({ legendOpen: true });
  });

  it('gives each card its metrics footer, badges the slowest step, and widens edges by rate', async () => {
    render(
      <PipelineFlowCanvas
        configYaml={METRICS_PIPELINE}
        stepMetrics={{
          cards: new Map([
            ['input-0', metricsCard('900 µs end to end', { secondary: '50/s' })],
            ['proc-0', metricsCard('380 µs · 42%', { tint: 'slowest', slowest: true })],
            ['output-0', metricsCard('2.0 µs · < 1%')],
          ]),
          legend: <span>Line width = messages per second</span>,
        }}
      />
    );
    const rows = await screen.findAllByTestId('step-metrics-row');
    expect(rows.map((row) => row.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('900 µs end to end'), expect.stringContaining('380 µs · 42%')])
    );
    // Inside the slowest card's header, where it covers nothing.
    expect(screen.getByText('Slowest')).toBeInTheDocument();
    // The footer's meaning is spoken, not only shown.
    expect(screen.getByText('380 µs · 42% described')).toHaveClass('sr-only');
    expect(screen.getByText('Line width = messages per second')).toBeInTheDocument();
  });

  it('marks a step that logged errors, with its latest error as the tooltip', async () => {
    const user = userEvent.setup();
    render(
      <PipelineFlowCanvas
        configYaml={METRICS_PIPELINE}
        stepMetrics={{ cards: new Map([['proc-0', metricsCard('380 µs · 42%')]]), logs: LOGGED }}
      />
    );
    const mark = await screen.findByTestId('card-logged-errors');
    expect(mark).toHaveTextContent('12');
    expect(within(mark).getByText('12 errors, 1 warning logged')).toHaveClass('sr-only');
    await user.hover(mark);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('12 errors, 1 warning in the latest logs');
    // The newest error, not the newer warning.
    expect(tooltip).toHaveTextContent('cannot multiply types null');
    expect(tooltip).not.toHaveTextContent('slow write');
  });

  it('leaves the kind out of a processor card, which every step is, and keeps it on the input', async () => {
    const cards = new Map([
      ['input-0', metricsCard('900 µs end to end')],
      ['proc-0', metricsCard('380 µs · 42%')],
      ['output-0', metricsCard('50/s written')],
    ]);
    render(<PipelineFlowCanvas configYaml={METRICS_PIPELINE} stepMetrics={{ cards }} />);
    await screen.findAllByTestId('step-metrics-row');
    expect(screen.getByText('Input')).toBeInTheDocument();
    expect(screen.queryByText('Processor')).not.toBeInTheDocument();
  });

  it('moves an edge while messages pass along it: dots on a line, marching dashes on a dashed one', () => {
    const FlowEdge = flowEdgeTypes.flowGraphEdge;
    const edgeProps = {
      id: 'e',
      source: 'a',
      target: 'b',
      sourceX: 0,
      sourceY: 0,
      targetX: 200,
      targetY: 0,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
    } as EdgeProps;
    const drawEdge = (data: Record<string, unknown>) =>
      render(
        <ReactFlowProvider>
          <svg aria-label="edge" role="img">
            <FlowEdge {...edgeProps} data={{ tone: 'primary', rateWidth: 3, ...data }} />
          </svg>
        </ReactFlowProvider>
      ).container;

    expect(drawEdge({ flowing: true }).querySelector('animate[attributeName="stroke-dashoffset"]')).not.toBeNull();
    expect(drawEdge({ flowing: false }).querySelector('animate')).toBeNull();
    // A dimmed edge is out of the selection's story, so it keeps still.
    expect(drawEdge({ flowing: true, dimmed: true }).querySelector('animate')).toBeNull();
    const dashed = drawEdge({ flowing: true, dashed: true, tone: 'error' });
    expect(dashed.querySelector('animate')).toBeNull();
    expect(dashed.querySelector<SVGPathElement>('.react-flow__edge-path')?.style.animation).toContain('dashdraw');
  });

  it('collapses the legend, and keeps it collapsed next time', async () => {
    const user = userEvent.setup();
    const canvas = (
      <PipelineFlowCanvas
        configYaml={METRICS_PIPELINE}
        stepMetrics={{ cards: new Map(), legend: <span>Width</span> }}
      />
    );
    const { unmount } = render(canvas);
    await user.click(await screen.findByRole('button', { name: 'Legend' }));
    expect(screen.queryByText('Width')).not.toBeInTheDocument();

    unmount();
    render(canvas);
    expect(await screen.findByRole('button', { name: 'Legend' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('draws no footers without metrics', async () => {
    render(<PipelineFlowCanvas configYaml={METRICS_PIPELINE} />);
    await screen.findByText('generate');
    expect(screen.queryByTestId('step-metrics-row')).not.toBeInTheDocument();
  });
});
