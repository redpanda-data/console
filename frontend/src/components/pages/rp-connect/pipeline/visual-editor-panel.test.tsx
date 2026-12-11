import { create } from '@bufbuild/protobuf';
import { createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { listSecrets } from 'protogen/redpanda/api/console/v1alpha1/secret-SecretService_connectquery';
import { ComponentListSchema, ComponentStatus } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { type ReactElement, type ReactNode, useState } from 'react';
import { fireEvent, renderWithFileRoutes, screen, waitForElementToBeRemoved, within } from 'test-utils';

import { PipelineEditorProvider, usePipelineEditorStore } from './use-pipeline-editor-store';
import { VisualEditorPanel } from './visual-editor-panel';
import { mockComponents } from '../utils/__fixtures__/component-schemas';

const NODE = {
  input: 'input-0',
  broker: 'input-broker',
  brokerMember: 'input-broker-0',
  processor: 'proc-0',
  cache: 'resource-cache_resources-0',
  fallbackOutput: 'output-fallback',
} as const;

// WARNING: Click canvas nodes with fireEvent; user-event sends a mousedown without a view, which d3-zoom dereferences.
const node = (name: keyof typeof NODE) => screen.getByTestId(`rf__node-${NODE[name]}`);
const rawYaml = () => screen.findByTestId<HTMLTextAreaElement>('monaco-editor-mock');
const queryRawYaml = () => screen.queryByTestId('monaco-editor-mock');

function canvasBackground() {
  const pane = screen.getByTestId('rf__wrapper').querySelector('.react-flow__pane');
  if (!pane) {
    throw new Error('The canvas has no background pane');
  }
  return pane;
}

let storedSecrets: string[] = [];

const transport = createRouterTransport(({ rpc }) => {
  rpc(listSecrets, () => ({ response: { secrets: storedSecrets.map((id) => ({ id })) } }));
});

const render = (ui: ReactElement) => renderWithFileRoutes(ui, { transport });

const sampleYaml = `input:
  generate:
    mapping: 'root = {}'
pipeline:
  processors:
    - log:
        message: hi
output:
  drop: {}`;

const BROKER_YAML = 'input:\n  broker:\n    inputs:\n      - kafka: {}\n      - aws_s3: {}\noutput:\n  drop: {}\n';

const CATALOG = create(ComponentListSchema, { inputs: [{ name: 'generate' }] });

const GENERATE_RE = /generate/u;
const GCP_PUBSUB_RE = /gcp_pubsub/u;
const REDPANDA_RE = /redpanda/u;
const EMPTY_STATE_TEXT = /select a node on the canvas/iu;

const renderPanel = (overrides: Partial<Parameters<typeof VisualEditorPanel>[0]> = {}) => {
  const onYamlChange = rs.fn();
  const utils = render(
    <PipelineEditorProvider>
      <VisualEditorPanel
        componentList={CATALOG}
        components={mockComponents.memoryCache ? [mockComponents.memoryCache] : []}
        mode="edit"
        onYamlChange={onYamlChange}
        yamlContent={sampleYaml}
        {...overrides}
      />
    </PipelineEditorProvider>
  );
  return { onYamlChange, ...utils };
};

type User = ReturnType<typeof userEvent.setup>;

const CACHE_YAML = 'cache_resources:\n  - label: c\n    memory:\n      ttl: 5m\n';

function StatefulPanel({
  initialYaml,
  components = [mockComponents.memoryCache],
  externalYaml,
  children,
}: {
  initialYaml: string;
  components?: (typeof mockComponents)[keyof typeof mockComponents][];
  externalYaml?: string;
  children?: ReactNode;
}) {
  const [yaml, setYaml] = useState(initialYaml);
  return (
    <PipelineEditorProvider>
      <VisualEditorPanel
        componentList={CATALOG}
        components={components}
        mode="edit"
        onYamlChange={setYaml}
        yamlContent={yaml}
      />
      <pre data-testid="pipeline-yaml">{yaml}</pre>
      {externalYaml === undefined ? null : (
        <button onClick={() => setYaml(externalYaml)} type="button">
          external-edit
        </button>
      )}
      {children}
    </PipelineEditorProvider>
  );
}

function SaveFlushButton() {
  const flush = usePipelineEditorStore((s) => s.pendingEditCommit);
  return (
    <button onClick={() => flush?.()} type="button">
      save-flush
    </button>
  );
}

const pipelineYaml = () => screen.getByTestId('pipeline-yaml').textContent ?? '';

function expectPipelineYaml(text: string, without?: string) {
  expect(pipelineYaml()).toContain(text);
  if (without !== undefined) {
    expect(pipelineYaml()).not.toContain(without);
  }
}

async function retype(user: User, field: HTMLElement, value: string) {
  await user.clear(field);
  await user.type(field, value);
}

async function retypeCacheTtl(user: User, value: string) {
  fireEvent.click(node('cache'));
  await retype(user, await screen.findByDisplayValue('5m'), value);
}

async function commitCacheTtl(user: User, value: string) {
  await retypeCacheTtl(user, value);
  fireEvent.click(canvasBackground());
}

function openNodeInspector(name: keyof typeof NODE) {
  fireEvent.click(node(name));
  return rawYaml();
}

async function applyStopMode(user: User, name: keyof typeof NODE, mode: string) {
  await user.click(within(node(name)).getByTestId('stop-row'));
  const dialog = within(await screen.findByRole('dialog'));
  await user.click(dialog.getByRole('radio', { name: mode }));
  await user.click(dialog.getByRole('button', { name: 'Apply' }));
}

const stopWhenIdle = (user: User, name: keyof typeof NODE) => applyStopMode(user, name, 'When it goes idle');

const FALLBACK_OUTPUT_YAML = `input:
  generate:
    mapping: 'root = {}'
output:
  fallback:
    - gcp_pubsub:
        project: my-project
    - redpanda:
        topic: orders-fallback`;

const twoProcs = (first: string, second: string) => `pipeline:
  processors:
    - ${first}
    - ${second}
output:
  drop: {}`;
const logProc = 'log:\n        message: hi';
const mappingProc = "mapping: 'root = this'";

const DEPRECATION_COMPONENTS = [{ ...mockComponents.memoryCache, status: ComponentStatus.DEPRECATED }];
const MEMORY_DEPRECATION = 'memory is deprecated and may be removed in a future release.';

describe('the VisualEditorPanel', () => {
  beforeEach(() => {
    storedSecrets = [];
  });

  describe('a deprecated component in use', () => {
    test('is badged on the canvas and listed as a warning that opens its inspector banner', async () => {
      const user = userEvent.setup();
      renderPanel({ components: DEPRECATION_COMPONENTS, yamlContent: CACHE_YAML });

      expect(within(node('cache')).getByText('Deprecated')).toBeInTheDocument();

      await user.click(screen.getByTestId('pipeline-problems-chip'));
      await user.click(screen.getByText(MEMORY_DEPRECATION));
      expect(await screen.findByRole('alert')).toHaveTextContent(MEMORY_DEPRECATION);
    });

    test('still opens in its form and saves edits', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel({ components: DEPRECATION_COMPONENTS, yamlContent: CACHE_YAML });

      await commitCacheTtl(user, '10m');

      expect(onYamlChange).toHaveBeenCalledTimes(1);
      expect(onYamlChange.mock.calls[0][0]).toContain('ttl: 10m');
    });
  });

  describe('the raw-YAML inspector', () => {
    async function editRawYaml(user: User, yaml: string, panel = <StatefulPanel initialYaml={sampleYaml} />) {
      render(panel);
      const editor = await openNodeInspector('input');
      await retype(user, editor, yaml);
      return editor;
    }

    test('shows the unsaved-edits bar once edited; Apply commits it and keeps the editor', async () => {
      const user = userEvent.setup();
      const editor = await editRawYaml(user, 'generate:\n  mapping: root = 1');
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      expectPipelineYaml('root = 1');
      expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
      expect(queryRawYaml()).toBe(editor);
    });

    test('commits on ⌘⏎ without losing focus', async () => {
      const user = userEvent.setup();
      const editor = await editRawYaml(user, 'generate:\n  mapping: root = 1');
      await user.keyboard('{Meta>}{Enter}{/Meta}');

      expectPipelineYaml('root = 1');
      expect(editor).toHaveFocus();
    });

    test('commits when focus leaves the editor', async () => {
      const user = userEvent.setup();
      await editRawYaml(user, 'generate:\n  mapping: root = 2');
      await user.click(document.body);

      expectPipelineYaml('root = 2');
    });

    async function commitCommentedDraft(user: User) {
      const panel = (
        <StatefulPanel externalYaml={sampleYaml.replace("'root = {}'", 'root = 3')} initialYaml={sampleYaml} />
      );
      const editor = await editRawYaml(user, 'generate:\n  mapping: root = 1 # note', panel);
      await user.keyboard('{Meta>}{Enter}{/Meta}');
      expectPipelineYaml('root = 1');
      return editor;
    }

    test('follows an outside edit after committing a draft that differs only in formatting', async () => {
      const user = userEvent.setup();
      const editor = await commitCommentedDraft(user);

      await user.click(screen.getByRole('button', { name: 'external-edit' }));
      expect(editor.value).toContain('root = 3');
      expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();

      fireEvent.click(canvasBackground());
      expectPipelineYaml('root = 3', 'root = 1');
    });
  });

  describe('selecting, removing and inserting nodes', () => {
    test('the inspector is closed until a node is selected', () => {
      renderPanel();
      expect(screen.queryByText(EMPTY_STATE_TEXT)).not.toBeInTheDocument();
      expect(queryRawYaml()).not.toBeInTheDocument();
    });

    test('selecting a node shows its config, and leaving the node auto-commits the edit', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel();

      fireEvent.click(node('input'));

      const editor = await rawYaml();
      expect(editor.value).toContain('generate');

      await user.clear(editor);
      await user.type(editor, 'generate:\n  mapping: root = 1');
      fireEvent.click(canvasBackground());

      expect(onYamlChange).toHaveBeenCalledTimes(1);
      expect(onYamlChange.mock.calls[0][0]).toContain('root = 1');
    });

    test('removing the selected node from the inspector mutates the YAML to drop it', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel();

      fireEvent.click(node('processor'));
      await user.click(await screen.findByRole('button', { name: 'More actions' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
      await user.click(await screen.findByRole('button', { name: 'Remove' }));

      expect(onYamlChange).toHaveBeenCalledTimes(1);
      expect(onYamlChange.mock.calls[0][0]).not.toContain('message: hi');
      expect(onYamlChange.mock.calls[0][0]).not.toContain('pipeline:');
    });

    test('adding a broker input from the picker writes it to the YAML and opens its inspector', async () => {
      const user = userEvent.setup();
      render(<StatefulPanel components={[mockComponents.generateInput]} initialYaml={BROKER_YAML} />);
      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();

      await user.click(within(node('broker')).getByRole('button', { name: 'Add input' }));
      const picker = within(await screen.findByRole('dialog'));
      await user.click(await picker.findByRole('option', { name: GENERATE_RE }));
      await user.click(picker.getByRole('button', { name: 'Add to pipeline' }));

      expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument();
      expectPipelineYaml('generate:');
    });
  });

  describe('auto-commit and history', () => {
    test('a schema-form change auto-commits when the node is left', async () => {
      const user = userEvent.setup();
      render(<StatefulPanel initialYaml={CACHE_YAML} />);

      await commitCacheTtl(user, '10m');

      fireEvent.click(node('cache'));
      expect(await screen.findByDisplayValue('10m')).toBeInTheDocument();
    });

    test('a schema-form field commits on blur, without leaving the node', async () => {
      const user = userEvent.setup();
      render(<StatefulPanel initialYaml={CACHE_YAML} />);

      await retypeCacheTtl(user, '10m');

      await user.tab();
      expect(pipelineYaml()).toContain('10m');
      expect(screen.getByDisplayValue('10m')).toBeInTheDocument();
    });

    test('undo reverts an auto-committed change and redo re-applies it', async () => {
      const user = userEvent.setup();
      render(<StatefulPanel initialYaml={CACHE_YAML} />);

      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

      await commitCacheTtl(user, '10m');
      expectPipelineYaml('10m');
      expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();

      await user.click(screen.getByRole('button', { name: 'Undo' }));
      expectPipelineYaml('5m', '10m');

      await user.click(screen.getByRole('button', { name: 'Redo' }));
      expectPipelineYaml('10m');
    });

    test('edits made after a save-flush still auto-commit (the flush must not disarm the hook)', async () => {
      const user = userEvent.setup();
      render(
        <StatefulPanel initialYaml={CACHE_YAML}>
          <SaveFlushButton />
        </StatefulPanel>
      );

      await retypeCacheTtl(user, '10m');
      await user.click(screen.getByRole('button', { name: 'save-flush' }));
      expect(pipelineYaml()).toContain('10m');

      await retype(user, await screen.findByDisplayValue('10m'), '15m');
      fireEvent.click(canvasBackground());
      expect(pipelineYaml()).toContain('15m');
    });
  });

  describe('inspector content and problems', () => {
    test('a fallback output opens a clickable member list in the inspector, not raw YAML', async () => {
      const user = userEvent.setup();
      renderPanel({ yamlContent: FALLBACK_OUTPUT_YAML });

      fireEvent.click(node('fallbackOutput'));

      expect(await screen.findByText('Outputs')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: GCP_PUBSUB_RE })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: REDPANDA_RE })).toBeInTheDocument();
      expect(queryRawYaml()).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: GCP_PUBSUB_RE }));
      const editor = await rawYaml();
      expect(editor.value).toContain('project: my-project');
    });

    test('surfaces a lint problem for the selected node in the inspector', async () => {
      renderPanel({ lintHints: [{ line: 2, column: 1, hint: 'invalid input config', lintType: 'config' }] as never });

      fireEvent.click(node('input'));

      expect(await screen.findByText('invalid input config')).toBeInTheDocument();
      expect(screen.getAllByText('1 problem').length).toBeGreaterThan(0);
    });

    test('view mode keeps field-mappable lint hints in the banner (no form renders them)', async () => {
      render(
        <PipelineEditorProvider>
          <VisualEditorPanel
            componentList={CATALOG}
            components={mockComponents.generateInput ? [mockComponents.generateInput] : []}
            lintHints={[{ line: 2, column: 1, hint: 'field mapping is required', lintType: 'config' }] as never}
            mode="view"
            onYamlChange={rs.fn()}
            yamlContent={sampleYaml}
          />
        </PipelineEditorProvider>
      );

      fireEvent.click(node('input'));
      expect(await screen.findByText('field mapping is required')).toBeInTheDocument();
    });

    test('the problems chip lists lint hints and clicking one selects the offending node', async () => {
      const user = userEvent.setup();
      renderPanel({ lintHints: [{ line: 2, column: 1, hint: 'invalid input config', lintType: 'config' }] as never });

      await user.click(screen.getByTestId('pipeline-problems-chip'));
      const list = screen.getByTestId('pipeline-problems-list');
      expect(list).toHaveTextContent('invalid input config');

      await user.click(screen.getByText('invalid input config'));
      expect((await rawYaml()).value).toContain('generate');
      expect(screen.queryByTestId('pipeline-problems-list')).not.toBeInTheDocument();
    });

    test("clicking a switch-condition problem selects the case's entry node, not just the condition", async () => {
      const user = userEvent.setup();
      const switchYaml = `input:
  generate:
    mapping: 'root = {}'
pipeline:
  processors:
    - switch:
        - check: 'this.region == "us'
          processors:
            - log:
                message: hi
output:
  drop: {}`;
      renderPanel({
        yamlContent: switchYaml,
        lintHints: [{ line: 7, column: 1, hint: 'expected end quote', lintType: 'config' }] as never,
      });

      await user.click(screen.getByTestId('pipeline-problems-chip'));
      await user.click(screen.getByText('expected end quote'));

      const editor = await rawYaml();
      expect(editor.value).toContain('message: hi');
      expect(screen.queryByText('Condition (check)')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Routing condition')).toBeInTheDocument();
    });
  });

  describe('missing secrets', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal Connect secret reference, not a JS template
    const yamlWithSecretRef = 'input:\n  redpanda:\n    sasl:\n      - password: ${secrets.KAFKA_PASSWORD}\n';

    test('surfaces a missing secret in the problems panel and opens the add-secrets flow', async () => {
      const user = userEvent.setup();
      storedSecrets = ['EXISTS'];
      renderPanel({ yamlContent: yamlWithSecretRef });

      const chip = await screen.findByTestId('pipeline-problems-chip');
      expect(chip).toHaveTextContent('1 missing secret');

      await user.click(chip);
      expect(screen.getByTestId('pipeline-problems-secrets')).toHaveTextContent('KAFKA_PASSWORD');

      await user.click(screen.getByTestId('missing-secrets-add'));
      expect(await screen.findByRole('dialog')).toHaveTextContent('KAFKA_PASSWORD');
    });

    test('does not surface missing secrets when they exist, or in view mode', () => {
      storedSecrets = ['KAFKA_PASSWORD'];
      const { unmount } = renderPanel({ yamlContent: yamlWithSecretRef });
      expect(screen.queryByTestId('pipeline-problems-chip')).not.toBeInTheDocument();
      unmount();

      storedSecrets = ['EXISTS'];
      renderPanel({ yamlContent: yamlWithSecretRef, mode: 'view' });
      expect(screen.queryByTestId('pipeline-problems-chip')).not.toBeInTheDocument();
    });
  });

  describe('shortcuts and selection sync', () => {
    test('escape clears the selection and Delete removes the selected node', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel();

      await openNodeInspector('input');
      await user.keyboard('{Escape}');
      await waitForElementToBeRemoved(() => queryRawYaml());

      await openNodeInspector('processor');
      await user.keyboard('{Delete}');
      await user.click(await screen.findByRole('button', { name: 'Remove' }));
      expect(onYamlChange).toHaveBeenCalledTimes(1);
      expect(onYamlChange.mock.calls[0][0]).not.toContain('message: hi');
    });

    test('canvas shortcuts stay inert while an interactive control (e.g. a button) has focus', async () => {
      const user = userEvent.setup();
      renderPanel();
      await openNodeInspector('processor');
      const toolbarButton = screen.getByRole('button', { name: 'Fit View' });
      toolbarButton.focus();

      await user.keyboard('{Delete}/');
      expect([...screen.queryAllByRole('dialog'), ...screen.queryAllByRole('alertdialog')]).toEqual([]);

      toolbarButton.blur();
      await user.keyboard('/');
      expect(await screen.findByPlaceholderText('Search nodes and actions…')).toBeInTheDocument();
    });

    test('deselects when an external edit leaves a different component at the selected position', async () => {
      // WARNING: Close the inspector on positional reuse; the old target can point at a different component after a reorder.
      const panelProps = {
        componentList: CATALOG,
        components: [],
        mode: 'edit' as const,
        onYamlChange: rs.fn(),
      };
      const { rerender } = render(
        <PipelineEditorProvider>
          <VisualEditorPanel {...panelProps} yamlContent={twoProcs(logProc, mappingProc)} />
        </PipelineEditorProvider>
      );

      fireEvent.click(node('processor'));
      expect((await rawYaml()).value).toContain('message: hi');

      rerender(
        <PipelineEditorProvider>
          <VisualEditorPanel {...panelProps} yamlContent={twoProcs('log:\n        message: bye', mappingProc)} />
        </PipelineEditorProvider>
      );
      expect(queryRawYaml()).toBeInTheDocument();

      rerender(
        <PipelineEditorProvider>
          <VisualEditorPanel {...panelProps} yamlContent={twoProcs(mappingProc, logProc)} />
        </PipelineEditorProvider>
      );
      await waitForElementToBeRemoved(() => queryRawYaml());
    });
  });

  describe('view mode and templates', () => {
    test('view mode inspector is read-only — no apply or remove actions', async () => {
      const { onYamlChange } = renderPanel({ mode: 'view' });

      fireEvent.click(node('input'));
      await rawYaml();
      expect(screen.queryByRole('button', { name: 'Apply changes' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
      expect(onYamlChange).not.toHaveBeenCalled();
    });

    test('offers the template entry point for a genuinely blank config', () => {
      renderPanel({ onBrowseTemplates: rs.fn(), yamlContent: '   \n# just a comment\n' });
      expect(screen.getByTestId('browse-templates-cta')).toBeInTheDocument();
    });

    test('does not offer a template when the config has content but parses to no pipeline', () => {
      renderPanel({ onBrowseTemplates: rs.fn(), yamlContent: 'not-a-pipeline: true\nother: value' });
      expect(screen.queryByTestId('browse-templates-cta')).not.toBeInTheDocument();
    });
  });
});

function StopHarness({ initialYaml = sampleYaml, swapTo }: { initialYaml?: string; swapTo?: string }) {
  const [yaml, setYaml] = useState(initialYaml);
  return (
    <PipelineEditorProvider>
      {swapTo ? (
        <button onClick={() => setYaml(swapTo)} type="button">
          swap-yaml
        </button>
      ) : null}
      <VisualEditorPanel
        componentList={CATALOG}
        components={[]}
        mode="edit"
        onYamlChange={setYaml}
        yamlContent={yaml}
      />
      <pre data-testid="pipeline-yaml">{yaml}</pre>
    </PipelineEditorProvider>
  );
}

const WRAPPED_BROKER_YAML =
  'input:\n  broker:\n    inputs:\n      - read_until:\n          idle_timeout: 5s\n          input:\n            kafka: {}\n      - aws_s3: {}\noutput:\n  drop: {}\n';

const ALIASED_YAML =
  'defs:\n  whole: &whole\n    generate:\n      mapping: root = 1\ninput:\n  read_until:\n    idle_timeout: 5s\n    input: *whole\noutput:\n  drop: {}\n';

describe('the VisualEditorPanel stop conditions', () => {
  test('setting one wraps the input in read_until, and the inspector stays on the input', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    fireEvent.click(node('input'));
    expect(screen.getByTestId('stop-condition-section')).toHaveTextContent(
      'Generates messages until the pipeline is stopped.'
    );
    expect(screen.getByTestId('pipeline-end-chip')).toHaveTextContent('Runs continuously');

    await stopWhenIdle(user, 'input');

    expect(pipelineYaml()).toContain('read_until:\n    idle_timeout: 30s\n    input:\n      generate:');
    expect(screen.getByTestId('stop-condition-section')).toHaveTextContent(
      'Stops after 30 seconds without new messages.'
    );
    expect(screen.getByTestId('pipeline-end-chip')).toHaveTextContent('Stops on its own');
  });

  test('the inspector names an input listed after its own processors', () => {
    render(
      <StopHarness
        initialYaml={`input:\n  processors:\n    - mapping: root = this\n${sampleYaml.slice('input:\n'.length)}`}
      />
    );
    fireEvent.click(node('input'));
    expect(screen.getByTestId('stop-condition-section')).toHaveTextContent(
      'Generates messages until the pipeline is stopped.'
    );
  });

  test('clearing it puts the input back as it was', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    await stopWhenIdle(user, 'input');
    await applyStopMode(user, 'input', 'Keep running');
    expect(pipelineYaml()).not.toContain('read_until');
    expect(pipelineYaml()).toContain("input:\n  generate:\n    mapping: 'root = {}'");
  });

  test('deleting a wrapped broker member removes its stop condition with it', async () => {
    const user = userEvent.setup();
    render(<StopHarness initialYaml={WRAPPED_BROKER_YAML} />);
    fireEvent.click(node('brokerMember'));
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('kafka node and its stop condition');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(pipelineYaml()).not.toContain('read_until');
    expect(pipelineYaml()).not.toContain('kafka');
    expect(pipelineYaml()).toContain('aws_s3');
  });

  test('a selected input that moves where it can’t be followed closes instead of looping', async () => {
    const user = userEvent.setup();
    render(<StopHarness swapTo={ALIASED_YAML} />);
    fireEvent.click(node('input'));
    expect(screen.getByTestId('stop-condition-section')).toBeInTheDocument();
    await user.click(screen.getByText('swap-yaml'));
    expect(pipelineYaml()).toBe(ALIASED_YAML);
  });

  test('undo takes the stop condition off again', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    await stopWhenIdle(user, 'input');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(pipelineYaml()).toBe(sampleYaml);
  });
});
describe('the VisualEditorPanel stop conditions and pending inspector edits', () => {
  test('an edit the inspector can’t apply yet survives setting a stop condition', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    fireEvent.click(node('input'));
    const editor = await rawYaml();
    await user.clear(editor);
    await user.type(editor, 'generate:{enter}  mapping: [[');

    await stopWhenIdle(user, 'input');

    expect(pipelineYaml()).toContain('read_until:');
    expect(editor).toBeInTheDocument();
    expect(queryRawYaml()).toHaveValue('generate:\n  mapping: [');
  });

  test('a member’s unfinished edit survives its broker gaining a stop condition', async () => {
    const user = userEvent.setup();
    render(<StopHarness initialYaml={BROKER_YAML} />);
    fireEvent.click(node('brokerMember'));
    const editor = await rawYaml();
    await user.clear(editor);
    await user.type(editor, 'kafka:{enter}  topics: [[');

    await stopWhenIdle(user, 'broker');

    expect(pipelineYaml()).toContain('read_until:');
    expect(queryRawYaml()).toHaveValue('kafka:\n  topics: [');
  });

  test('a pending inspector edit lands before the input is wrapped', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    fireEvent.click(node('input'));
    const editor = await rawYaml();
    await user.clear(editor);
    await user.type(editor, 'generate:{enter}  mapping: root = 42');
    await stopWhenIdle(user, 'input');
    expect(pipelineYaml()).toContain('read_until:');
    expect(pipelineYaml()).toContain('mapping: root = 42');
  });

  test('undoing after a flushed edit takes off only the stop condition', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    fireEvent.click(node('input'));
    const editor = await rawYaml();
    await user.clear(editor);
    await user.type(editor, 'generate:{enter}  mapping: root = 42');
    await stopWhenIdle(user, 'input');

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(pipelineYaml()).not.toContain('read_until');
    expect(pipelineYaml()).toContain('mapping: root = 42');
  });
});
