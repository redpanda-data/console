import { afterEach, beforeEach, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { render, screen } from 'test-utils';

import CreateConnector from './create-connector';
import { useApiStore } from '../../../state/backend-api';
import type { ClusterConnectors, ConnectorValidationResult } from '../../../state/rest-interfaces';

rs.mock('./dynamic-ui/components', () => ({ ConfigPage: NoConfigPage }));
rs.mock('../../misc/kowl-editor', () => ({ default: PlainEditor }));

function NoConfigPage() {
  return null;
}

function PlainEditor({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <textarea aria-label="Connector config" onChange={(e) => onChange(e.target.value)} value={value} />;
}

const cluster: ClusterConnectors = {
  clusterName: 'cluster',
  clusterAddress: '',
  clusterInfo: { version: '', commit: '', kafka_cluster_id: '' },
  totalConnectors: 0,
  runningConnectors: 0,
  connectors: [],
  allowedActions: ['all'],
};

const validConfig: ConnectorValidationResult = { name: '', configs: [], steps: [] };

const initialApiState = useApiStore.getState();
const validateConnectorConfig = rs.fn(() => Promise.resolve(validConfig));

beforeEach(() => {
  useApiStore.setState({
    connectConnectors: { isConfigured: true, clusters: [cluster] },
    connectAdditionalClusterInfo: new Map([
      ['cluster', { clusterName: 'cluster', host: '', clusterVersion: '', plugins: [{ class: 'Sink', type: 'sink' }] }],
    ]),
    refreshConnectClusters: rs.fn(() => Promise.resolve()),
    refreshClusterAdditionalInfo: rs.fn(() => Promise.resolve()),
    validateConnectorConfig,
  });
});

afterEach(() => {
  useApiStore.setState(initialApiState, true);
  validateConnectorConfig.mockReset();
});

async function openReviewStep(user: ReturnType<typeof userEvent.setup>) {
  render(<CreateConnector clusterName="cluster" matchedPath="/" />);
  await user.click(await screen.findByRole('radio'));
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await user.clear(await screen.findByRole('textbox', { name: 'Connector config' }));
  await user.paste('{"name":"orders-sink"}');
}

test('a validation request that fails is reported, and leaves the wizard usable', async () => {
  const user = userEvent.setup();
  await openReviewStep(user);
  validateConnectorConfig.mockRejectedValue(new Error('connect cluster unreachable'));

  await user.click(screen.getByRole('button', { name: 'Create' }));

  expect(await screen.findByText('Validation attempt failed')).toBeInTheDocument();
  expect(screen.getByText(/connect cluster unreachable/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
});
