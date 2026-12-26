/**
 * Copyright 2022 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { config } from 'config';

import DeleteRecordsModal from './delete-records-modal';
import type { Topic } from '../../../../state/rest-interfaces';

const testTopic: Topic = {
  allowedActions: ['all'],
  cleanupPolicy: 'compact',
  partitionCount: 3,
  replicationFactor: 3,
  isInternal: false,
  documentation: 'UNKNOWN',
  topicName: 'test_topic',
  logDirSummary: {
    totalSizeBytes: 1024,
    hint: null,
    replicaErrors: [],
  },
};

const testPartition = {
  id: 0,
  waterMarkLow: 0,
  waterMarkHigh: 10,
  leader: 1,
  replicas: [1],
  inSyncReplicas: [1],
  offlineReplicas: [],
  partitionLogDirs: [],
};

describe('the DeleteRecordsModal', () => {
  afterEach(() => rs.restoreAllMocks());

  test('renders all expected elements in step 1', () => {
    const originalFetch = config.fetch;
    rs.spyOn(config, 'fetch').mockImplementation((input, init) => {
      if (input === `${config.restBasePath}/topics/test_topic/partitions` && (init?.method ?? 'GET') === 'GET') {
        return Promise.resolve(Response.json({ partitions: [] }));
      }
      return originalFetch(input, init);
    });
    render(
      <DeleteRecordsModal afterClose={rs.fn()} onCancel={rs.fn()} onFinish={rs.fn()} topic={testTopic} visible={true} />
    );

    expect(screen.getByText('Delete records in topic')).toBeInTheDocument();
    expect(screen.getByText('All Partitions')).toBeInTheDocument();
    expect(screen.getByText('Specific Partition')).toBeInTheDocument();
    expect(screen.getByText('Choose End Offset')).toBeInTheDocument();
  });

  describe('when the deletion cannot run', () => {
    const onCancel = rs.fn();
    const openOffsetStep = async (respond: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
      rs.spyOn(config, 'fetch').mockImplementation((input, init) => {
        const url = String(input);
        return Promise.resolve(
          url.endsWith('/topics/test_topic/partitions')
            ? Response.json({ topicName: 'test_topic', partitions: [testPartition] })
            : respond(url, init)
        );
      });
      const user = userEvent.setup();
      render(
        <DeleteRecordsModal afterClose={rs.fn()} onCancel={onCancel} onFinish={rs.fn()} topic={testTopic} visible />
      );
      await user.click(screen.getByText('All Partitions'));
      await user.click(screen.getByRole('button', { name: 'Choose End Offset' }));
      return user;
    };

    test('shows why the offset lookup failed and lets the user leave', async () => {
      const user = await openOffsetStep(() =>
        Response.json({ statusCode: 503, message: 'broker 2 is unavailable' }, { status: 503 })
      );
      await user.click(screen.getByText('Timestamp'));
      await user.type(screen.getByPlaceholderText('Enter unix timestamp'), '1{Enter}');

      await user.click(screen.getByRole('button', { name: 'Delete Records' }));

      expect(await screen.findByText(/broker 2 is unavailable/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Ok' })).toBeEnabled();
    });

    test('deletes nothing when the lookup failed for one partition', async () => {
      const deleteRequests: string[] = [];
      const user = await openOffsetStep((url, init) => {
        if (init?.method === 'DELETE') {
          deleteRequests.push(url);
        }
        // Offset -1 asks the delete request for every record in the partition.
        const failed = { partitionId: 1, offset: -1, timestamp: 1, error: 'broker 2 is unavailable' };
        return Response.json({
          topicOffsets: [
            { topicName: 'test_topic', partitions: [{ partitionId: 0, offset: 4, timestamp: 1 }, failed] },
          ],
        });
      });
      await user.click(screen.getByText('Timestamp'));
      await user.type(screen.getByPlaceholderText('Enter unix timestamp'), '1{Enter}');

      await user.click(screen.getByRole('button', { name: 'Delete Records' }));

      expect(await screen.findByText(/No records were deleted.*partition 1: broker 2 is unavailable/)).toBeVisible();
      expect(deleteRequests).toEqual([]);
    });

    test('says why the delete request itself failed', async () => {
      const user = await openOffsetStep(() =>
        Response.json({ statusCode: 503, message: 'no controller' }, { status: 503 })
      );
      await user.click(screen.getByText('High Watermark'));

      await user.click(screen.getByRole('button', { name: 'Delete Records' }));

      expect(await screen.findByText(/no controller/)).toBeVisible();
      expect(screen.queryByText(/You are not allowed/)).not.toBeInTheDocument();
    });

    test('stays open while the request runs, so its result has somewhere to show', async () => {
      const { promise, resolve } = Promise.withResolvers<Response>();
      const user = await openOffsetStep(() => promise);
      await user.click(screen.getByText('High Watermark'));
      await user.click(screen.getByRole('button', { name: 'Delete Records' }));

      await user.keyboard('{Escape}');
      expect(onCancel).not.toHaveBeenCalled();

      resolve(Response.json({ statusCode: 503, message: 'no controller' }, { status: 503 }));
      expect(await screen.findByText(/no controller/)).toBeVisible();
      await user.keyboard('{Escape}');
      expect(onCancel).toHaveBeenCalledOnce();
    });

    test('lets the user leave after the delete request is refused', async () => {
      const user = await openOffsetStep(() =>
        Response.json({ statusCode: 403, message: 'not authorized' }, { status: 403 })
      );
      await user.click(screen.getByText('High Watermark'));

      await user.click(screen.getByRole('button', { name: 'Delete Records' }));

      expect(await screen.findByText(/You are not allowed to delete records/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Ok' })).toBeEnabled();
    });
  });
});
