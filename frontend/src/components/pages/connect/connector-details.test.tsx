import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';

import { KafkaConnectorDetails } from './connector-details';
import { TabKafkaConnect } from './kafka-connect-tab';
import { appGlobal } from '../../../state/app-global';
import { type MessageSearchRequest, useApiStore } from '../../../state/backend-api';
import { ConnectClusterStore } from '../../../state/connect/state';
import type { Topic, TopicMessage } from '../../../state/rest-interfaces';
import { act, render, screen } from '../../../test-utils';
import type { ClusterConnectorInfo, ClusterConnectors } from '../../../types/kafka-connect';

/** Stopped searches can settle after the next search has started. */
const { logSearches } = rs.hoisted(() => ({ logSearches: [] as FakeLogSearch[] }));

rs.mock('../../../state/backend-api', () => ({
  ...rs.requireActual<typeof import('../../../state/backend-api')>('../../../state/backend-api'),
  createMessageSearch: createFakeLogSearch,
}));

type FakeLogSearch = ReturnType<typeof createFakeLogSearch>;

function createFakeLogSearch() {
  const { promise, resolve } = Promise.withResolvers<TopicMessage[]>();
  const search = {
    finish: () => resolve([]),
    messages: [] as TopicMessage[],
    searchRequest: null as MessageSearchRequest | null,
    startSearch: rs.fn((request: MessageSearchRequest) => {
      search.searchRequest = request;
      return promise;
    }),
    stopSearch: rs.fn(),
  };
  logSearches.push(search);
  return search;
}

/** The decoded backend filter of the most recent log search. */
function lastLogFilter() {
  const request = logSearches.at(-1)?.searchRequest;
  if (!request) {
    throw new Error('No log search was started');
  }
  return atob(request.filterInterpreterCode);
}

const connectorNamed = (name: string): ClusterConnectorInfo => ({
  name,
  class: 'org.example.Sink',
  config: {},
  type: 'sink',
  topic: 'orders',
  state: 'RUNNING',
  status: 'HEALTHY',
  errors: [],
  totalTasks: 0,
  runningTasks: 0,
  tasks: [],
  jsonConfig: '{}',
});

/** A cluster store that has already loaded `example` and `other`. */
class LoadedConnectClusterStore extends ConnectClusterStore {
  private readonly remoteConnectors = [connectorNamed('example'), connectorNamed('other')];

  constructor() {
    super('cluster');
    this.isInitialized = true;
    // No installed plugins, so no connector has a config form to load.
    this.additionalClusterInfo = { clusterName: 'cluster', host: '', clusterVersion: '', plugins: [] };
  }

  override get cluster(): ClusterConnectors | null {
    return null;
  }

  override setup() {
    return Promise.resolve();
  }

  override getRemoteConnector(connectorName: string) {
    return this.remoteConnectors.find((c) => c.name === connectorName);
  }
}

const logsTopic: Topic = {
  topicName: '__redpanda.connectors_logs',
  isInternal: true,
  partitionCount: 1,
  replicationFactor: 1,
  cleanupPolicy: 'delete',
  documentation: 'NOT_CONFIGURED',
  logDirSummary: { totalSizeBytes: 0, replicaErrors: null, hint: null },
  allowedActions: undefined,
};

const initialApiState = useApiStore.getState();

beforeEach(() => {
  rs.spyOn(ConnectClusterStore, 'getInstance').mockReturnValue(new LoadedConnectClusterStore());
  useApiStore.setState({
    topics: [logsTopic],
    refreshConnectClusters: rs.fn(() => Promise.resolve()),
    refreshTopics: rs.fn(),
  });
});

afterEach(() => {
  // The page is still mounted and subscribed when this runs.
  act(() => {
    useApiStore.setState(initialApiState, true);
  });
  rs.restoreAllMocks();
  logSearches.length = 0;
});

/** Opens the Logs tab of connector `example`. */
async function openExampleLogs(user: ReturnType<typeof userEvent.setup>) {
  const view = render(<KafkaConnectorDetails clusterName="cluster" connector="example" matchedPath="/" />);
  await user.click(await screen.findByRole('tab', { name: 'Logs' }));
  expect(lastLogFilter()).toBe('return key == "example";');
  return view;
}

test('restarts the log search for the connector the page now shows', async () => {
  const user = userEvent.setup();
  const { rerender } = await openExampleLogs(user);
  const exampleSearch = logSearches.at(-1);

  rerender(<KafkaConnectorDetails clusterName="cluster" connector="other" matchedPath="/" />);

  expect(lastLogFilter()).toBe('return key == "other";');
  expect(exampleSearch?.stopSearch).toHaveBeenCalledWith();
});

test('refreshing the logs stops the running search and starts a new one', async () => {
  const user = userEvent.setup();
  await openExampleLogs(user);
  const firstSearch = logSearches.at(-1);

  await user.click(screen.getByRole('button', { name: 'Refresh logs' }));

  expect(logSearches.at(-1)).not.toBe(firstSearch);
  expect(firstSearch?.stopSearch).toHaveBeenCalledWith();
  expect(lastLogFilter()).toBe('return key == "example";');
});

test('a stopped log search cannot mark its replacement complete', async () => {
  const user = userEvent.setup();
  await openExampleLogs(user);
  await user.click(screen.getByRole('button', { name: 'Refresh logs' }));
  const [stopped, current] = logSearches;

  await act(() => stopped.finish());
  expect(screen.queryByText('No messages')).not.toBeInTheDocument();

  await act(() => current.finish());
  expect(await screen.findByText('No messages')).toBeInTheDocument();
});

function clusterWithTask(): ClusterConnectors {
  return {
    clusterName: 'west coast',
    clusterAddress: 'broker:9092',
    clusterInfo: { version: '3.9.0', commit: 'example', kafka_cluster_id: 'demo' },
    totalConnectors: 1,
    runningConnectors: 1,
    allowedActions: ['all'],
    connectors: [
      {
        ...connectorNamed('orders/archive'),
        totalTasks: 1,
        runningTasks: 1,
        tasks: [{ taskId: 0, state: 'RUNNING', workerId: 'worker:8083' }],
      },
    ],
  };
}

test('reaches a connector from Tasks with Tab and Enter, encoding each route segment', async () => {
  const user = userEvent.setup();
  const navigate = rs.spyOn(appGlobal, 'historyPush').mockReturnValue(undefined);
  useApiStore.setState({ connectConnectors: { isConfigured: true, clusters: [clusterWithTask()] } });
  render(<TabKafkaConnect />);
  await user.click(screen.getByRole('tab', { name: 'Tasks' }));
  screen.getByRole('button', { name: 'Worker' }).focus();
  await user.tab();
  expect(screen.getByRole('button', { name: 'orders/archive' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(navigate).toHaveBeenCalledWith('/connect-clusters/west%20coast/orders%2Farchive');
});
