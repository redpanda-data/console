import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { serveConsole } from 'backend.test-utils';

import TransformDetails from './transform-details';
import { ListMessagesResponseSchema } from '../../../protogen/redpanda/api/console/v1alpha1/list_messages_pb';
import {
  PartitionTransformStatus_PartitionStatus,
  TransformMetadataSchema,
} from '../../../protogen/redpanda/api/dataplane/v1/transform_pb';
import { useTransformsStore } from '../../../state/backend-api';

const logSearches: { filter: string; signal: AbortSignal }[] = [];

const waitForAbort = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });

beforeEach(() => {
  logSearches.length = 0;
  serveConsole({
    async *listMessages({ filterInterpreterCode }, { signal }) {
      logSearches.push({ filter: atob(filterInterpreterCode), signal });
      await waitForAbort(signal);
      yield create(ListMessagesResponseSchema, { controlMessage: { case: 'done', value: {} } });
    },
  });
});

const expectLatestLogFilter = (filter: string) => waitFor(() => expect(logSearches.at(-1)?.filter).toBe(filter));

const initialState = useTransformsStore.getState();
afterEach(() => {
  act(() => {
    useTransformsStore.setState(initialState, true);
  });
});

function renderTransformWithPartitionLags() {
  const transform = create(TransformMetadataSchema, {
    name: 'example',
    inputTopicName: 'input',
    outputTopicNames: ['output'],
    statuses: [
      { partitionId: 1, brokerId: 1, lag: 100, status: PartitionTransformStatus_PartitionStatus.RUNNING },
      { partitionId: 2, brokerId: 2, lag: 10, status: PartitionTransformStatus_PartitionStatus.RUNNING },
    ],
  });
  useTransformsStore.setState({
    refreshTransforms: rs.fn(),
    transforms: [transform],
    transformDetails: new Map([['example', transform]]),
  });
  render(<TransformDetails matchedPath="/transforms/example" transformName="example" />);
  const table = screen.getByRole('columnheader', { name: 'Lag' }).closest('table');
  if (!table) {
    throw new Error('Missing partition table');
  }
  return table;
}

async function sortByLag(user: ReturnType<typeof userEvent.setup>, direction: 'Asc' | 'Desc') {
  await user.click(screen.getByRole('button', { name: 'Lag' }));
  await user.click(screen.getByRole('menuitem', { name: direction }));
}

const firstRowPartitionCell = (table: HTMLElement) =>
  within(within(table).getAllByRole('row')[1]).getAllByRole('cell')[0];

test('sorts transform partitions by lag in both directions', async () => {
  const user = userEvent.setup();
  const table = renderTransformWithPartitionLags();
  await sortByLag(user, 'Asc');
  expect(firstRowPartitionCell(table)).toHaveTextContent('2');
  await sortByLag(user, 'Desc');
  expect(firstRowPartitionCell(table)).toHaveTextContent('1');
});

const transformNamed = (name: string) =>
  create(TransformMetadataSchema, { name, inputTopicName: 'input', outputTopicNames: ['output'] });

async function openExampleLogs(user: ReturnType<typeof userEvent.setup>) {
  const transforms = [transformNamed('example'), transformNamed('other')];
  useTransformsStore.setState({
    refreshTransforms: rs.fn(),
    transforms,
    transformDetails: new Map(transforms.map((t) => [t.name, t])),
  });
  const view = render(<TransformDetails matchedPath="/transforms/example" transformName="example" />);
  await user.click(screen.getByRole('tab', { name: 'Logs' }));
  await expectLatestLogFilter('return key == "example";');
  return view;
}

test('restarts the log search for the transform the page now shows', async () => {
  const user = userEvent.setup();
  const { rerender } = await openExampleLogs(user);
  const exampleSearch = logSearches.at(-1);

  rerender(<TransformDetails matchedPath="/transforms/other" transformName="other" />);

  await expectLatestLogFilter('return key == "other";');
  expect(exampleSearch?.signal.aborted).toBe(true);
});

test('refreshing the logs stops the running search and starts a new one', async () => {
  const user = userEvent.setup();
  await openExampleLogs(user);
  const firstSearch = logSearches.at(-1);

  await user.click(screen.getByRole('button', { name: 'Refresh logs' }));

  await waitFor(() => expect(logSearches).toHaveLength(2));
  expect(firstSearch?.signal.aborted).toBe(true);
  expect(logSearches.at(-1)?.filter).toBe('return key == "example";');
});
