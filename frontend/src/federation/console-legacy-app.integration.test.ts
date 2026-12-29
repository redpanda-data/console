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

import { describe, expect, onTestFinished, test } from '@rstest/core';
import { waitFor } from '@testing-library/react';
import { config } from 'config';
import { overrideForTest } from 'scoped-override.test-utils';
import { useClusterFenceStore } from 'stores/cluster-fence-store';

import createConsoleCompatElement from './console-legacy-app';
import type { ConsoleAppProps } from './types';

function signedOutHost() {
  overrideForTest(config, config);
  const before = useClusterFenceStore.getState();
  onTestFinished(() => useClusterFenceStore.setState(before, true));
  return (props: Partial<ConsoleAppProps> = {}) =>
    createConsoleCompatElement({
      clusterId: 'cluster-1',
      config: {},
      getAccessToken: () => Promise.reject(new Error('host signed out')),
      ...props,
    });
}

async function mountedIn({ ref }: ReturnType<typeof createConsoleCompatElement>) {
  const dom = document.createElement('div');
  ref(dom);
  await waitFor(() => expect(dom).toHaveTextContent('Failed to initialize Console: host signed out'));
  return dom;
}

describe('the Console legacy Module Federation app expose', () => {
  test('returns a React 18 element shape without calling React hooks', () => {
    const element = signedOutHost()();

    expect(element.$$typeof).toBe(Symbol.for('react.element'));
    expect(element.type).toBe('div');
    expect(element.props.style).toEqual({ height: '100%', width: '100%' });
    expect(typeof element.ref).toBe('function');
  });

  test('keeps the mounted app through React ref churn on a host re-render, and applies the new props', async () => {
    const element = signedOutHost();
    const openCluster = () => undefined;
    const first = element();
    const dom = await mountedIn(first);
    const mounted = dom.firstElementChild;

    first.ref(null);
    element({ onOpenCluster: openCluster }).ref(dom);

    await waitFor(() => expect(useClusterFenceStore.getState().openCluster).toBe(openCluster));
    expect(dom.firstElementChild).toBe(mounted);
  });

  test('unmounts when the legacy host removes the container', async () => {
    const element = signedOutHost()();
    const dom = await mountedIn(element);

    element.ref(null);

    await waitFor(() => expect(dom).toBeEmptyDOMElement());
  });
});
