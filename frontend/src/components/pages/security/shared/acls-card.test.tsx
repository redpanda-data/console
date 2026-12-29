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

import { describe, expect, test } from '@rstest/core';
import { renderWithFileRoutes, screen } from 'test-utils';

import type { AclDetail } from './acl-model';
import { AclsCard } from './acls-card';

const PREFIXED_ROW = /ship Prefixed Describe Allow/u;
const LITERAL_ROW = /shipping Literal Delete Deny/u;

const acls: AclDetail[] = [
  {
    sharedConfig: { principal: 'User:ops', host: '*' },
    rules: [
      {
        id: 0,
        resourceType: 'topic',
        mode: 'custom',
        selectorType: 'prefix',
        selectorValue: 'ship',
        operations: { DESCRIBE: 'allow' },
      },
      {
        id: 1,
        resourceType: 'topic',
        mode: 'custom',
        selectorType: 'literal',
        selectorValue: 'shipping',
        operations: { DELETE: 'deny' },
      },
    ],
  },
];

describe('the AclsCard', () => {
  test('shows the resource pattern type of each ACL', () => {
    renderWithFileRoutes(<AclsCard acls={acls} principal="User:ops" />);

    expect(screen.getByRole('columnheader', { name: 'Pattern' })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: PREFIXED_ROW })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: LITERAL_ROW })).toBeInTheDocument();
  });
});
