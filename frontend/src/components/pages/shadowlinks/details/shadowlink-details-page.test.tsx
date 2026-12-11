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

import { ShadowLink_State } from '@buf/redpandadata_cloud.bufbuild_es/redpanda/api/controlplane/v1/shadow_link_pb';
import {
  getShadowLink as getControlplaneLink,
  listShadowLinks as listControlplaneLinks,
} from '@buf/redpandadata_cloud.connectrpc_query-es/redpanda/api/controlplane/v1/shadow_link-ShadowLinkService_connectquery';
import { createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { connectHandlers, setupRestServer } from 'backend.test-utils';
import type { ShadowLinkSource } from 'components/cluster-fence/shadow-link-topology';
import { config } from 'config';
import {
  getShadowLink,
  listShadowLinkTopics,
} from 'protogen/redpanda/api/dataplane/v1/shadowlink-ShadowLinkService_connectquery';
import { ShadowLinkState, ShadowTopicState } from 'protogen/redpanda/core/admin/v2/shadow_link_pb';
import { overrideForTest } from 'scoped-override.test-utils';
import { useClusterFenceStore } from 'stores/cluster-fence-store';
import { act, cleanup, renderOnRoute, screen } from 'test-utils';

import { ShadowLinkDetailsPage } from './shadowlink-details-page';

const CONTROLPLANE = 'https://controlplane.test';
const EVERY_TOPIC = -1;
const LINK = { id: 'orders-dr-id', name: 'orders-dr', shadowRedpandaId: 'dr', state: ShadowLink_State.ACTIVE };

const FENCED_SOURCE: ShadowLinkSource = {
  kind: 'cloud',
  clusterId: 'prod',
  clusterName: 'prod',
  fence: { status: 'known', state: 'fenced', revision: 3n, exemptPrincipals: [], allowAllReads: true, brokers: [] },
};

const unavailable: (reason: 'error' | 'unsupported' | 'no-leader') => ShadowLinkSource = (reason) => ({
  kind: 'cloud',
  clusterId: 'prod',
  clusterName: 'prod',
  fence: { status: 'unavailable', reason },
});

const hostWith = (source: ShadowLinkSource | undefined, resolving = false) =>
  useClusterFenceStore.setState({
    topology: {
      clusterName: 'dr',
      readers: [],
      sources: source ? { 'orders-dr': source } : {},
      resolving,
      readersIncomplete: false,
    },
  });

const server = setupRestServer();

const runIn = (values: Pick<typeof config, 'jwt'>, clusterFencing: boolean) =>
  overrideForTest(config, {
    ...values,
    clusterId: LINK.shadowRedpandaId,
    controlplaneUrl: CONTROLPLANE,
    featureFlags: { ...config.featureFlags, enableClusterFencing: clusterFencing },
  });

async function openDetails(search: string) {
  const readinessReads: string[] = [];
  const transport = createRouterTransport(({ rpc }) => {
    rpc(getShadowLink, ({ name }) => ({ shadowLink: { name, uid: LINK.id, state: ShadowLinkState.ACTIVE } }));
    rpc(listShadowLinkTopics, ({ shadowLinkName, pageSize }) => {
      if (pageSize === EVERY_TOPIC) {
        readinessReads.push(shadowLinkName);
      }
      return { shadowTopics: [{ topicName: 'orders', state: ShadowTopicState.ACTIVE, totalLag: 0n }] };
    });
  });
  const user = userEvent.setup();
  await renderOnRoute(<ShadowLinkDetailsPage />, `/shadowlinks/${LINK.name}${search}`, { transport });
  await screen.findByRole('button', { name: /^fail ?over all topics$/iu });
  return { user, readinessReads };
}

const expectPageAsBefore = async ({ user, readinessReads }: Awaited<ReturnType<typeof openDetails>>) => {
  expect(screen.queryByTestId('failover-tab-trigger')).not.toBeInTheDocument();
  expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
  expect(readinessReads).toEqual([]);

  await user.click(screen.getByRole('button', { name: 'Failover all topics' }));
  expect(await screen.findByText('Confirm Failover', { selector: 'h2' })).toBeVisible();
};

describe('the ShadowLinkDetailsPage', () => {
  beforeEach(() => {
    useClusterFenceStore.setState({ topology: null });
    runIn({ jwt: 'test-token' }, true);
    server.use(
      ...connectHandlers(CONTROLPLANE, ({ rpc }) => {
        rpc(listControlplaneLinks, () => ({ shadowLinks: [LINK] }));
        rpc(getControlplaneLink, () => ({ shadowLink: LINK }));
      })
    );
  });

  test('in Cloud with cluster fencing off, looks and fetches exactly as before', async () => {
    runIn({ jwt: 'test-token' }, false);
    hostWith(FENCED_SOURCE);
    await expectPageAsBefore(await openDetails('?tab=failover'));
  });

  test('with cluster fencing on and the source’s fence readable, adds the Failover tab and checks readiness', async () => {
    hostWith(FENCED_SOURCE);
    const { user, readinessReads } = await openDetails('?tab=failover');

    expect(screen.getByTestId('failover-tab-trigger')).toHaveTextContent('Failover');
    expect(screen.getByTestId('failover-tab')).toBeVisible();
    await expect.poll(() => readinessReads).toEqual(['orders-dr']);

    await user.click(screen.getByRole('button', { name: 'Fail over all topics' }));
    expect(await screen.findByTestId('failover-readiness')).toBeVisible();
  });

  test('keeps the lag fresh every 3 seconds while the Failover tab is open', async () => {
    rs.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    hostWith(FENCED_SOURCE);
    const { readinessReads } = await openDetails('?tab=failover');
    await expect.poll(() => readinessReads).toHaveLength(1);

    rs.advanceTimersByTime(3000);

    await expect.poll(() => readinessReads).toHaveLength(2);
  });

  test.each([
    [
      'self-hosted, with no link list to find the source',
      () => {
        runIn({ jwt: undefined }, true);
      },
    ],
    ['the source is outside Cloud', () => hostWith({ kind: 'external', bootstrapServers: ['kafka:9092'] })],
    ['the source’s fence can’t be read', () => hostWith(unavailable('unsupported'))],
    ['the source couldn’t be resolved', () => hostWith(undefined)],
    ['the source was already unreadable when the page opened', () => hostWith(unavailable('no-leader'))],
  ])('with cluster fencing on but %s, the page is as before', async (_label, arrange) => {
    arrange();
    await expectPageAsBefore(await openDetails('?tab=failover'));
  });

  describe('once the source’s fence has been read', () => {
    const sourceBecomes = (reason: 'error' | 'unsupported') => act(() => hostWith(unavailable(reason)));

    test('a passing read failure keeps the Failover tab and the guided failover', async () => {
      hostWith(FENCED_SOURCE);
      await openDetails('?tab=failover');
      sourceBecomes('error');

      expect(screen.getByTestId('failover-tab-trigger')).toBeInTheDocument();
      expect(screen.getByTestId('failover-tab')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Fail over all topics' })).toBeVisible();
    });

    test('a source that says it doesn’t support fencing falls back to the page as before', async () => {
      hostWith(FENCED_SOURCE);
      await openDetails('?tab=failover');
      sourceBecomes('unsupported');

      expect(screen.queryByTestId('failover-tab-trigger')).not.toBeInTheDocument();
      expect(screen.getByTestId('overview-tab')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('button', { name: 'Failover all topics' })).toBeVisible();
    });
  });

  describe('a tab the user picked', () => {
    test('stays open when the Failover tab appears', async () => {
      hostWith(undefined, true);
      const { user } = await openDetails('');
      await user.click(screen.getByTestId('tasks-tab'));
      act(() => hostWith(FENCED_SOURCE));

      expect(screen.getByTestId('failover-tab-trigger')).toBeInTheDocument();
      expect(screen.getByTestId('tasks-tab')).toHaveAttribute('aria-selected', 'true');
    });

    test('stays open when the Failover tab goes', async () => {
      hostWith(FENCED_SOURCE);
      const { user } = await openDetails('');
      await user.click(screen.getByTestId('configuration-tab'));
      act(() => hostWith(unavailable('unsupported')));

      expect(screen.queryByTestId('failover-tab-trigger')).not.toBeInTheDocument();
      expect(screen.getByTestId('configuration-tab')).toHaveAttribute('aria-selected', 'true');
    });
  });

  test('while the source is still resolving, only a link to the Failover tab shows it', async () => {
    hostWith(undefined, true);
    await openDetails('?tab=failover');
    expect(screen.getByTestId('failover-tab')).toBeInTheDocument();
    cleanup();

    await openDetails('');
    expect(screen.queryByTestId('failover-tab-trigger')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Failover all topics' })).toBeVisible();
  });
});
