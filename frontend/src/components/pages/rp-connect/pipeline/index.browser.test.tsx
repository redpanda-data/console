// Copyright 2026 Redpanda Data, Inc.

import { create } from '@bufbuild/protobuf';
import { createRouterTransport } from '@connectrpc/connect';
import { beforeEach, expect, test } from '@rstest/core';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { config, type FeatureFlagKey } from 'config';
import { editor, type IRange } from 'monaco-editor';
import { getPipeline } from 'protogen/redpanda/api/console/v1alpha1/pipeline-PipelineService_connectquery';
import {
  ComponentStatus,
  ListComponentsResponseSchema,
  Pipeline_State,
} from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { listComponents } from 'protogen/redpanda/api/dataplane/v1/pipeline-PipelineService_connectquery';
import { overrideForTest } from 'scoped-override.test-utils';

import { renderWithTransport } from '../../../../browser.test-utils';
import PipelinePage from '.';

const SWITCH_YAML = `input:
  stdin: {}
pipeline:
  processors:
    - switch:
        - check: this.type == "a"
          processors:
            - mapping: root = this
        - processors:
            - log:
                message: fallback
output:
  stdout: {}
`;

beforeEach(() => {
  localStorage.clear();
});

async function openEditor(configYaml: string, ...features: FeatureFlagKey[]) {
  overrideForTest(config, {
    jwt: 'embedded-test-session',
    featureFlags: { ...config.featureFlags, ...Object.fromEntries(features.map((flag) => [flag, true])) },
  });
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: '/rp-connect/$pipelineId/edit',
    component: PipelinePage,
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ['/rp-connect/orders/edit'] }),
  });
  const transport = createRouterTransport(({ rpc }) => {
    rpc(getPipeline, () => ({
      response: { pipeline: { id: 'orders', displayName: 'Orders', configYaml, state: Pipeline_State.STOPPED } },
    }));
    rpc(listComponents, () =>
      create(ListComponentsResponseSchema, {
        components: {
          inputs: [
            { name: 'kafka_franz', status: ComponentStatus.DEPRECATED },
            { name: 'redpanda', status: ComponentStatus.STABLE },
          ],
        },
      })
    );
  });
  renderWithTransport(<RouterProvider router={router} />, transport);
  const editorInstance = await mountedEditor();
  await waitFor(() => expect(editorInstance.getValue()).toBe(configYaml));
  return { editorInstance, user: userEvent.setup() };
}

async function mountedEditor() {
  await waitFor(() => expect(editor.getEditors().filter((candidate) => candidate.getModel())).toHaveLength(1));
  const [instance] = editor.getEditors();
  if (!instance) {
    throw new Error('The page mounted no editor');
  }
  return instance;
}

test('a deprecated component is underlined on its line in the editor', async () => {
  await openEditor('input:\n  kafka_franz:\n    topics: [a]\noutput:\n  drop: {}');

  expect(await screen.findByTestId('deprecated-component-list')).toBeVisible();
  await waitFor(() =>
    expect(editor.getModelMarkers({ owner: 'rpcn-deprecation' })).toEqual([
      expect.objectContaining({ startLineNumber: 2, message: expect.stringContaining('redpanda') }),
    ])
  );
});

test('choosing a tree row selects its YAML and keeps that row highlighted', async () => {
  const { editorInstance, user } = await openEditor(SWITCH_YAML, 'enablePipelineDiagrams');

  const switchRow = await screen.findByRole('treeitem', { name: 'switch' });
  await user.click(switchRow);

  await waitFor(() => {
    const selection = editorInstance.getSelection() satisfies IRange | null;
    expect(selection && editorInstance.getModel()?.getValueInRange(selection)).toContain('- switch:');
  });
  expect(switchRow).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('treeitem', { name: 'log' })).toHaveAttribute('aria-selected', 'false');
});

test('typing / swaps an open command menu for the slash menu', async () => {
  const { editorInstance, user } = await openEditor('input:\n  stdin: {}\n', 'enableConnectSlashMenu');
  await user.click(await screen.findByRole('button', { name: 'Secrets' }));
  expect(await screen.findByRole('dialog', { name: 'Command Menu' })).toBeInTheDocument();

  act(() => editorInstance.trigger('keyboard', 'type', { text: '/' }));

  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command Menu' })).not.toBeInTheDocument());
  expect(await screen.findByPlaceholderText('Filter...')).toBeInTheDocument();
});
