import { beforeEach, describe, expect, rs, test } from '@rstest/core';
import userEvent from '@testing-library/user-event';
import { type ComponentList, ComponentStatus } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { type ReactNode, useState } from 'react';
import { render, screen, waitForElementToBeRemoved, within } from 'test-utils';

import { useCanvasViewPrefs } from './canvas-view-prefs';
import { PipelineEditorProvider, usePipelineEditorStore } from './use-pipeline-editor-store';
import { VisualEditorPanel } from './visual-editor-panel';
import type { ConnectComponentSpec } from '../types/schema';
import { mockComponents } from '../utils/__fixtures__/component-schemas';

// Surface the visual-editor callbacks as buttons so we can drive the panel
// without React Flow's DOM measurement (which doesn't run under Happy DOM).
function MockPipelineFlowCanvas(props: {
  configYaml: string;
  deprecationsByNode?: Map<string, string[]>;
  onSelectNode?: (id: string, t: unknown) => void;
  onClearSelection?: () => void;
  onInsert?: (index: number) => void;
  onSetStopCondition?: (id: string, draft: unknown) => void;
}) {
  return (
    <div
      data-configyaml={props.configYaml}
      data-deprecations={JSON.stringify([...(props.deprecationsByNode ?? [])])}
      data-testid="flow-canvas"
    >
      <button onClick={() => props.onSetStopCondition?.('input-0', { idleTimeout: '30s' })} type="button">
        set-input-stop
      </button>
      <button onClick={() => props.onSetStopCondition?.('input-0', null)} type="button">
        clear-input-stop
      </button>
      <button onClick={() => props.onSetStopCondition?.('input-broker', { idleTimeout: '30s' })} type="button">
        set-broker-stop
      </button>
      <button
        onClick={() =>
          props.onSelectNode?.('input-broker-0', {
            kind: 'path',
            path: ['input', 'broker', 'inputs', 0],
            componentType: 'input',
          })
        }
        type="button"
      >
        select-wrapped-member
      </button>
      <button
        onClick={() =>
          props.onSelectNode?.('input-0', {
            kind: 'input',
          })
        }
        type="button"
      >
        select-input
      </button>
      {/* Deselecting (clicking the empty canvas) also commits the selected node's edits. */}
      <button onClick={() => props.onClearSelection?.()} type="button">
        deselect
      </button>
      <button
        onClick={() =>
          props.onSelectNode?.('proc-0', {
            kind: 'processor',
            index: 0,
          })
        }
        type="button"
      >
        select-proc0
      </button>
      <button
        onClick={() =>
          props.onSelectNode?.('resource-0', {
            kind: 'resource',
            resourceKey: 'cache_resources',
            index: 0,
          })
        }
        type="button"
      >
        select-cache-resource
      </button>
      <button
        onClick={() =>
          props.onSelectNode?.(
            'case-entry',
            {
              kind: 'path',
              path: ['pipeline', 'processors', 0, 'switch', 0, 'processors', 0],
              componentType: 'processor',
            },
            { kind: 'switchCase', path: ['pipeline', 'processors', 0, 'switch', 0] }
          )
        }
        type="button"
      >
        select-case-entry
      </button>
      <button onClick={() => props.onInsert?.(1)} type="button">
        insert-end
      </button>
      <button
        onClick={() =>
          props.onSelectNode?.('output-fallback', {
            kind: 'output',
          })
        }
        type="button"
      >
        select-output-fallback
      </button>
    </div>
  );
}

rs.mock('./pipeline-flow-canvas', () => ({
  PipelineFlowCanvas: MockPipelineFlowCanvas,
}));

function MockAddConnectorDialog(props: { isOpen: boolean; onAddConnector?: (name: string, type: string) => void }) {
  return props.isOpen ? (
    <button data-testid="select-cache" onClick={() => props.onAddConnector?.('memory', 'cache')} type="button">
      select cache
    </button>
  ) : null;
}

rs.mock('../onboarding/add-connector-dialog', () => ({
  AddConnectorDialog: MockAddConnectorDialog,
}));

function MockYamlEditor(props: { value?: string; onChange?: (v: string) => void }) {
  return (
    <textarea data-testid="node-yaml" onChange={(e) => props.onChange?.(e.target.value)} value={props.value || ''} />
  );
}

rs.mock('components/ui/yaml/yaml-editor', () => ({
  ...rs.requireActual<typeof import('components/ui/yaml/yaml-editor')>('components/ui/yaml/yaml-editor'),
  YamlEditor: MockYamlEditor,
}));

