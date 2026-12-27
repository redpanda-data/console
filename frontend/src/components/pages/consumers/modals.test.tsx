import { afterEach, beforeEach, describe, expect, rs, test } from '@rstest/core';
import { QueryClient } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { useApiStore } from 'state/backend-api';
import type { GroupDescription, Partition } from 'state/rest-interfaces';
import { aToast, spyOnToasts } from 'test-toasts';
import { render, screen, waitFor, within } from 'test-utils';

import { DeleteOffsetsModal, EditOffsetsModal, type GroupOffset } from './modals';

const group: GroupDescription = {
  groupId: 'test-group',
  groupType: 'classic',
  state: 'Empty',
  protocol: '',
  protocolType: 'consumer',
  members: [],
  coordinatorId: 0,
  topicOffsets: [],
  allowedActions: null,
  lagSum: 0,
  isInUse: false,
  noEditPerms: false,
  noDeletePerms: false,
};

const offsets: GroupOffset[] = [
  { topicName: 'orders', partitionId: 0, offset: 5 },
  { topicName: 'orders', partitionId: 1, offset: 3 },
];

const partitionWithRange = (id: number, waterMarkLow: number, hasErrors: boolean): Partition => ({
  id,
  partitionError: null,
  replicas: [],
  offlineReplicas: null,
  inSyncReplicas: [],
  leader: 0,
  partitionLogDirs: [],
  waterMarksError: null,
  waterMarkLow,
  waterMarkHigh: 50,
  replicaSize: 0,
  topicName: 'orders',
  hasErrors,
});

function renderModal(groupOffsets = offsets) {
  return render(
    <EditOffsetsModal
      group={group}
      initialPartition={null}
      initialTopic="orders"
      offsets={groupOffsets}
      onClose={() => {
        // no op - test callback
      }}
    />
  );
}

async function chooseStrategy(user: ReturnType<typeof userEvent.setup>, strategy: string) {
  await user.click(screen.getByRole('combobox', { name: 'Strategy' }));
  await user.click(await screen.findByRole('option', { name: strategy }));
}

describe('editOffsetsModal', () => {
  const initialApiState = useApiStore.getState();

  beforeEach(() => {
    useApiStore.setState({
      consumerGroups: new Map(),
      refreshConsumerGroups: rs.fn(),
      refreshPartitions: rs.fn(() => Promise.resolve()),
    });
  });

  afterEach(() => {
    rs.restoreAllMocks();
    useApiStore.setState(initialApiState, true);
  });

  test('reports a failed watermark refresh when the modal opens', async () => {
    const toasts = spyOnToasts();
    useApiStore.setState({ refreshPartitions: rs.fn(() => Promise.reject(new Error('watermarks unavailable'))) });

    renderModal();

    await waitFor(() =>
      expect(toasts).toHaveBeenCalledWith(
        aToast('error', 'Failed to load partition offsets', { description: 'Error: watermarks unavailable' })
      )
    );
  });

  test('labels the topic, partition and strategy selects', async () => {
    renderModal();

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: 'Topic' })).toBeVisible();
    expect(within(dialog).getByRole('combobox', { name: 'Partition' })).toBeVisible();
    expect(within(dialog).getByRole('combobox', { name: 'Strategy' })).toBeVisible();
  });

  test('labels the shift by input', async () => {
    const user = userEvent.setup();
    renderModal();

    await chooseStrategy(user, 'Shift By');

    expect(await screen.findByRole('spinbutton', { name: 'Shift by' })).toBeVisible();
  });

  test.each([
    { name: 'forward, including from offset 0', shiftBy: '2', expected: ['7', '5', '2'] },
    // -1 and -2 mean "latest" and "earliest", so a shift must never produce them.
    { name: 'back, stopping at offset 0', shiftBy: '-4', expected: ['1', '0', '0'] },
    { name: 'back, stopping at the oldest kept record', shiftBy: '-4', low: 2, expected: ['2', '2', '2'] },
    { name: 'forward, stopping at the end', shiftBy: '100', expected: ['50', '50', '50'] },
    // The range is unknown, so only the start is a safe answer for a negative result.
    {
      name: 'back to the start when the range failed to load',
      shiftBy: '-4',
      hasErrors: true,
      expected: ['1', '0(Earliest)', '0(Earliest)'],
    },
  ])('shifts every partition $name', async ({ shiftBy, low = 0, hasErrors = false, expected }) => {
    const user = userEvent.setup();
    useApiStore.setState({
      topicPartitions: new Map([['orders', [0, 1, 2].map((id) => partitionWithRange(id, low, hasErrors))]]),
    });
    renderModal([...offsets, { topicName: 'orders', partitionId: 2, offset: 0 }]);
    await chooseStrategy(user, 'Shift By');
    const input = await screen.findByRole('spinbutton', { name: 'Shift by' });
    await user.clear(input);
    await user.type(input, shiftBy);

    await user.click(screen.getByRole('button', { name: 'Review' }));

    const rows = (await screen.findAllByRole('row')).slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell').at(-1)?.textContent)).toEqual(expected);
  });

  test('names the timestamp picker group', async () => {
    const user = userEvent.setup();
    renderModal();

    await chooseStrategy(user, 'Specific Time');

    expect(await screen.findByRole('group', { name: 'Timestamp' })).toBeVisible();
  });

  test('leaves a partition alone when its timestamp lookup failed', async () => {
    const user = userEvent.setup();
    const editConsumerGroupOffsets = rs.fn(() => Promise.resolve([]));
    useApiStore.setState({
      editConsumerGroupOffsets,
      refreshConsumerGroup: rs.fn(() => Promise.resolve()),
      getTopicOffsetsByTimestamp: () =>
        Promise.resolve([
          {
            topicName: 'orders',
            partitions: [
              { partitionId: 0, offset: 4, timestamp: 1, error: undefined },
              // -1 without the error would mean "no newer record", which resets to the latest offset.
              { partitionId: 1, offset: -1, timestamp: -1, error: 'broker 2 is unavailable' },
            ],
          },
        ]),
    });
    renderModal();
    await chooseStrategy(user, 'Specific Time');
    await user.click(screen.getByRole('button', { name: 'Review' }));
    expect(await screen.findByText('broker 2 is unavailable')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() =>
      expect(editConsumerGroupOffsets).toHaveBeenCalledWith('test-group', [
        { topicName: 'orders', partitions: [{ partitionId: 0, offset: 4 }] },
      ])
    );
  });

  test('labels the copy mode radios', async () => {
    const user = userEvent.setup();
    renderModal();

    await chooseStrategy(user, 'Other Consumer Group');

    expect(await screen.findByRole('radio', { name: 'Copy matching offsets' })).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Full Copy' })).toBeVisible();
  });
});

