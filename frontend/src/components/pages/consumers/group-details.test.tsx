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

import { afterEach, beforeEach, describe, expect, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { restUrl, setupRestServer } from 'backend.test-utils';
import { HttpResponse, http } from 'msw';
import { type ComponentProps, useState } from 'react';
import { useApiStore } from 'state/backend-api';
import type { GetAclOverviewResponse, GroupDescription } from 'state/rest-interfaces';
import { useSupportedFeaturesStore } from 'state/supported-features';
import { renderWithFileRoutes, screen, waitFor, within } from 'test-utils';

import GroupDetails from './group-details';

const TOPIC = 'test-topic';
const GROUP_ID = 'test-group';

const mockGroup: GroupDescription = {
  groupId: GROUP_ID,
  groupType: 'classic',
  state: 'Empty',
  protocol: '',
  protocolType: 'consumer',
  members: [],
  coordinatorId: 0,
  topicOffsets: [
    {
      topic: TOPIC,
      summedLag: 1,
      partitionCount: 3,
      partitionsWithOffset: 1,
      partitionOffsets: [
        { partitionId: 0, groupOffset: 5, error: undefined, highWaterMark: 6, lag: 1 },
        { partitionId: 1, groupOffset: null, error: undefined, highWaterMark: 5, lag: 0 },
        { partitionId: 2, groupOffset: null, error: undefined, highWaterMark: 3, lag: 0 },
      ],
    },
  ],
  allowedActions: null,
  lagSum: 1,
  isInUse: false,
  noEditPerms: false,
  noDeletePerms: false,
};

const server = setupRestServer(
  http.get(restUrl('/acls'), () =>
    HttpResponse.json({ isAuthorizerEnabled: true, aclResources: [] } satisfies GetAclOverviewResponse)
  ),
  http.get(restUrl(`/topics/${TOPIC}/partitions`), () => HttpResponse.json({ topicName: TOPIC, partitions: [] }))
);

const serveGroup = (group: GroupDescription) =>
  server.use(http.get(restUrl(`/consumer-groups/${GROUP_ID}`), () => HttpResponse.json({ consumerGroup: group })));

const renderGroupDetails = (search: { tab?: 'topics' | 'members' | 'acl' } = {}) =>
  renderWithFileRoutes(
    <GroupDetails groupId={GROUP_ID} matchedPath={`/groups/${GROUP_ID}`} onSearchChange={() => {}} search={search} />
  );

type GroupSearch = ComponentProps<typeof GroupDetails>['search'];

const StatefulGroupDetails = () => {
  const [search, setSearch] = useState<GroupSearch>({ tab: 'topics' });
  return (
    <GroupDetails
      groupId={GROUP_ID}
      matchedPath={`/groups/${GROUP_ID}`}
      onSearchChange={(updates) => setSearch((prev) => ({ ...prev, ...updates }))}
      search={search}
    />
  );
};

const partitionTable = () => {
  const table = screen.getByRole('columnheader', { name: 'Partition' }).closest('table');
  if (!table) {
    throw new Error('Missing partition table');
  }
  return table;
};

const sortPartitionsDescending = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Partition' }));
  await user.click(screen.getByRole('menuitem', { name: 'Desc' }));
};

const firstRowPartitionCell = (table: HTMLElement) =>
  within(within(table).getAllByRole('row')[1]).getAllByRole('cell')[0];

const partitionOffset = (partitionId: number, groupOffset: number) => ({
  partitionId,
  groupOffset,
  error: undefined,
  highWaterMark: groupOffset,
  lag: 0,
});

const mockConsumerGroup: GroupDescription = {
  ...mockGroup,
  groupType: 'consumer',
  state: 'Reconciling',
  protocol: 'uniform',
  protocolType: 'consumer',
  groupEpoch: 8,
  targetAssignmentEpoch: 8,
  members: [
    {
      id: 'member-a',
      clientId: 'billing-app',
      clientHost: '/10.0.0.11',
      memberEpoch: 8,
      assignments: [{ topicName: TOPIC, partitionIds: [0, 1] }],
      targetAssignments: [{ topicName: TOPIC, partitionIds: [0, 1] }],
      subscribedTopics: [TOPIC],
      hasMissingPartitionIds: false,
      hasMissingAssignments: false,
    },
    {
      id: 'member-b',
      clientId: 'billing-app',
      clientHost: '/10.0.0.12',
      memberEpoch: 7,
      assignments: [{ topicName: TOPIC, partitionIds: [2] }],
      targetAssignments: [],
      subscribedTopics: [TOPIC],
      hasMissingPartitionIds: false,
      hasMissingAssignments: false,
    },
  ],
  topicOffsets: [
    {
      topic: TOPIC,
      summedLag: 0,
      partitionCount: 3,
      partitionsWithOffset: 3,
      partitionOffsets: [partitionOffset(0, 5), partitionOffset(1, 5), partitionOffset(2, 5)],
    },
  ],
  lagSum: 0,
  isInUse: true,
};

