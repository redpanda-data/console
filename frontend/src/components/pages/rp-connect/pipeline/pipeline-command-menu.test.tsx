/**
 * Copyright 2025 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { describe, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from 'test-utils';

import { PipelineCommandMenu } from './pipeline-command-menu';
import { type ClusterNames, serveCluster } from './pipeline-command-menu.test-utils';

const CREATE_RE = /^create /iu;

function renderDialog(names?: ClusterNames) {
  const onOpenChange = rs.fn();
  render(<PipelineCommandMenu editorInstance={null} onOpenChange={onOpenChange} open variant="dialog" />, {
    transport: serveCluster(names),
  });
  return { onOpenChange, user: userEvent.setup() };
}

const groupHeadings = () => screen.getAllByRole('heading', { level: 5 }).map((heading) => heading.textContent);
const createButtons = () => screen.queryAllByRole('button', { name: CREATE_RE }).map((button) => button.textContent);

describe('the PipelineCommandMenu dialog', () => {
  test('groups what the cluster has under a heading per category', async () => {
    renderDialog({ secrets: ['API_KEY', 'DB_PASSWORD'], topics: ['orders'], users: ['svc'] });

    expect(await screen.findByText('secrets.API_KEY')).toBeInTheDocument();
    expect(screen.getByText('secrets.DB_PASSWORD')).toBeInTheDocument();
    expect(await screen.findByText('orders')).toBeInTheDocument();
    expect(await screen.findByText('svc')).toBeInTheDocument();
    expect(groupHeadings()).toEqual(['Contextual variables', 'Secrets', 'Topics', 'Users']);
  });

  test('drops the heading of an empty category but still offers to create into it', async () => {
    renderDialog({ topics: ['orders'], users: ['svc'] });

    await waitFor(() => expect(groupHeadings()).toEqual(['Contextual variables', 'Topics', 'Users']));
    expect(createButtons()).toEqual(['Create secret', 'Create topic', 'Create user']);
  });

  test.each([
    { tab: 'Variables', headings: ['Contextual variables'], creates: [] },
    { tab: 'Secrets', headings: ['Secrets'], creates: ['Create secret'] },
    { tab: 'Topics', headings: ['Topics'], creates: ['Create topic'] },
    { tab: 'Users', headings: ['Users'], creates: ['Create user'] },
  ])('the $tab tab lists only its own items and create action', async ({ tab, headings, creates }) => {
    const { user } = renderDialog({ secrets: ['API_KEY'], topics: ['orders'], users: ['svc'] });
    await waitFor(() => expect(groupHeadings()).toHaveLength(4));

    await user.click(screen.getByRole('button', { name: tab }));

    await waitFor(() => expect(groupHeadings()).toEqual(headings));
    expect(createButtons()).toEqual(creates);
  });

  test('creating a secret closes the menu and opens the secret form', async () => {
    const { onOpenChange, user } = renderDialog({ secrets: ['EXISTING_KEY'] });

    await user.click(await screen.findByRole('button', { name: 'Create secret' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(await screen.findByRole('dialog', { name: 'Add secrets' })).toBeInTheDocument();
  });
});
