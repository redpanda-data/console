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
import { createRouterTransport } from '@connectrpc/connect';
import { describe, expect, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import {
  StartPipelineResponseSchema,
  StopPipelineResponseSchema,
} from 'protogen/redpanda/api/console/v1alpha1/pipeline_pb';
import {
  startPipeline,
  stopPipeline,
} from 'protogen/redpanda/api/console/v1alpha1/pipeline-PipelineService_connectquery';
import { Pipeline_State } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { render, screen, waitFor } from 'test-utils';

import { PipelineRunButton, PipelineStateBadge } from './pipeline-run-controls';

function renderRunButton(pipelineState: Pipeline_State) {
  const requests: string[] = [];
  const transport = createRouterTransport(({ rpc }) => {
    rpc(startPipeline, ({ request }) => {
      requests.push(`start ${request?.id}`);
      return create(StartPipelineResponseSchema, {});
    });
    rpc(stopPipeline, ({ request }) => {
      requests.push(`stop ${request?.id}`);
      return create(StopPipelineResponseSchema, {});
    });
  });
  render(<PipelineRunButton pipelineId="p1" pipelineState={pipelineState} />, { transport });
  return { requests, user: userEvent.setup() };
}

describe('the PipelineStateBadge', () => {
  test('reads the state without offering to change it', () => {
    render(<PipelineStateBadge state={Pipeline_State.STOPPED} />);
    const badge = screen.getByTestId('pipeline-state-badge');
    expect(badge).toHaveTextContent('Stopped');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});

describe('the PipelineRunButton', () => {
  test('a stopped pipeline offers Start pipeline, which starts it without a confirmation', async () => {
    const { requests, user } = renderRunButton(Pipeline_State.STOPPED);

    const start = screen.getByTestId('pipeline-start');
    expect(start).toHaveTextContent('Start pipeline');

    await user.click(start);
    await waitFor(() => expect(requests).toEqual(['start p1']));
  });

  test.each([
    ['an errored', Pipeline_State.ERROR],
    ['a completed', Pipeline_State.COMPLETED],
  ])('%s pipeline can be started again', (_label, state) => {
    renderRunButton(state);
    expect(screen.getByTestId('pipeline-start')).toHaveTextContent('Start pipeline');
  });

  test('a running pipeline offers Stop pipeline behind a confirmation', async () => {
    const { requests, user } = renderRunButton(Pipeline_State.RUNNING);

    await user.click(screen.getByTestId('pipeline-stop'));
    expect(requests).toEqual([]);
    expect(await screen.findByText('Stop pipeline?')).toBeInTheDocument();

    await user.click(screen.getByTestId('confirm-stop-pipeline'));
    await waitFor(() => expect(requests).toEqual(['stop p1']));
  });

  test('a starting pipeline can be cancelled back to Stopped', async () => {
    const { requests, user } = renderRunButton(Pipeline_State.STARTING);

    const cancel = screen.getByTestId('pipeline-stop');
    expect(cancel).toHaveTextContent('Cancel start');
    expect(cancel).not.toBeDisabled();

    await user.click(cancel);
    expect(await screen.findByText('Cancel pipeline start?')).toBeInTheDocument();

    await user.click(screen.getByTestId('confirm-stop-pipeline'));
    await waitFor(() => expect(requests).toEqual(['stop p1']));
  });

  test('a stopping pipeline keeps Start in place, disabled (already settling toward Stopped)', () => {
    renderRunButton(Pipeline_State.STOPPING);
    expect(screen.getByTestId('pipeline-start')).toBeDisabled();
  });

  test('hovering the settling Start explains why it is unavailable', async () => {
    const { user } = renderRunButton(Pipeline_State.STOPPING);
    await user.hover(screen.getByTestId('pipeline-start'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Wait for the pipeline to finish stopping.');
    expect(screen.getByTestId('pipeline-start')).toBeDisabled();
  });

  test('an unknown state offers no run action to name', () => {
    renderRunButton(Pipeline_State.UNSPECIFIED);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
