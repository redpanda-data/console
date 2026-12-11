import { expect, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { restUrl, setupRestServer } from 'backend.test-utils';
import { HttpResponse, http } from 'msw';
import type { ConfigEntryExtended, PatchConfigsRequest, TopicConfigResponse } from 'state/rest-interfaces';
import { render, screen, waitFor } from 'test-utils';

import { ReassignmentDetailsDialog } from './reassignment-details-dialog';
import type { ReassignmentState } from '../logic/reassignment-tracker';

const server = setupRestServer();

const reassignmentOf = (topicName: string) =>
  ({
    id: topicName,
    topicName,
    partitions: [
      { partitionId: 0, replicas: [1], addingReplicas: [2], removingReplicas: [1], maxReplicaSize: 1, currentSize: [] },
    ],
    totalTransferSize: 1,
    remainingPrev: null,
    remaining: null,
    progressPercent: null,
    estimateSpeed: null,
    estimateCompletionTime: null,
    actualTimeCompleted: null,
  }) satisfies ReassignmentState;

const leaderThrottle = (value: string) =>
  ({
    name: 'leader.replication.throttled.replicas',
    value,
    source: 'DYNAMIC_TOPIC_CONFIG',
    type: 'LIST',
    isExplicitlySet: true,
    isDefaultValue: false,
    isReadOnly: false,
    isSensitive: false,
    synonyms: undefined,
    currentValue: value,
  }) satisfies ConfigEntryExtended;

function serveTopicConfigs(entries: Record<string, ConfigEntryExtended[]>) {
  const patches: PatchConfigsRequest[] = [];
  server.use(
    http.get<{ topicName: string }>(restUrl('/topics/:topicName/configuration'), ({ params: { topicName } }) =>
      HttpResponse.json({
        topicDescription: { topicName, configEntries: entries[topicName], error: null },
      } satisfies TopicConfigResponse)
    ),
    http.patch<never, PatchConfigsRequest>(restUrl('/operations/configs'), async ({ request }) => {
      patches.push(await request.json());
      return HttpResponse.json({ patchedConfigs: [] });
    })
  );
  return patches;
}

const throttle = () => screen.findByRole('checkbox', { name: /throttle reassignment/iu });
const noop = () => undefined;

test('reads the throttle of each reassignment it opens, and applies to that topic', async () => {
  const patches = serveTopicConfigs({ throttled: [leaderThrottle('0:1')], unthrottled: [] });
  const user = userEvent.setup();
  const { rerender } = render(<ReassignmentDetailsDialog onClose={noop} state={reassignmentOf('throttled')} />);
  expect(await throttle()).toBeChecked();

  rerender(<ReassignmentDetailsDialog onClose={noop} state={null} />);
  rerender(<ReassignmentDetailsDialog onClose={noop} state={reassignmentOf('unthrottled')} />);
  expect(await throttle()).not.toBeChecked();

  await user.click(await throttle());
  await user.click(screen.getByRole('button', { name: 'Apply & Close' }));

  await waitFor(() =>
    expect(patches.flatMap(({ resources }) => resources)).toEqual([
      expect.objectContaining({
        resourceName: 'unthrottled',
        configs: [
          expect.objectContaining({ name: 'leader.replication.throttled.replicas', value: '0:1' }),
          expect.objectContaining({ name: 'follower.replication.throttled.replicas', value: '0:2' }),
        ],
      }),
    ])
  );
});

test('ignores a throttle on brokers that are not moving', async () => {
  serveTopicConfigs({ orders: [leaderThrottle('0:3,1:1')] });
  render(<ReassignmentDetailsDialog onClose={noop} state={reassignmentOf('orders')} />);

  expect(await throttle()).not.toBeChecked();
});
