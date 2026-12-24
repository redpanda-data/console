import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { spyOnToasts } from 'test-toasts';
import { act, render, screen, waitFor, within } from 'test-utils';

import KafkaConnectorDetails from './connector-details';
import { type MessageSearchRequest, useApiStore } from '../../../state/backend-api';
import { ConnectClusterStore } from '../../../state/connect/state';
import type {
  ClusterConnectorInfo,
  ClusterConnectors,
  Payload,
  Topic,
  TopicMessage,
} from '../../../state/rest-interfaces';
import { CompressionType } from '../../../state/rest-interfaces';
import { decodeBase64 } from '../../../utils/utils';

/** Every search the page started, in order; each stays open until stopped or finished, like the real stream. */
const { logSearches } = rs.hoisted(() => ({ logSearches: [] as FakeLogSearch[] }));

rs.mock('../../../state/backend-api', () => ({
  ...rs.requireActual<typeof import('../../../state/backend-api')>('../../../state/backend-api'),
  createMessageSearch: createFakeLogSearch,
}));

type FakeLogSearch = ReturnType<typeof createFakeLogSearch>;

function createFakeLogSearch() {
  const { promise, resolve, reject } = Promise.withResolvers<TopicMessage[]>();
  const search = {
    messages: [] as TopicMessage[],
    searchRequest: null as MessageSearchRequest | null,
    startSearch: rs.fn((request: MessageSearchRequest) => {
      search.searchRequest = request;
      return promise;
    }),
    // A stopped stream still resolves, with what it had read so far.
    stopSearch: rs.fn(() => resolve(search.messages)),
    fail: (message: string) => reject(new Error(message)),
    finish: (messages: TopicMessage[]) => resolve(messages),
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
  return decodeBase64(request.filterInterpreterCode);
}

const textPayload = (text: string): Payload => ({
  payload: text,
  isPayloadNull: false,
  encoding: 'text',
  schemaId: 0,
  size: text.length,
});

const logRecord = (value: Payload): TopicMessage => ({
  partitionID: 0,
  offset: 7,
  timestamp: 1_700_000_000_000,
  compression: CompressionType.Uncompressed,
  isTransactional: false,
  headers: [],
  key: textPayload('example'),
  value,
  valueJson: JSON.stringify(value.payload),
  valueBinHexPreview: '',
  keyJson: '"example"',
  keyBinHexPreview: '',
});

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
  private readonly remoteConnectors = ['example', 'other', '東京 "orders"'].map(connectorNamed);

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
  expect(exampleSearch?.stopSearch).toHaveBeenCalled();
});

test('refreshing the logs stops the running search and starts a new one', async () => {
  const user = userEvent.setup();
  await openExampleLogs(user);
  const firstSearch = logSearches.at(-1);

  await user.click(screen.getByRole('button', { name: 'Refresh logs' }));

  expect(logSearches.at(-1)).not.toBe(firstSearch);
  expect(firstSearch?.stopSearch).toHaveBeenCalled();
  expect(lastLogFilter()).toBe('return key == "example";');
});

test('a stopped log search finishing late does not end the one that replaced it', async () => {
  const user = userEvent.setup();
  await openExampleLogs(user);

  await user.click(screen.getByRole('button', { name: 'Refresh logs' }));

  expect(logSearches[0].stopSearch).toHaveBeenCalled();
  expect(screen.queryByText('No messages')).not.toBeInTheDocument();
});

/** Expands a record the stream sent truncated, and loads it in full. */
async function loadLargeRecord(user: ReturnType<typeof userEvent.setup>) {
  logSearches[0].messages.push(logRecord({ ...textPayload(''), isPayloadTooLarge: true }));
  await user.click(await screen.findByRole('button', { name: 'Expand row' }));
  await user.click(screen.getByTestId('load-anyway-button'));
  await act(() => logSearches[1].finish([logRecord(textPayload('the whole stack trace'))]));
  expect(screen.queryByTestId('load-anyway-button')).not.toBeInTheDocument();
}

test('says that the log search failed instead of only showing an empty table', async () => {
  const user = userEvent.setup();
  await openExampleLogs(user);

  act(() => logSearches.at(-1)?.fail('broker unavailable'));

  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load logsbroker unavailable');
});

test('a large log record stays loaded after "Load anyway"', async () => {
  const user = userEvent.setup();
  await openExampleLogs(user);
  await loadLargeRecord(user);

  // The next record re-renders the table from the stream, which still holds the truncated one.
  logSearches[0].messages.push({ ...logRecord(textPayload('a later record')), offset: 8 });
  expect(await screen.findByText(/a later record/)).toBeInTheDocument();
  expect(screen.queryByTestId('load-anyway-button')).not.toBeInTheDocument();
});

test('asks for the logs of a connector whose name has quotes and non-Latin characters', async () => {
  const user = userEvent.setup();
  render(<KafkaConnectorDetails clusterName="cluster" connector='東京 "orders"' matchedPath="/" />);
  await user.click(await screen.findByRole('tab', { name: 'Logs' }));

  expect(lastLogFilter()).toBe('return key == "東京 \\"orders\\"";');
});

/** A cluster that accepts a pause but keeps reporting the connector as running, as Kafka Connect does at first. */
function mockSlowCluster() {
  const store = new LoadedConnectClusterStore();
  rs.spyOn(store, 'canEdit', 'get').mockReturnValue(true);
  rs.spyOn(store, 'validateConnectorState').mockReturnValue(true);
  rs.mocked(ConnectClusterStore.getInstance).mockReturnValue(store);
  const pauseConnector = rs.fn(() => Promise.resolve());
  useApiStore.setState({ pauseConnector });
  return pauseConnector;
}

test('says "Paused" while the cluster still reports the connector as running', async () => {
  const user = userEvent.setup();
  const toasts = spyOnToasts();
  const pauseConnector = mockSlowCluster();
  render(<KafkaConnectorDetails clusterName="cluster" connector="example" matchedPath="/" />);

  await user.click(await screen.findByRole('button', { name: 'Pause' }));
  await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes' }));

  await waitFor(() => expect(toasts).toHaveBeenCalled());
  expect(pauseConnector).toHaveBeenCalledWith('cluster', 'example');
  const { container } = render(toasts.mock.calls[0][0].description as ReactElement);
  expect(container).toHaveTextContent('Paused connector example');
});
