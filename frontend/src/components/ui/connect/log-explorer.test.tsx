import { create } from '@bufbuild/protobuf';
import type { HandlerContext } from '@connectrpc/connect';
import { describe, expect, test } from '@rstest/core';
import { userEvent } from '@testing-library/user-event';
import { serveConsole } from 'backend.test-utils';
import { TooltipProvider } from 'components/redpanda-ui/components/tooltip';
import { CompressionType, PayloadEncoding } from 'protogen/redpanda/api/console/v1alpha1/common_pb';
import { type ListMessagesResponse, ListMessagesResponseSchema } from 'protogen/redpanda/api/console/v1alpha1/list_messages_pb';
import { Pipeline_State, PipelineSchema } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import type { ComponentProps } from 'react';
import { PartitionOffsetOrigin } from 'state/ui';
import { render, screen, waitFor, within } from 'test-utils';

import { LogExplorer } from './log-explorer';

const PIPELINE_ID = 'pipeline-1';
const LIVE_START = BigInt(PartitionOffsetOrigin.End);
const LOGGED_AT = Date.UTC(2026, 0, 15, 12);

const pipelineIn = (state: Pipeline_State) =>
  create(PipelineSchema, { id: PIPELINE_ID, displayName: 'Test Pipeline', state });

const frame = (controlMessage: Parameters<typeof create<typeof ListMessagesResponseSchema>>[1]) =>
  create(ListMessagesResponseSchema, controlMessage);

const DONE = frame({ controlMessage: { case: 'done', value: {} } });

type Log = { message: string; level?: string; path?: string };

const encode = (text: string) => new TextEncoder().encode(text);

const logFrame = ({ message, level = 'INFO', path = 'root.input' }: Log, offset: number) =>
  frame({
    controlMessage: {
      case: 'data',
      value: {
        partitionId: 0,
        offset: BigInt(offset),
        timestamp: BigInt(LOGGED_AT + offset * 1000),
        compression: CompressionType.UNCOMPRESSED,
        key: { normalizedPayload: encode(PIPELINE_ID) },
        value: {
          encoding: PayloadEncoding.JSON,
          normalizedPayload: encode(JSON.stringify({ message, level, path })),
        },
      },
    },
  });

