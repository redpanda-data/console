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
import { createClient, createRouterTransport } from '@connectrpc/connect';
import { createAsyncIterable } from '@connectrpc/connect/protocol';
import { beforeEach, describe, expect, test } from '@rstest/core';
import { restUrl, serveConsole, setupRestServer } from 'backend.test-utils';
import { config } from 'config';
import { HttpResponse, http } from 'msw';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { ClusterStatusService } from 'protogen/redpanda/api/console/v1alpha1/cluster_status_pb';
import { DebugBundleService } from 'protogen/redpanda/api/console/v1alpha1/debug_bundle_pb';
import { ListMessagesResponseSchema } from 'protogen/redpanda/api/console/v1alpha1/list_messages_pb';
import { overrideForTest } from 'scoped-override.test-utils';
import { useApiStore } from 'state/backend-api';
import type { GetTopicsResponse, Topic, TopicAction } from 'state/rest-interfaces';
import { renderOnRoute, screen } from 'test-utils';

import TopicDetails from './topic-details';

const TOPIC_NAME = 'orders';

const makeTopic = (allowedActions: TopicAction[] | undefined) =>
  ({
    topicName: TOPIC_NAME,
    isInternal: false,
    partitionCount: 1,
    replicationFactor: 1,
    cleanupPolicy: 'delete',
    documentation: 'NOT_CONFIGURED',
    logDirSummary: { totalSizeBytes: 0, replicaErrors: null, hint: null },
    allowedActions,
  }) satisfies Topic;

const server = setupRestServer(
  http.get(restUrl(`/topics/${TOPIC_NAME}/partitions`), () =>
    HttpResponse.json({ topicName: TOPIC_NAME, partitions: [] })
  ),
  http.get(restUrl(`/topics/${TOPIC_NAME}/configuration`), () =>
    HttpResponse.json({ topicDescription: { topicName: TOPIC_NAME, configEntries: [], error: null } })
  )
);

async function openTopic(allowedActions?: TopicAction[]) {
  server.use(
    http.get(restUrl('/topics'), () =>
      HttpResponse.json({ topics: [makeTopic(allowedActions)] } satisfies GetTopicsResponse)
    )
  );
  const searchedTopics: string[] = [];
  serveConsole({
    listMessages: ({ topic }) => {
      searchedTopics.push(topic);
      return createAsyncIterable([
        create(ListMessagesResponseSchema, { controlMessage: { case: 'done', value: { elapsedMs: 5n } } }),
      ]);
    },
  });
  await renderOnRoute(
    <NuqsTestingAdapter hasMemory>
      <TopicDetails matchedPath={`/topics/${TOPIC_NAME}`} topicName={TOPIC_NAME} />
    </NuqsTestingAdapter>,
    `/topics/${TOPIC_NAME}`
  );
  return searchedTopics;
}

describe('the TopicDetails messages tab', () => {
  beforeEach(() => {
    useApiStore.setState({ topics: null });
    const transport = createRouterTransport(({ service }) => {
      service(ClusterStatusService, {
        getKafkaAuthorizerInfo: () => ({}),
        getConsoleInfo: () => ({}),
        getKafkaInfo: () => ({}),
        getRedpandaInfo: () => ({}),
        getKafkaConnectInfo: () => ({}),
        getSchemaRegistryInfo: () => ({}),
      });
      service(DebugBundleService, { getClusterHealth: () => ({}) });
    });
    overrideForTest(config, {
      clusterStatusClient: createClient(ClusterStatusService, transport),
      debugBundleClient: createClient(DebugBundleService, transport),
      featureFlags: { ...config.featureFlags, enableNewTopicMessagesPage: true },
    });
  });

  test('explains the missing permission instead of searching a topic the user cannot read', async () => {
    const searchedTopics = await openTopic(['seeTopic', 'viewPartitions', 'viewConsumers', 'viewConfig']);

    expect(await screen.findByText('Not authorized to read messages')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Messages' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('topic-messages-view')).not.toBeInTheDocument();
    expect(searchedTopics).toEqual([]);
  });

  test('shows the messages of a topic the user can read', async () => {
    await openTopic();

    expect(await screen.findByTestId('topic-messages-view')).toBeInTheDocument();
    expect(screen.queryByTestId('topic-tab-permission-notice')).not.toBeInTheDocument();
  });
});