afterEach(() => {
  useApiStore.setState({ consumerGroups: new Map(), consumerGroupAcls: new Map() });
});

describe('the GroupDetails - unconsumed partitions', () => {
  beforeEach(() => {
    serveGroup(mockGroup);
    useSupportedFeaturesStore.setState({ patchGroup: true, deleteGroup: true, deleteGroupOffsets: true });
  });

  test('edit button is enabled for consumed partition and disabled for unconsumed partitions', async () => {
    renderGroupDetails();

    await waitFor(() => expect(screen.getByTestId('partition-edit-0').tagName).toBe('BUTTON'));

    expect(screen.getByTestId('partition-edit-1').tagName).toBe('SPAN');
    expect(screen.getByTestId('partition-edit-2').tagName).toBe('SPAN');
  });

  test('unconsumed partitions render "—" for group offset and lag', async () => {
    renderGroupDetails();

    await waitFor(() => expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(4));
  });
});

describe('the GroupDetails - consumer (KIP-848) group', () => {
  test('the stat card shows the type, the assignor and both epochs in place of the protocol type', async () => {
    serveGroup(mockConsumerGroup);
    renderGroupDetails();

    expect(await screen.findByText('Assignor')).toBeInTheDocument();
    expect(screen.getByText('uniform')).toBeInTheDocument();
    expect(screen.getByText('Consumer')).toBeInTheDocument();
    expect(screen.getByText('Group Epoch')).toBeInTheDocument();
    expect(screen.getByText('Target Assignment Epoch')).toBeInTheDocument();
    expect(screen.getByText('Reconciling')).toBeInTheDocument();
    expect(screen.queryByText('Protocol Type')).not.toBeInTheDocument();
    expect(screen.queryByTestId('group-details-unavailable')).not.toBeInTheDocument();
  });

  test('the Members tab lists each member with its epoch and highlights the one behind the group epoch', async () => {
    serveGroup(mockConsumerGroup);
    renderGroupDetails({ tab: 'members' });

    expect(await screen.findByTestId('group-members-summary')).toHaveTextContent('2 members, 1 behind the group epoch');
    expect(screen.getByText('Member Epoch')).toBeInTheDocument();
    expect(screen.getByText('Target Assignment')).toBeInTheDocument();
    expect(screen.getByTestId('group-member-member-a')).not.toHaveAttribute('data-behind');
    expect(screen.getByTestId('group-member-member-b')).toHaveAttribute('data-behind', 'true');
    expect(screen.getAllByText(`${TOPIC}: 0, 1`)).toHaveLength(2);
  });

  test('the Members tab shows a no-match state when the filter hides every member', async () => {
    serveGroup(mockConsumerGroup);
    const user = userEvent.setup();
    renderGroupDetails({ tab: 'members' });
    expect(await screen.findByTestId('group-member-member-a')).toBeInTheDocument();

    await user.type(within(screen.getByRole('tabpanel')).getByPlaceholderText('Filter by member'), 'nobody');

    expect(screen.getByTestId('group-members-no-match')).toBeInTheDocument();
    expect(screen.getByTestId('group-members-summary')).toHaveTextContent('0 members');
  });

  test('a classic group hides the epoch and target assignment columns of the Members tab', async () => {
    const classicGroup: GroupDescription = {
      ...mockGroup,
      state: 'Stable',
      protocol: 'range',
      isInUse: true,
      members: [
        {
          id: 'rpk-1',
          clientId: 'rpk',
          clientHost: '/10.0.0.21',
          assignments: [{ topicName: TOPIC, partitionIds: [0, 1, 2] }],
          hasMissingPartitionIds: false,
          hasMissingAssignments: false,
        },
      ],
    };
    serveGroup(classicGroup);
    renderGroupDetails({ tab: 'members' });

    expect(await screen.findByTestId('group-members-summary')).toHaveTextContent('1 member');
    expect(screen.getByText('Protocol Type')).toBeInTheDocument();
    expect(screen.queryByText('Member Epoch')).not.toBeInTheDocument();
    expect(screen.queryByText('Target Assignment')).not.toBeInTheDocument();
  });

  test('a consumer group the broker could not describe shows a notice', async () => {
    const listedOnly: GroupDescription = { ...mockGroup, groupType: 'consumer', state: 'Stable', isInUse: true };
    serveGroup(listedOnly);
    renderGroupDetails();

    expect(await screen.findByTestId('group-details-unavailable')).toBeInTheDocument();
  });

  test('the partition sort survives a switch to the Members tab and back', async () => {
    serveGroup(mockGroup);
    const user = userEvent.setup();
    renderWithFileRoutes(<StatefulGroupDetails />);
    await waitFor(() => expect(partitionTable()).toBeVisible());

    await sortPartitionsDescending(user);
    expect(firstRowPartitionCell(partitionTable())).toHaveTextContent('2');

    await user.click(screen.getByRole('tab', { name: 'Members' }));
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: 'Partition' })).not.toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: 'Topics' }));

    expect(firstRowPartitionCell(partitionTable())).toHaveTextContent('2');
  });
});