function untilAborted(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

async function* streamOf(frames: ListMessagesResponse[], { signal }: HandlerContext) {
  yield* frames;
  if (!frames.includes(DONE)) {
    await untilAborted(signal);
  }
}

const settled = (...logs: Log[]) => [...logs.map(logFrame), DONE];

function serveLogs(...searches: ListMessagesResponse[][]) {
  let search = 0;
  serveConsole({
    listMessages(request, context) {
      if (request.startOffset === LIVE_START) {
        return streamOf([DONE], context);
      }
      const frames = searches[Math.min(search, searches.length - 1)];
      search += 1;
      return streamOf(frames, context);
    },
  });
}

function renderExplorer(props: Partial<ComponentProps<typeof LogExplorer>> = {}) {
  const explorer = (current: typeof props) => (
    <TooltipProvider delay={0}>
      <LogExplorer pipeline={pipelineIn(Pipeline_State.RUNNING)} {...current} />
    </TooltipProvider>
  );
  const { rerender } = render(explorer(props));
  return { update: (next: typeof props) => rerender(explorer({ ...props, ...next })) };
}

const liveToggle = () => screen.getByTestId('log-live-toggle');
const refreshButton = () => screen.getByTestId('log-refresh-button');
const numberedLogs = Array.from({ length: 15 }, (_, index) => ({ message: `Log ${index}` }));

describe('LogExplorer', () => {
  test('shows a spinner until the search reports progress', async () => {
    serveLogs([frame({ controlMessage: { case: 'phase', value: { phase: 'Searching...' } } })]);
    renderExplorer();

    expect(await screen.findByText('Searching recent logs…')).toBeInTheDocument();
    expect(screen.getByTestId('log-loading-spinner')).toBeInTheDocument();
  });

  test('replaces the spinner with how much was scanned', async () => {
    serveLogs([
      frame({ controlMessage: { case: 'progress', value: { bytesConsumed: 2_500_000n, messagesConsumed: 150n } } }),
      frame({ controlMessage: { case: 'phase', value: { phase: 'Consuming messages' } } }),
    ]);
    renderExplorer();

    expect(await screen.findByTestId('log-search-progress')).toHaveTextContent('150 messages checked');
    expect(screen.queryByTestId('log-loading-spinner')).not.toBeInTheDocument();
  });

  test.each([
    { state: Pipeline_State.RUNNING, text: 'No logs found for this pipeline.' },
    { state: Pipeline_State.STOPPED, text: 'No recent logs. Logs appear here once the pipeline is running.' },
  ])('an empty search says "$text"', async ({ state, text }) => {
    serveLogs(settled());
    renderExplorer({ pipeline: pipelineIn(state) });

    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  test('shows each log with its time, level, component and message', async () => {
    serveLogs(settled({ message: 'Broker unreachable', level: 'error', path: 'root.output.broker.outputs' }));
    const user = userEvent.setup();
    renderExplorer();

    const cells = within((await screen.findByText('Broker unreachable')).closest('tr') as HTMLElement).getAllByRole('cell');
    expect(cells.map(({ textContent }) => textContent)).toEqual([
      '1/15/202612:00:00 PM',
      'ERROR',
      'root…broker.outputs',
      'Broker unreachable',
    ]);

    await user.hover(screen.getByText('12:00:00 PM'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('1/15/2026, 12:00:00 PM');
  });

  test('shows why the search failed', async () => {
    serveLogs([frame({ controlMessage: { case: 'error', value: { message: 'Connection refused' } } })]);
    renderExplorer();

    expect(await screen.findByText('Failed to load logs')).toBeInTheDocument();
    expect(screen.getByText('Connection refused')).toBeInTheDocument();
  });

  test('refresh searches again', async () => {
    serveLogs(settled({ message: 'Before' }), settled({ message: 'After' }));
    const user = userEvent.setup();
    renderExplorer();
    await screen.findByText('Before');

    await user.click(refreshButton());

    expect(await screen.findByText('After')).toBeInTheDocument();
    expect(screen.queryByText('Before')).not.toBeInTheDocument();
  });

  test('says so when the filters hide every log', async () => {
    serveLogs(settled({ message: 'Broker unreachable' }));
    const user = userEvent.setup();
    renderExplorer();
    await screen.findByText('Broker unreachable');

    await user.click(screen.getByRole('button', { name: /filter/i }));
    await user.click(await screen.findByText('Message', { selector: '[role="option"] *' }));
    await user.type(await screen.findByPlaceholderText('Search messages...'), 'connected{Enter}');

    expect(await screen.findByText('No messages match the current filters')).toBeInTheDocument();
    expect(screen.queryByText('Broker unreachable')).not.toBeInTheDocument();
  });

  test('opens a log in the detail sheet', async () => {
    serveLogs(settled({ message: 'Detail test' }));
    const user = userEvent.setup();
    renderExplorer();

    await user.click(await screen.findByText('Detail test'));

    expect(await within(await screen.findByRole('dialog')).findByText('Partition')).toBeInTheDocument();
  });

  test('shows ten logs a page, and returns to the first page when live mode starts', async () => {
    serveLogs(settled(...numberedLogs));
    const user = userEvent.setup();
    renderExplorer({ enableLiveView: true });
    await screen.findByText('Log 14');
    expect(screen.getAllByText(/^Log \d+$/)).toHaveLength(10);

    await user.click(screen.getByRole('button', { name: /go to next page/i }));
    expect(screen.getByText('Log 0')).toBeInTheDocument();
    expect(screen.queryByText('Log 14')).not.toBeInTheDocument();

    await user.click(liveToggle());
    expect(await screen.findByText('Log 14')).toBeInTheDocument();
  });
});

describe('live mode', () => {
  test('listens for new logs and disables refresh, since the tail brings them in', async () => {
    serveLogs(settled());
    const user = userEvent.setup();
    renderExplorer({ enableLiveView: true });
    await waitFor(() => expect(refreshButton()).toBeEnabled());

    await user.click(liveToggle());

    expect(await screen.findByText('No recent logs. Listening for new log messages…')).toBeInTheDocument();
    expect(refreshButton()).toBeDisabled();
  });

  test('explains that a stopped pipeline has no live logs, only once live mode is on', async () => {
    serveLogs(settled());
    const user = userEvent.setup();
    renderExplorer({ enableLiveView: true, pipeline: pipelineIn(Pipeline_State.STOPPED) });
    await screen.findByText(/once the pipeline is running/);
    expect(screen.queryByTestId('pipeline-stopped-banner')).not.toBeInTheDocument();

    await user.click(liveToggle());

    expect(await screen.findByTestId('pipeline-stopped-banner')).toHaveTextContent('Pipeline is not running');
  });

  test('follows the pipeline: unavailable, then on when it starts, then off when it stops', async () => {
    serveLogs(settled());
    const { update } = renderExplorer({ enableLiveView: false });
    await screen.findByText('No logs found for this pipeline.');
    expect(liveToggle()).toHaveAttribute('aria-disabled', 'true');

    update({ enableLiveView: true });
    expect(liveToggle()).toBeChecked();

    update({ enableLiveView: false });
    expect(liveToggle()).not.toBeChecked();
  });
});