describe('deleteOffsetsModal', () => {
  const initialApiState = useApiStore.getState();

  beforeEach(() => {
    useApiStore.setState({ refreshConsumerGroups: rs.fn() });
  });

  afterEach(() => {
    rs.restoreAllMocks();
    useApiStore.setState(initialApiState, true);
  });

  const refreshFailure = { description: 'Error: refresh failed' };

  // Confirms a group delete whose follow-up consumer-group refresh rejects; resolves to the modal's onClose.
  async function confirmDeleteWithFailingRefresh(deleteConsumerGroup: () => Promise<void>) {
    const user = userEvent.setup();
    const onClose = rs.fn();
    useApiStore.setState({ deleteConsumerGroup: rs.fn(deleteConsumerGroup) });
    rs.spyOn(QueryClient.prototype, 'invalidateQueries').mockRejectedValue(new Error('refresh failed'));
    render(<DeleteOffsetsModal group={group} mode="group" offsets={offsets} onClose={onClose} />);
    await user.click(await screen.findByTestId('delete-offsets-confirm-button'));
    return onClose;
  }

  test('keeps a successful delete when refreshing the groups fails', async () => {
    const toasts = spyOnToasts();

    const onClose = await confirmDeleteWithFailingRefresh(() => Promise.resolve());

    await waitFor(() =>
      expect(toasts).toHaveBeenCalledWith(aToast('error', 'Failed to refresh consumer groups', refreshFailure))
    );
    expect(toasts).toHaveBeenCalledWith(aToast('success', 'Deleting offsets - done'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useApiStore.getState().refreshConsumerGroups).toHaveBeenCalledWith(true);
  });

  test('still reports the delete failure when refreshing the groups also fails', async () => {
    const toasts = spyOnToasts();
    const consoleError = rs.spyOn(console, 'error').mockImplementation(() => undefined);
    const deleteFailure = new Error('delete denied');

    const onClose = await confirmDeleteWithFailingRefresh(() => Promise.reject(deleteFailure));

    await waitFor(() =>
      expect(toasts).toHaveBeenCalledWith(aToast('error', 'Failed to refresh consumer groups', refreshFailure))
    );
    expect(toasts).toHaveBeenCalledWith(
      aToast('error', expect.stringContaining('Could not delete selected offsets in consumer group test-group'))
    );
    expect(consoleError).toHaveBeenCalledWith(deleteFailure);
    expect(onClose).not.toHaveBeenCalled();
  });
});
