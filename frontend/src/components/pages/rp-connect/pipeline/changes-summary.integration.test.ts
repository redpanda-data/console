// Copyright 2026 Redpanda Data, Inc.

import { expect, test } from '@rstest/core';
import { config } from 'config';

import { summarizeSettingsChanges } from './changes-summary';
import { overrideForTest } from '../../../../scoped-override.test-utils';

test.each([
  { isServerless: true, label: 'Egress gateways' },
  { isServerless: false, label: 'Egress connections' },
])('$label are named when they can be looked up, and shown by ID when they cannot', ({ isServerless, label }) => {
  overrideForTest(config, { isServerless });

  const [change] = summarizeSettingsChanges(
    { egressGatewayIds: ['gw-a'] },
    { egressGatewayIds: ['gw-a', 'gw-gone'] },
    new Map([['gw-a', 'preprod-pl']])
  );

  expect(change).toMatchObject({ label, from: 'preprod-pl', to: 'preprod-pl, gw-gone' });
});
