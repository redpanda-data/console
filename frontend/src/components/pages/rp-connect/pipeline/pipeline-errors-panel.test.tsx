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

import { timestampFromMs } from '@bufbuild/protobuf/wkt';
import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from 'components/redpanda-ui/components/tooltip';
import type { ComponentProps } from 'react';
import type { TopicMessage } from 'state/rest-interfaces';
import { render, screen, within } from 'test-utils';

import { PipelineErrorsPanel } from './pipeline-errors-panel';
import { STEP_ERRORS_POLL_MS, useStepLogHistory } from './use-step-errors';

type LogSearch = {
  messages: TopicMessage[];
  historyPending: boolean;
  historyFetching: boolean;
  error: string | null;
  progress: { bytesConsumed: number; messagesConsumed: number };
  refresh: () => void;
};

const mockRefresh = rs.fn();
let mockLogs: LogSearch;

rs.mock('react-query/api/logs', () => ({
  useLogSearch: () => mockLogs,
}));

const YAML = `input:
  generate:
    mapping: root = {}
pipeline:
  processors:
    - mapping: root.doubled = this.n * 2
    - label: enrich
      mapping: root.n = 1
output:
  drop: {}
`;

const NOW = new Date(2026, 11, 14, 12, 0, 0).getTime();

const logLine = (payload: Record<string, unknown>, timestamp = NOW): TopicMessage =>
  ({
    partitionID: 0,
    offset: 0,
    timestamp,
    value: { payload, isPayloadNull: false, encoding: 'json', schemaId: 0, size: 100 },
  }) as unknown as TopicMessage;

const LINES = [
  logLine({ level: 'ERROR', message: 'cannot multiply types null', path: 'root.pipeline.processors.0' }),
  logLine({ level: 'ERROR', message: 'cannot multiply types null', path: 'root.pipeline.processors.0' }),
  logLine({ level: 'WARN', message: 'slow write', path: 'root.pipeline.processors.1', label: 'enrich' }),
  logLine({ level: 'INFO', message: 'started', path: 'root.input' }),
];

function TestPanel(props: Omit<ComponentProps<typeof PipelineErrorsPanel>, 'logs'>) {
  const logs = useStepLogHistory(props.pipeline.id, true);
  return <PipelineErrorsPanel {...props} logs={logs} />;
}

const panel = (onOpenStep?: () => void) => (
  <TooltipProvider delayDuration={0}>
    <TestPanel onOpenStep={onOpenStep} pipeline={{ id: 'p1', configYaml: YAML }} />
  </TooltipProvider>
);

function renderPanel(onOpenStep = rs.fn()) {
  return { ...render(panel(onOpenStep)), onOpenStep };
}

describe('the Errors tab', () => {
  beforeEach(() => {
    rs.clearAllMocks();
    mockLogs = {
      messages: [],
      historyPending: false,
      historyFetching: false,
      error: null,
      progress: { bytesConsumed: 0, messagesConsumed: 0 },
      refresh: mockRefresh,
    };
  });

  test('lists error and warning lines by the step that logged them', () => {
    mockLogs.messages = LINES;
    renderPanel();
    const [mapping, enrich] = screen.getAllByTestId('step-error-group') as HTMLElement[];
    expect(screen.getAllByTestId('step-error-group')).toHaveLength(2);
    expect(mapping).toHaveTextContent('mapping2 errors');
    expect(within(mapping as HTMLElement).getByTestId('step-error-message')).toHaveTextContent(
      'cannot multiply types null'
    );
    expect(enrich).toHaveTextContent('enrich1 warning');
    expect(screen.queryByText('started')).not.toBeInTheDocument();
  });

  test('keeps older errors visible without linking them to the current occupant of the path', () => {
    const payload = { level: 'ERROR', message: 'write failed', path: 'root.pipeline.processors.0' };
    mockLogs.messages = [logLine(payload, NOW - 1), logLine(payload, NOW)];
    render(
      <TooltipProvider>
        <TestPanel onOpenStep={rs.fn()} pipeline={{ id: 'p1', configYaml: YAML, updateTime: timestampFromMs(NOW) }} />
      </TooltipProvider>
    );
    const groups = screen.getAllByTestId('step-error-group');
    expect(groups).toHaveLength(2);
    expect(groups[1]).toHaveTextContent('Before last update');
    expect(screen.getAllByRole('button', { name: 'Show on canvas' })).toHaveLength(1);
  });

  test('opens a step on the canvas', async () => {
    const user = userEvent.setup();
    mockLogs.messages = LINES;
    const { onOpenStep } = renderPanel();
    const [, enrich] = screen.getAllByTestId('step-error-group') as HTMLElement[];
    await user.click(within(enrich as HTMLElement).getByRole('button', { name: 'Show on canvas' }));
    expect(onOpenStep).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'root.pipeline.processors.1', label: 'enrich' })
    );
  });

  test('shows a completed empty read even when the search phase was never rendered', () => {
    renderPanel();
    expect(screen.getByText('No errors or warnings')).toBeInTheDocument();
  });

  test('loads only until the first read finishes, so a poll keeps the empty state', () => {
    mockLogs = { ...mockLogs, historyPending: true, historyFetching: true };
    const { rerender } = renderPanel();
    expect(screen.getByTestId('step-errors-loading')).toBeInTheDocument();

    mockLogs = { ...mockLogs, historyPending: false, historyFetching: false };
    rerender(panel());
    expect(screen.getByText('No errors or warnings')).toBeInTheDocument();

    mockLogs = { ...mockLogs, historyFetching: true };
    rerender(panel());
    expect(screen.getByText('No errors or warnings')).toBeInTheDocument();
    expect(screen.queryByTestId('step-errors-loading')).not.toBeInTheDocument();
  });

  test('says why the logs could not be read', () => {
    mockLogs.error = 'Connection refused';
    renderPanel();
    expect(screen.getByText('Connection refused')).toBeInTheDocument();
  });

  describe('as the clock moves', () => {
    beforeEach(() => {
      rs.useFakeTimers();
      rs.setSystemTime(NOW);
      return () => rs.useRealTimers();
    });

    test('does not interrupt a search that takes longer than the poll interval', () => {
      mockLogs.historyFetching = true;
      renderPanel();
      rs.advanceTimersByTime(STEP_ERRORS_POLL_MS);
      expect(mockRefresh).not.toHaveBeenCalled();
    });

    test('reads the logs again on a poll', () => {
      renderPanel();
      expect(mockRefresh).not.toHaveBeenCalled();
      rs.advanceTimersByTime(STEP_ERRORS_POLL_MS);
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    });
  });
});
