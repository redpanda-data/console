import { expect, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { restUrl, setupRestServer } from 'backend.test-utils';
import { HttpResponse, http } from 'msw';
import { useState } from 'react';
import type { ClusterInfoResponse, Partition } from 'state/rest-interfaces';
import { render, screen } from 'test-utils';

import { SelectPartitionTable } from './select-partition-table';

setupRestServer(
  http.get(restUrl('/cluster'), () =>
    HttpResponse.json({
      clusterInfo: { brokers: [], controllerId: 0, kafkaVersion: '3.0' },
    } satisfies ClusterInfoResponse)
  )
);

const partition = (id: number) =>
  ({
    id,
    topicName: 'orders',
    partitionError: null,
    replicas: [1],
    offlineReplicas: [],
    inSyncReplicas: [1],
    leader: 1,
    partitionLogDirs: [],
    waterMarksError: null,
    waterMarkLow: 0,
    waterMarkHigh: 0,
    replicaSize: 1024,
    hasErrors: false,
  }) satisfies Partition;
const partitions = [partition(0), partition(1)];

function SelectablePartitions() {
  const [selected, setSelected] = useState<number[]>([]);
  return (
    <SelectPartitionTable
      onSelect={(id, isSelected) =>
        setSelected((current) => (isSelected ? [...current, id] : current.filter((other) => other !== id)))
      }
      selected={selected}
      topicPartitions={partitions}
    />
  );
}

test('toggles one partition and keeps keyboard focus on it', async () => {
  const user = userEvent.setup();
  render(<SelectablePartitions />);
  const second = screen.getByRole('checkbox', { name: 'Select partition 1' });

  await user.click(second);
  expect(second).toBeChecked();
  expect(second).toHaveFocus();
  expect(screen.getByRole('checkbox', { name: 'Select partition 0' })).not.toBeChecked();

  await user.keyboard(' ');
  expect(second).not.toBeChecked();
});