// Controllable secrets-store contents for the missing-secrets banner tests.
let mockSecretsData: { secrets: { id: string }[] } | undefined;
rs.mock('react-query/api/secret', () => ({
  useListSecretsQuery: () => ({ data: mockSecretsData }),
}));

function MockAddSecretsDialog(props: { isOpen: boolean; missingSecrets: string[] }) {
  return props.isOpen ? <div data-testid="add-secrets-dialog">{props.missingSecrets.join(',')}</div> : null;
}

rs.mock('../onboarding/add-secrets-dialog', () => ({
  AddSecretsDialog: MockAddSecretsDialog,
}));

const sampleYaml = `input:
  generate:
    mapping: 'root = {}'
pipeline:
  processors:
    - log:
        message: hi
output:
  drop: {}`;

const EMPTY_STATE_TEXT = /select a node/i;
const ADVANCED_RE = /advanced/i;

const renderPanel = (overrides: Partial<Parameters<typeof VisualEditorPanel>[0]> = {}) => {
  const onYamlChange = rs.fn();
  const utils = render(
    <PipelineEditorProvider>
      <VisualEditorPanel
        componentList={{} as ComponentList}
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

// Stateful host so a committed edit or an insert flows back into the panel (re-keying the form).
// `externalYaml` adds a button that replaces the YAML from outside the panel.
function StatefulPanel({
  initialYaml,
  externalYaml,
  children,
}: {
  initialYaml: string;
  externalYaml?: string;
  children?: ReactNode;
}) {
  const [yaml, setYaml] = useState(initialYaml);
  return (
    <PipelineEditorProvider>
      <VisualEditorPanel
        componentList={{} as ComponentList}
        components={mockComponents.memoryCache ? [mockComponents.memoryCache] : []}
        mode="edit"
        onYamlChange={setYaml}
        yamlContent={yaml}
      />
      {externalYaml === undefined ? null : (
        <button onClick={() => setYaml(externalYaml)} type="button">
          external-edit
        </button>
      )}
      {children}
    </PipelineEditorProvider>
  );
}

// The pipeline Save flushes the pending inspector edit via the store's `pendingEditCommit`
// without changing the selection — a regression here silently dropped every edit made after it.
function SaveFlushButton() {
  const flush = usePipelineEditorStore((s) => s.pendingEditCommit);
  return (
    <button onClick={() => flush?.()} type="button">
      save-flush
    </button>
  );
}

// The canvas mock reflects the live YAML on its container — assert against that (rather than
// reselecting the inspector, which accumulates exiting rails under Happy DOM's AnimatePresence).
const yamlOnCanvas = () => screen.getByTestId('flow-canvas').getAttribute('data-configyaml') ?? '';

// The live YAML holds `text` — and, when given, no longer holds `without`.
function expectCanvasYaml(text: string, without?: string) {
  expect(yamlOnCanvas()).toContain(text);
  if (without !== undefined) {
    expect(yamlOnCanvas()).not.toContain(without);
  }
}

async function retype(user: User, field: HTMLElement, value: string) {
  await user.clear(field);
  await user.type(field, value);
}

// Selects the cache resource and retypes its TTL field, leaving the edit pending (not committed).
async function retypeCacheTtl(user: User, value: string) {
  await user.click(screen.getByText('select-cache-resource'));
  await retype(user, await screen.findByDisplayValue('5m'), value);
}

// Retypes the cache TTL, then leaves the node to commit it.
async function commitCacheTtl(user: User, value: string) {
  await retypeCacheTtl(user, value);
  await user.click(screen.getByRole('button', { name: 'deselect' }));
}

// Selects a node through its mock canvas button and waits for its inspector to open.
async function openNodeInspector(user: User, buttonText: string) {
  await user.click(screen.getByText(buttonText));
  await screen.findByTestId('node-yaml');
}

// The mock select button keeps focus after the click, and canvas shortcuts are suppressed while a
// control is focused — so blur it before pressing a shortcut.
async function openNodeInspectorAndBlur(user: User, buttonText: string) {
  await openNodeInspector(user, buttonText);
  screen.getByText(buttonText).blur();
}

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

const RESOURCE_YAML = `pipeline:
  processors:
    - cache:
        resource: c
        operator: get
        key: k
output:
  drop: {}
cache_resources:
  - label: c
    memory: {}`;

const MEMORY = mockComponents.memoryCache;
const ADVANCED_MEMORY = {
  ...MEMORY,
  config: {
    ...MEMORY.config,
    children: [
      ...(MEMORY.config.children ?? []),
      { ...MEMORY.config.children?.[0], name: 'compaction_interval', defaultValue: '60s', advanced: true },
    ],
  },
} as ConnectComponentSpec;

const DEPRECATION_COMPONENTS = [{ ...mockComponents.memoryCache, status: ComponentStatus.DEPRECATED }];
const MEMORY_DEPRECATION = 'memory is deprecated and may be removed in a future release.';

describe('the VisualEditorPanel', () => {
  beforeEach(() => {
    rs.clearAllMocks();
    mockSecretsData = undefined;
    useCanvasViewPrefs.setState({ configView: 'fields', advancedDefaults: false });
  });

  describe('a deprecated component in use', () => {
    test('is badged on the canvas and listed as a warning that opens its inspector banner', async () => {
      const user = userEvent.setup();
      renderPanel({ components: DEPRECATION_COMPONENTS, yamlContent: CACHE_YAML });

      expect(JSON.parse(screen.getByTestId('flow-canvas').getAttribute('data-deprecations') ?? '[]')).toEqual([
        ['resource-cache_resources-0', [MEMORY_DEPRECATION]],
      ]);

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

  // `generate` has no spec in these tests, so its inspector is the raw-YAML editor (as for `mapping`).
  // StatefulPanel so each commit flows back: the editor must survive it, not remount.
  describe('the raw-YAML inspector', () => {
    async function editRawYaml(user: User, yaml: string, panel = <StatefulPanel initialYaml={sampleYaml} />) {
      render(panel);
      await openNodeInspector(user, 'select-input');
      const editor = screen.getByTestId('node-yaml');
      await retype(user, editor, yaml);
      return editor;
    }

    test('shows the unsaved-edits bar once edited; Apply commits it and keeps the editor', async () => {
      const user = userEvent.setup();
      const editor = await editRawYaml(user, 'generate:\n  mapping: root = 1');
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      expectCanvasYaml('root = 1');
      expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
      expect(screen.getByTestId('node-yaml')).toBe(editor);
    });

    test('commits on ⌘⏎ without losing focus', async () => {
      const user = userEvent.setup();
      const editor = await editRawYaml(user, 'generate:\n  mapping: root = 1');
      await user.keyboard('{Meta>}{Enter}{/Meta}');

      expectCanvasYaml('root = 1');
      expect(editor).toHaveFocus();
    });

    test('commits when focus leaves the editor', async () => {
      const user = userEvent.setup();
      await editRawYaml(user, 'generate:\n  mapping: root = 2');
      await user.click(document.body);

      expectCanvasYaml('root = 2');
    });

    // Commits a draft whose comment doesn't survive, so the kept draft no longer matches the node's
    // YAML verbatim; `external-edit` then sets the input's mapping to `root = 3`.
    async function commitCommentedDraft(user: User) {
      const panel = (
        <StatefulPanel externalYaml={sampleYaml.replace("'root = {}'", 'root = 3')} initialYaml={sampleYaml} />
      );
      const editor = (await editRawYaml(user, 'generate:\n  mapping: root = 1 # note', panel)) as HTMLTextAreaElement;
      await user.keyboard('{Meta>}{Enter}{/Meta}');
      expectCanvasYaml('root = 1');
      return editor;
    }

    test('follows an outside edit after committing a draft that differs only in formatting', async () => {
      const user = userEvent.setup();
      const editor = await commitCommentedDraft(user);

      await user.click(screen.getByRole('button', { name: 'external-edit' }));
      expect(editor.value).toContain('root = 3');
      expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'deselect' }));
      expectCanvasYaml('root = 3', 'root = 1');
    });
  });

  describe('selecting, removing and inserting nodes', () => {
    test('passes the pipeline YAML to the canvas', () => {
      renderPanel();
      expect(screen.getByTestId('flow-canvas').getAttribute('data-configyaml')).toBe(sampleYaml);
    });

    test('the inspector is closed until a node is selected', () => {
      renderPanel();
      // The rail is unmounted (no empty-state placeholder) until something is selected.
      expect(screen.queryByText(EMPTY_STATE_TEXT)).not.toBeInTheDocument();
      expect(screen.queryByTestId('node-yaml')).not.toBeInTheDocument();
    });

    test('selecting a node shows its config, and leaving the node auto-commits the edit', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel();

      await user.click(screen.getByText('select-input'));

      const editor = (await screen.findByTestId('node-yaml')) as HTMLTextAreaElement;
      expect(editor.value).toContain('generate');

      await user.clear(editor);
      await user.type(editor, 'generate:\n  mapping: root = 1');
      // No Apply button — leaving the node (deselect) commits the edit.
      await user.click(screen.getByRole('button', { name: 'deselect' }));

      expect(onYamlChange).toHaveBeenCalledTimes(1);
      expect(onYamlChange.mock.calls[0][0]).toContain('root = 1');
    });

    test('removing the selected node from the inspector mutates the YAML to drop it', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel();

      await user.click(screen.getByText('select-proc0'));
      // Delete lives in the header's 3-dot menu, behind a confirm dialog.
      await user.click(await screen.findByRole('button', { name: 'More actions' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
      await user.click(await screen.findByRole('button', { name: 'Remove' }));

      expect(onYamlChange).toHaveBeenCalledTimes(1);
      // The only processor (`log`) is gone, so `pipeline` is pruned entirely.
      expect(onYamlChange.mock.calls[0][0]).not.toContain('message: hi');
      expect(onYamlChange.mock.calls[0][0]).not.toContain('pipeline:');
    });

    test('inserting from the spine opens the connector picker and appends the chosen resource', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel();

      await user.click(screen.getByText('insert-end'));
      await user.click(await screen.findByTestId('select-cache'));

      expect(onYamlChange).toHaveBeenCalledTimes(1);
      expect(onYamlChange.mock.calls[0][0]).toContain('cache_resources');
    });

    test('auto-selects the newly added node so its inspector opens', async () => {
      const user = userEvent.setup();
      // Stateful host so the inserted YAML flows back and the new node can be found + selected.
      render(<StatefulPanel initialYaml={sampleYaml} />);

      // Nothing selected yet — no inspector.
      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();

      await user.click(screen.getByText('insert-end'));
      await user.click(await screen.findByTestId('select-cache'));

      // The new resource is selected automatically → its inspector opens.
      expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument();
    });
  });

  describe('auto-commit and history', () => {
    test('a schema-form change auto-commits when the node is left', async () => {
      const user = userEvent.setup();
      render(<StatefulPanel initialYaml={CACHE_YAML} />);

      // No Apply button — leaving the node commits the edit.
      await commitCacheTtl(user, '10m');

      // Reselecting reads from the YAML: the committed value is now 10m.
      await user.click(screen.getByText('select-cache-resource'));
      expect(await screen.findByDisplayValue('10m')).toBeInTheDocument();
    });

    test('a schema-form field commits on blur, without leaving the node', async () => {
      const user = userEvent.setup();
      render(<StatefulPanel initialYaml={CACHE_YAML} />);

      await retypeCacheTtl(user, '10m');

      // Tab out of the FIELD (the node stays selected): the edit lands in the YAML immediately,
      // so the canvas card and lint can react while the inspector is still open.
      await user.tab();
      expect(yamlOnCanvas()).toContain('10m');
      // The form is still mounted with the committed value — no remount, no lost state.
      expect(screen.getByDisplayValue('10m')).toBeInTheDocument();
    });

    test('undo reverts an auto-committed change and redo re-applies it', async () => {
      const user = userEvent.setup();
      render(<StatefulPanel initialYaml={CACHE_YAML} />);

      // Nothing to undo yet.
      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

      await commitCacheTtl(user, '10m');
      expectCanvasYaml('10m');
      expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();

      // Undo restores the previous value; redo re-applies the edit.
      await user.click(screen.getByRole('button', { name: 'Undo' }));
      expectCanvasYaml('5m', '10m');

      await user.click(screen.getByRole('button', { name: 'Redo' }));
      expectCanvasYaml('10m');
    });

    test('edits made after a save-flush still auto-commit (the flush must not disarm the hook)', async () => {
      const user = userEvent.setup();
      render(
        <StatefulPanel initialYaml={CACHE_YAML}>
          <SaveFlushButton />
        </StatefulPanel>
      );

      await retypeCacheTtl(user, '10m');
      // Simulate the pipeline Save flushing the pending edit (selection unchanged).
      await user.click(screen.getByRole('button', { name: 'save-flush' }));
      expect(yamlOnCanvas()).toContain('10m');

      // Edit the (still-selected, re-keyed) node again; leaving it must commit this edit too.
      await retype(user, await screen.findByDisplayValue('10m'), '15m');
      await user.click(screen.getByRole('button', { name: 'deselect' }));
      expect(yamlOnCanvas()).toContain('15m');
    });
  });

  describe('inspector content and problems', () => {
    test('a fallback output opens a clickable member list in the inspector, not raw YAML', async () => {
      const user = userEvent.setup();
      renderPanel({ yamlContent: FALLBACK_OUTPUT_YAML });

      await user.click(screen.getByText('select-output-fallback'));

      // The container shows its members as a navigable list (each opens its own config) rather
      // than a raw YAML editor.
      expect(await screen.findByText('Outputs')).toBeInTheDocument();
      expect(screen.getByText('gcp_pubsub')).toBeInTheDocument();
      expect(screen.getByText('redpanda')).toBeInTheDocument();
      expect(screen.queryByTestId('node-yaml')).not.toBeInTheDocument();

      // Clicking a member navigates the inspector to that output's own config editor.
      await user.click(screen.getByText('gcp_pubsub'));
      const editor = (await screen.findByTestId('node-yaml')) as HTMLTextAreaElement;
      expect(editor.value).toContain('project: my-project');
    });

    test('surfaces a lint problem for the selected node in the inspector', async () => {
      const user = userEvent.setup();
      // Line 2 (`generate:`) is inside the input node's YAML range.
      renderPanel({ lintHints: [{ line: 2, column: 1, hint: 'invalid input config', lintType: 'config' }] as never });

      await user.click(screen.getByText('select-input'));

      expect(await screen.findByText('invalid input config')).toBeInTheDocument();
      // Shown in the inspector's error panel (and counted in the floating problems chip).
      expect(screen.getAllByText('1 problem').length).toBeGreaterThan(0);
    });

    test('view mode keeps field-mappable lint hints in the banner (no form renders them)', async () => {
      const user = userEvent.setup();
      // "field mapping is required" would anchor to the mapping input in edit mode — but the
      // read-only inspector renders no form fields, so the banner must keep it.
      render(
        <PipelineEditorProvider>
          <VisualEditorPanel
            componentList={{} as ComponentList}
            components={mockComponents.generateInput ? [mockComponents.generateInput] : []}
            lintHints={[{ line: 2, column: 1, hint: 'field mapping is required', lintType: 'config' }] as never}
            mode="view"
            onYamlChange={rs.fn()}
            yamlContent={sampleYaml}
          />
        </PipelineEditorProvider>
      );

      await user.click(screen.getByText('select-input'));
      expect(await screen.findByText('field mapping is required')).toBeInTheDocument();
    });

    test('the problems chip lists lint hints and clicking one selects the offending node', async () => {
      const user = userEvent.setup();
      // Line 2 (`generate:`) maps to the input node.
      renderPanel({ lintHints: [{ line: 2, column: 1, hint: 'invalid input config', lintType: 'config' }] as never });

      await user.click(screen.getByTestId('pipeline-problems-chip'));
      const list = screen.getByTestId('pipeline-problems-list');
      expect(list).toHaveTextContent('invalid input config');

      // Clicking the problem selects the node — its config opens in the inspector.
      await user.click(screen.getByText('invalid input config'));
      expect(((await screen.findByTestId('node-yaml')) as HTMLTextAreaElement).value).toContain('generate');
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
      // Line 7 is the case's malformed `check` condition.
      renderPanel({
        yamlContent: switchYaml,
        lintHints: [{ line: 7, column: 1, hint: 'expected end quote', lintType: 'config' }] as never,
      });

      await user.click(screen.getByTestId('pipeline-problems-chip'));
      await user.click(screen.getByText('expected end quote'));

      // The whole entry node opens in the inspector — not the condition-only editor ("Condition (check)"
      // is unique to it). The condition stays editable via the embedded "Routing condition" section.
      const editor = (await screen.findByTestId('node-yaml')) as HTMLTextAreaElement;
      expect(editor.value).toContain('message: hi');
      expect(screen.queryByText('Condition (check)')).not.toBeInTheDocument();
      expect(screen.getByText('Routing condition')).toBeInTheDocument();
    });
  });

  describe('missing secrets', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal Connect secret reference, not a JS template
    const yamlWithSecretRef = 'input:\n  redpanda:\n    sasl:\n      - password: ${secrets.KAFKA_PASSWORD}\n';

    test('surfaces a missing secret in the problems panel and opens the add-secrets flow', async () => {
      const user = userEvent.setup();
      mockSecretsData = { secrets: [{ id: 'EXISTS' }] };
      renderPanel({ yamlContent: yamlWithSecretRef });

      // The missing secret is folded into the unified problems chip (no separate banner).
      const chip = await screen.findByTestId('pipeline-problems-chip');
      expect(chip).toHaveTextContent('1 missing secret');

      await user.click(chip);
      expect(screen.getByTestId('pipeline-problems-secrets')).toHaveTextContent('KAFKA_PASSWORD');

      await user.click(screen.getByTestId('missing-secrets-add'));
      expect(screen.getByTestId('add-secrets-dialog')).toHaveTextContent('KAFKA_PASSWORD');
    });

    test('does not surface missing secrets when they exist, or in view mode', () => {
      mockSecretsData = { secrets: [{ id: 'KAFKA_PASSWORD' }] };
      const { unmount } = renderPanel({ yamlContent: yamlWithSecretRef });
      expect(screen.queryByTestId('pipeline-problems-chip')).not.toBeInTheDocument();
      unmount();

      // View mode never runs the missing-secrets check, so nothing surfaces.
      mockSecretsData = { secrets: [{ id: 'EXISTS' }] };
      renderPanel({ yamlContent: yamlWithSecretRef, mode: 'view' });
      expect(screen.queryByTestId('pipeline-problems-chip')).not.toBeInTheDocument();
    });
  });

  describe('shortcuts and selection sync', () => {
    test('escape clears the selection and Delete removes the selected node', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel();

      // Escape → the rail slides out and unmounts.
      await openNodeInspectorAndBlur(user, 'select-input');
      await user.keyboard('{Escape}');
      await waitForElementToBeRemoved(() => screen.queryByTestId('node-yaml'));

      // Delete → asks to confirm, then removes the selected processor from the YAML.
      await openNodeInspectorAndBlur(user, 'select-proc0');
      await user.keyboard('{Delete}');
      await user.click(await screen.findByRole('button', { name: 'Remove' }));
      expect(onYamlChange).toHaveBeenCalledTimes(1);
      expect(onYamlChange.mock.calls[0][0]).not.toContain('message: hi');
    });

    test('canvas shortcuts stay inert while an interactive control (e.g. a button) has focus', async () => {
      const user = userEvent.setup();
      renderPanel();

      // The clicked mock button keeps focus, standing in for a toolbar button / Radix trigger.
      await openNodeInspector(user, 'select-proc0');

      // Delete must not stage the node for removal, and `/` must not open the command palette.
      await user.keyboard('{Delete}');
      expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
      await user.keyboard('/');
      expect(screen.queryByPlaceholderText('Search nodes and actions…')).not.toBeInTheDocument();

      // Once focus leaves the control, the same keys work again.
      screen.getByText('select-proc0').blur();
      await user.keyboard('/');
      expect(await screen.findByPlaceholderText('Search nodes and actions…')).toBeInTheDocument();
    });

    test('deselects when an external edit leaves a different component at the selected position', async () => {
      const user = userEvent.setup();
      // Edit targets are positional, so after a reorder `proc-0` resolves to a different component —
      // the inspector must close rather than silently show (and edit) the wrong node.
      const panelProps = {
        componentList: {} as ComponentList,
        components: [],
        mode: 'edit' as const,
        onYamlChange: rs.fn(),
      };
      const { rerender } = render(
        <PipelineEditorProvider>
          <VisualEditorPanel {...panelProps} yamlContent={twoProcs(logProc, mappingProc)} />
        </PipelineEditorProvider>
      );

      await user.click(screen.getByText('select-proc0'));
      expect(((await screen.findByTestId('node-yaml')) as HTMLTextAreaElement).value).toContain('message: hi');

      // An in-place edit keeps proc-0 a `log`, so the selection survives.
      rerender(
        <PipelineEditorProvider>
          <VisualEditorPanel {...panelProps} yamlContent={twoProcs('log:\n        message: bye', mappingProc)} />
        </PipelineEditorProvider>
      );
      expect(screen.getByTestId('node-yaml')).toBeInTheDocument();

      // A reorder (e.g. undo of a head insert, YAML-lane edit) puts `mapping` at proc-0 → deselect.
      rerender(
        <PipelineEditorProvider>
          <VisualEditorPanel {...panelProps} yamlContent={twoProcs(mappingProc, logProc)} />
        </PipelineEditorProvider>
      );
      await waitForElementToBeRemoved(() => screen.queryByTestId('node-yaml'));
    });
  });

  describe('view mode and templates', () => {
    test('view mode inspector is read-only — no apply or remove actions', async () => {
      const user = userEvent.setup();
      const { onYamlChange } = renderPanel({ mode: 'view' });

      await user.click(screen.getByText('select-input'));
      // The component is shown (read-only), but there's no way to apply or remove it.
      await screen.findByTestId('node-config-view');
      expect(screen.queryByRole('button', { name: 'Apply changes' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
      expect(onYamlChange).not.toHaveBeenCalled();
    });

    test('view mode lists the fields a node sets', async () => {
      const user = userEvent.setup();
      renderPanel({ mode: 'view' });

      await user.click(screen.getByText('select-proc0'));
      const config = await screen.findByTestId('node-config-view');
      expect(within(config).getByText('message')).toBeInTheDocument();
      expect(within(config).getByText('hi')).toBeInTheDocument();
      expect(within(config).queryByTestId('node-yaml')).not.toBeInTheDocument();
    });

    test('view mode shows YAML on request, and keeps it for the next node', async () => {
      const user = userEvent.setup();
      renderPanel({ mode: 'view' });

      await user.click(screen.getByText('select-proc0'));
      const config = await screen.findByTestId('node-config-view');
      await user.click(within(config).getByRole('button', { name: 'YAML' }));
      expect(within(config).getByTestId('node-yaml')).toHaveValue('log:\n  message: hi');
      await user.click(screen.getByText('select-input'));
      expect(within(await screen.findByTestId('node-config-view')).getByTestId('node-yaml')).toBeInTheDocument();
    });

    test("view mode shows a case entry's routing condition read-only, above its config", async () => {
      const user = userEvent.setup();
      renderPanel({
        mode: 'view',
        yamlContent: `input:
  generate:
    mapping: 'root = {}'
pipeline:
  processors:
    - switch:
        - check: this.region == "us"
          processors:
            - log:
                message: hi
output:
  drop: {}`,
      });

      await user.click(screen.getByText('select-case-entry'));
      const condition = await screen.findByTestId('case-condition-view');
      expect(condition).toHaveTextContent('this.region == "us"');
      expect(within(condition).queryByRole('textbox')).not.toBeInTheDocument();
      expect(within(screen.getByTestId('node-config-view')).getByText('hi')).toBeInTheDocument();
    });

    test('view mode links a step to the resource it uses, and the resource back to it', async () => {
      const user = userEvent.setup();
      renderPanel({ mode: 'view', yamlContent: RESOURCE_YAML });

      await user.click(screen.getByText('select-proc0'));
      await user.click(within(await screen.findByTestId('node-config-view')).getByRole('button', { name: 'c' }));
      expect(within(await screen.findByTestId('config-defaults')).getByText('5m')).toBeInTheDocument();
      const user0 = within(screen.getByTestId('node-config-view')).getByRole('button', { name: 'cache in processors' });
      await user.click(user0);
      expect(within(screen.getByTestId('node-config-view')).getByText('operator')).toBeInTheDocument();
    });

    test('view mode keeps advanced defaults behind a toggle that stays open', async () => {
      const user = userEvent.setup();
      renderPanel({ components: [ADVANCED_MEMORY], mode: 'view', yamlContent: RESOURCE_YAML });

      await user.click(screen.getByText('select-cache-resource'));
      const defaults = await screen.findByTestId('config-defaults');
      expect(within(defaults).getByText('ttl')).toBeInTheDocument();
      expect(within(defaults).queryByText('compaction_interval')).not.toBeInTheDocument();
      await user.click(within(defaults).getByRole('button', { name: ADVANCED_RE }));
      expect(within(defaults).getByText('60s')).toBeInTheDocument();
      expect(useCanvasViewPrefs.getState().advancedDefaults).toBe(true);
    });

    test('offers the template entry point for a genuinely blank config', () => {
      renderPanel({ onBrowseTemplates: rs.fn(), yamlContent: '   \n# just a comment\n' });
      expect(screen.getByTestId('browse-templates-cta')).toBeInTheDocument();
    });

    test('does not offer a template when the config has content but parses to no pipeline', () => {
      // Valid YAML that lost its input/output/pipeline sections (e.g. from one bad edit): full of text,
      // so the template offer would clobber it. Guard on raw content, not just the empty parse.
      renderPanel({ onBrowseTemplates: rs.fn(), yamlContent: 'not-a-pipeline: true\nother: value' });
      expect(screen.queryByTestId('browse-templates-cta')).not.toBeInTheDocument();
    });
  });
});

// `swapTo` adds a button that swaps the YAML out from under the panel.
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
        componentList={{} as ComponentList}
        components={[]}
        mode="edit"
        onYamlChange={setYaml}
        yamlContent={yaml}
      />
    </PipelineEditorProvider>
  );
}

const BROKER_YAML = 'input:\n  broker:\n    inputs:\n      - kafka: {}\n      - aws_s3: {}\noutput:\n  drop: {}\n';

const WRAPPED_BROKER_YAML =
  'input:\n  broker:\n    inputs:\n      - read_until:\n          idle_timeout: 5s\n          input:\n            kafka: {}\n      - aws_s3: {}\noutput:\n  drop: {}\n';

const ALIASED_YAML =
  'defs:\n  whole: &whole\n    generate:\n      mapping: root = 1\ninput:\n  read_until:\n    idle_timeout: 5s\n    input: *whole\noutput:\n  drop: {}\n';

const canvasYaml = () => screen.getByTestId('flow-canvas').getAttribute('data-configyaml') ?? '';

describe('the VisualEditorPanel stop conditions', () => {
  test('setting one wraps the input in read_until, and the inspector stays on the input', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    await user.click(screen.getByText('select-input'));
    expect(screen.getByTestId('stop-condition-section')).toHaveTextContent(
      'Generates messages until the pipeline is stopped.'
    );
    expect(screen.getByTestId('pipeline-end-chip')).toHaveTextContent('Runs continuously');

    await user.click(screen.getByText('set-input-stop'));

    expect(canvasYaml()).toContain('read_until:\n    idle_timeout: 30s\n    input:\n      generate:');
    // Wrapping moved the component's path; the selection followed it instead of closing.
    expect(screen.getByTestId('stop-condition-section')).toHaveTextContent(
      'Stops after 30 seconds without new messages.'
    );
    expect(screen.getByTestId('pipeline-end-chip')).toHaveTextContent('Stops on its own');
  });

  test('the inspector names an input listed after its own processors', async () => {
    const user = userEvent.setup();
    render(
      <StopHarness
        initialYaml={`input:\n  processors:\n    - mapping: root = this\n${sampleYaml.slice('input:\n'.length)}`}
      />
    );
    await user.click(screen.getByText('select-input'));
    expect(screen.getByTestId('stop-condition-section')).toHaveTextContent(
      'Generates messages until the pipeline is stopped.'
    );
  });

  test('clearing it puts the input back as it was', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    await user.click(screen.getByText('set-input-stop'));
    await user.click(screen.getByText('clear-input-stop'));
    expect(canvasYaml()).not.toContain('read_until');
    expect(canvasYaml()).toContain("input:\n  generate:\n    mapping: 'root = {}'");
  });

  test('deleting a wrapped broker member removes its stop condition with it', async () => {
    const user = userEvent.setup();
    render(<StopHarness initialYaml={WRAPPED_BROKER_YAML} />);
    await user.click(screen.getByText('select-wrapped-member'));
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('kafka node and its stop condition');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(canvasYaml()).not.toContain('read_until');
    expect(canvasYaml()).not.toContain('kafka');
    expect(canvasYaml()).toContain('aws_s3');
  });

  test('a selected input that moves where it can’t be followed closes instead of looping', async () => {
    const user = userEvent.setup();
    render(<StopHarness swapTo={ALIASED_YAML} />);
    await user.click(screen.getByText('select-input'));
    expect(screen.getByTestId('stop-condition-section')).toBeInTheDocument();
    await user.click(screen.getByText('swap-yaml'));
    expect(canvasYaml()).toBe(ALIASED_YAML);
  });

  test('undo takes the stop condition off again', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    await user.click(screen.getByText('set-input-stop'));
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(canvasYaml()).toBe(sampleYaml);
  });
});
describe('the VisualEditorPanel stop conditions and pending inspector edits', () => {
  test('an edit the inspector can’t apply yet survives setting a stop condition', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    await user.click(screen.getByText('select-input'));
    const editor = screen.getByTestId('node-yaml');
    await user.clear(editor);
    await user.type(editor, 'generate:{enter}  mapping: [[');

    await user.click(screen.getByText('set-input-stop'));

    expect(canvasYaml()).toContain('read_until:');
    // Same node, so the same editor: the half-typed text is still there to finish.
    expect(editor).toBeInTheDocument();
    expect(screen.getByTestId('node-yaml')).toHaveValue('generate:\n  mapping: [');
  });

  test('a member’s unfinished edit survives its broker gaining a stop condition', async () => {
    const user = userEvent.setup();
    render(<StopHarness initialYaml={BROKER_YAML} />);
    await user.click(screen.getByText('select-wrapped-member'));
    const editor = screen.getByTestId('node-yaml');
    await user.clear(editor);
    await user.type(editor, 'kafka:{enter}  topics: [[');

    await user.click(screen.getByText('set-broker-stop'));

    expect(canvasYaml()).toContain('read_until:');
    expect(screen.getByTestId('node-yaml')).toHaveValue('kafka:\n  topics: [');
  });

  test('a pending inspector edit lands before the input is wrapped', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    await user.click(screen.getByText('select-input'));
    const editor = screen.getByTestId('node-yaml');
    await user.clear(editor);
    await user.type(editor, 'generate:{enter}  mapping: root = 42');
    await user.click(screen.getByText('set-input-stop'));
    expect(canvasYaml()).toContain('read_until:');
    expect(canvasYaml()).toContain('mapping: root = 42');
  });

  test('undoing after a flushed edit takes off only the stop condition', async () => {
    const user = userEvent.setup();
    render(<StopHarness />);
    await user.click(screen.getByText('select-input'));
    const editor = screen.getByTestId('node-yaml');
    await user.clear(editor);
    await user.type(editor, 'generate:{enter}  mapping: root = 42');
    await user.click(screen.getByText('set-input-stop'));

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(canvasYaml()).not.toContain('read_until');
    expect(canvasYaml()).toContain('mapping: root = 42');
  });
});
