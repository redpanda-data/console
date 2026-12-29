// Copyright 2026 Redpanda Data, Inc.

import { expect, rs, test } from '@rstest/core';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { editor } from 'monaco-editor';

import { PipelineCommandMenu } from './pipeline-command-menu';
import { serveCluster } from './pipeline-command-menu.test-utils';
import { openMonaco, renderWithTransport } from '../../../../browser.test-utils';

const BROKERS = '${REDPANDA_BROKERS}';

function slashBottom(editorInstance: editor.IStandaloneCodeEditor) {
  const slash = editorInstance.getScrolledVisiblePosition({ lineNumber: 1, column: 4 });
  const editorTop = editorInstance.getDomNode()?.getBoundingClientRect().top;
  return slash && editorTop !== undefined ? editorTop + slash.top + slash.height : undefined;
}

test('choosing a variable in the dialog inserts it at the cursor and closes the menu', async () => {
  const user = userEvent.setup();
  const editorInstance = openMonaco('seed_brokers: ');
  const onOpenChange = rs.fn();
  renderWithTransport(
    <PipelineCommandMenu editorInstance={editorInstance} onOpenChange={onOpenChange} open variant="dialog" />,
    serveCluster()
  );

  await user.click(await screen.findByText(BROKERS));

  expect(editorInstance.getValue()).toBe(`seed_brokers: ${BROKERS}`);
  expect(editorInstance.getPosition()?.column).toBe(`seed_brokers: ${BROKERS}`.length + 1);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

function openSlashPopover() {
  const editorInstance = openMonaco('a: /');
  const onSlashSelect = rs.fn();
  renderWithTransport(
    <PipelineCommandMenu
      editorInstance={editorInstance}
      onOpenChange={rs.fn()}
      onSlashSelect={onSlashSelect}
      open
      slashPosition={{ lineNumber: 1, column: 4 }}
      variant="popover"
    />,
    serveCluster()
  );
  return { editorInstance, onSlashSelect };
}

test('the slash popover opens below the slash and offers every create action', async () => {
  const { editorInstance } = openSlashPopover();

  const filter = await screen.findByPlaceholderText('Filter...');
  await waitFor(() => expect(filter).toBeVisible());
  const popover = filter.closest('[style*="position: fixed"]');
  expect(popover?.getBoundingClientRect().top).toBe(slashBottom(editorInstance));
  expect(screen.getAllByText(/^Create /u).map((action) => action.textContent)).toEqual([
    'Create secret',
    'Create topic',
    'Create user',
  ]);
});

test('the slash popover hands the choice back instead of editing the document', async () => {
  const user = userEvent.setup();
  const { editorInstance, onSlashSelect } = openSlashPopover();

  await user.click(await screen.findByText(BROKERS));

  expect(onSlashSelect).toHaveBeenCalledWith(BROKERS);
  expect(editorInstance.getValue()).toBe('a: /');
});
