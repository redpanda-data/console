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

import { type LintHint, LintHintSchema } from '@buf/redpandadata_common.bufbuild_es/redpanda/api/common/v1/linthint_pb';
import { create } from '@bufbuild/protobuf';
import { Alert, AlertDescription } from 'components/redpanda-ui/components/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from 'components/redpanda-ui/components/alert-dialog';
import { Button } from 'components/redpanda-ui/components/button';
import { Kbd } from 'components/redpanda-ui/components/kbd';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from 'components/redpanda-ui/components/tooltip';
import { extractSecretReferences, getUniqueSecretNames } from 'components/ui/secret/secret-detection';
import { Redo2, TriangleAlert, Undo2 } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import type { ComponentList } from 'protogen/redpanda/api/dataplane/v1/pipeline_pb';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useListSecretsQuery } from 'react-query/api/secret';
import { formatShortcut, modKey, shiftKey } from 'utils/shortcuts';
import { pluralizeWithNumber } from 'utils/string';
import { showToast } from 'utils/toast.utils';

import { LaneToolbar } from './lane-toolbar-slot';
import type { InspectorChildItem } from './node-config-form';
import type { ResourceLinks } from './node-config-view';
import { NodeInspector, type PendingNodeCommit } from './node-inspector';
import { CanvasCommandPalette } from './pipeline-canvas-command-palette';
import { PipelineEndChip } from './pipeline-end-chip';
import { PipelineFlowCanvas } from './pipeline-flow-canvas';
import { PipelineFlowSkeleton } from './pipeline-flow-skeleton';
import { type PipelineProblem, PipelineProblemsPanel } from './pipeline-problems-panel';
import { PipelineUnsavedPanel } from './pipeline-unsaved-panel';
import {
  StepMetricsInspectorSection,
  type StepMetricsSource,
  StepMetricsToolbar,
  type StepMetricsView,
  useStepMetricsView,
} from './step-metrics-panel';
import { TemplateGalleryCta } from './template-cta';
import { usePipelineEditorStore } from './use-pipeline-editor-store';
import { AddConnectorDialog } from '../onboarding/add-connector-dialog';
import { AddSecretsDialog } from '../onboarding/add-secrets-dialog';
import type { ConnectComponentSpec, ConnectComponentType } from '../types/schema';
import { deprecationMessage, findDeprecatedUsages } from '../utils/deprecation';
import { pipelineEndStatus } from '../utils/input-end-behavior';
import { changedNodeIds, changedNodeIdsFromBaseline, nodeConfigSignatures } from '../utils/pipeline-diff';
import type { FlowInsertPayload } from '../utils/pipeline-flow-layout';
import {
  inputEndRows,
  type PipelineFlowNode,
  parsePipelineFlowTree,
  resourceLinksOf,
  shouldOfferTemplate,
} from '../utils/pipeline-flow-parser';
import { mapLintHintsToNodes } from '../utils/pipeline-lint';
import {
  resolveStopCondition,
  type StopConditionDraft,
  sameStopCondition,
  setStopCondition,
} from '../utils/read-until';
import {
  appendResource,
  buildInsertableComponent,
  componentKeyAt,
  countResourceReferences,
  createResourceAndReturnLabel,
  type EditTarget,
  editTargetsEqual,
  firstKey,
  getComponentAt,
  insertComponentAt,
  isStopConditionSet,
  type ResourceArrayKey,
  type ResourceKind,
  removeComponentAt,
  resourceArrayKey,
  resourceTargetKind,
  seqLengthAt,
  setComponentAt,
} from '../utils/yaml';

// Types the insert (+) picker offers: pipeline steps plus the resources they reference.
const INSERTABLE_TYPES = ['processor', 'cache', 'rate_limit'] satisfies ConnectComponentType[];

// Stable empty set so the "no unsaved nodes" case doesn't churn the canvas layout memo.
const EMPTY_NODE_IDS: ReadonlySet<string> = new Set();

const INSERT_KIND_LABEL: Record<'input' | 'processor' | 'output', string> = {
  input: 'an input',
  output: 'an output',
  processor: 'a processor',
};

// Where a chosen connector lands: a top-level spine slot or a nested container array.
type PendingInsert =
  | { context: 'spine'; index: number }
  | { context: 'slot'; containerPath: (string | number)[]; accepts: 'input' | 'processor' | 'output'; index: number }
  // Switch "add case": the picked step is wrapped as `{ check, output }` or `{ check, processors: [step] }`.
  | { context: 'switchCase'; containerPath: (string | number)[]; section: 'processor' | 'output' }
  // "Create new resource": create the cache/rate_limit and link it to `target`'s `resource:` field.
  | { context: 'resourceForNode'; kind: ResourceKind; target: EditTarget };

type InsertParams = {
  yaml: string;
  connectionName: string;
  connectionType: ConnectComponentType;
  target: PendingInsert;
  components: ConnectComponentSpec[];
};

// Routing-condition target for a node: output switch — the node owns it; processor switch — the
// case wrapper owns it and this node is the wrapper's first child.
function caseTargetForNode(node: PipelineFlowNode | undefined, flowNodes: PipelineFlowNode[]): EditTarget | undefined {
  if (node?.caseEditTarget) {
    return node.caseEditTarget;
  }
  if (!node?.parentId) {
    return;
  }
  const parent = flowNodes.find((n) => n.id === node.parentId);
  const firstChild = flowNodes.find((n) => n.parentId === node.parentId);
  return parent?.caseEditTarget && firstChild?.id === node.id ? parent.caseEditTarget : undefined;
}

// A processor-switch case has no rendered card, so jump to its first body step (carrying the
// case's condition target); every other node jumps to itself. Null if unjumpable.
function resolveJumpTarget(
  node: PipelineFlowNode,
  flowNodes: PipelineFlowNode[]
): { id: string; target: EditTarget; caseTarget?: EditTarget } | null {
  if (node.editTarget?.kind === 'switchCase') {
    const entry = flowNodes.find((n) => n.parentId === node.id);
    if (entry?.editTarget) {
      return { id: entry.id, target: entry.editTarget, caseTarget: node.caseEditTarget };
    }
  }
  return node.editTarget ? { id: node.id, target: node.editTarget, caseTarget: node.caseEditTarget } : null;
}

// Direct children (cases / steps) of a control-flow node as clickable inspector items; an
// output-switch case is its own entry, a processor-switch case resolves to its first body step.
function buildChildItems(
  selectedId: string,
  flowNodes: PipelineFlowNode[],
  lintByNode: Map<string, LintHint[]>
): InspectorChildItem[] {
  const items: InspectorChildItem[] = [];
  for (const child of flowNodes.filter((n) => n.parentId === selectedId)) {
    const isCaseWrapper = child.editTarget?.kind === 'switchCase';
    const entry = isCaseWrapper ? (flowNodes.find((n) => n.parentId === child.id) ?? child) : child;
    if (!entry?.editTarget) {
      continue;
    }
    const wrapperLint = child.id === entry.id ? 0 : (lintByNode.get(child.id)?.length ?? 0);
    const lintCount = (lintByNode.get(entry.id)?.length ?? 0) + wrapperLint;
    items.push({
      id: entry.id,
      target: entry.editTarget,
      caseTarget: child.caseEditTarget ?? entry.caseEditTarget,
      name: entry.label,
      condition: child.condition ?? entry.condition,
      isDefault: child.isDefault ?? entry.isDefault,
      isErrorPath: child.isErrorPath ?? entry.isErrorPath,
      lintCount: lintCount || undefined,
    });
  }
  return items;
}

const isCaseWrapper = (node: PipelineFlowNode | undefined) => node?.editTarget?.kind === 'switchCase';

// A node as a row that selects it, with the route into it and the container it sits in,
// so two steps of the same name tell apart.
function linkItem(node: PipelineFlowNode, byId: Map<string, PipelineFlowNode>): InspectorChildItem[] {
  if (!node.editTarget) {
    return [];
  }
  const parent = node.parentId ? byId.get(node.parentId) : undefined;
  const routed = isCaseWrapper(parent) ? parent : node;
  const container = isCaseWrapper(parent) && parent?.parentId ? byId.get(parent.parentId) : parent;
  return [
    {
      id: node.id,
      target: node.editTarget,
      name: node.labelText ? `${node.label} · ${node.labelText}` : node.label,
      condition: routed?.condition,
      isDefault: routed?.isDefault,
      isErrorPath: routed?.isErrorPath,
      detail: container ? `in ${container.label}` : undefined,
    },
  ];
}

// The resource the selected node uses, or the nodes using it, as rows that select them.
function buildResourceLinks(selectedId: string, flowNodes: PipelineFlowNode[]): ResourceLinks {
  const byId = new Map(flowNodes.map((n) => [n.id, n]));
  const { uses, usedBy } = resourceLinksOf(flowNodes, selectedId);
  const [item] = uses ? linkItem(uses.node, byId) : [];
  return {
    uses: item && uses ? { item, label: uses.label } : undefined,
    usedBy: usedBy.flatMap((node) => linkItem(node, byId)),
  };
}

// The component's name (its single top-level key) at a target, or undefined when unresolvable.
function componentNameAt(yaml: string, target: EditTarget): string | undefined {
  const comp = getComponentAt(yaml, target);
  return comp ? componentKeyAt(target, comp) : undefined;
}

// The next YAML plus the edit target of the node that was just added, so the caller can select it.
type InsertResult = { yaml: string; selectTarget?: EditTarget };

type SwitchCaseInsert = Extract<PendingInsert, { context: 'switchCase' }>;
type ResourceForNodeInsert = Extract<PendingInsert, { context: 'resourceForNode' }>;
type IndexedInsert = Extract<PendingInsert, { context: 'spine' | 'slot' }>;

// A new case with an empty condition, wrapping the chosen step.
function wrapAsCase(section: SwitchCaseInsert['section'], step: Record<string, unknown>): Record<string, unknown> {
  return section === 'output' ? { check: '', output: step } : { check: '', processors: [step] };
}

// Where the wrapped step sits inside the case at `caseIndex`.
function caseStepPath(target: SwitchCaseInsert, caseIndex: number): (string | number)[] {
  return target.section === 'output'
    ? [...target.containerPath, caseIndex, 'output']
    : [...target.containerPath, caseIndex, 'processors', 0];
}

// Append a new case (empty condition) wrapping the chosen step; select the step for configuring.
function insertSwitchCase(
  { yaml, connectionName, connectionType, components }: InsertParams,
  target: SwitchCaseInsert
): InsertResult | null {
  if (connectionType !== target.section) {
    return null;
  }
  const step = buildInsertableComponent(connectionName, target.section, components);
  if (!step) {
    return null;
  }
  const next = insertComponentAt(yaml, target.containerPath, Number.MAX_SAFE_INTEGER, wrapAsCase(target.section, step));
  if (next === null) {
    return null;
  }
  const caseIndex = seqLengthAt(next, target.containerPath) - 1;
  return {
    yaml: next,
    selectTarget: { kind: 'path', path: caseStepPath(target, caseIndex), componentType: target.section },
  };
}

// Point the node's `resource:` at `label`; the YAML is unchanged when the node has no object config.
function linkResourceToNode(yaml: string, target: EditTarget, label: string): string {
  const comp = getComponentAt(yaml, target);
  const name = comp ? firstKey(comp) : undefined;
  const inner = name ? comp?.[name] : undefined;
  if (!(comp && name && inner && typeof inner === 'object' && !Array.isArray(inner))) {
    return yaml;
  }
  (inner as Record<string, unknown>).resource = label;
  return setComponentAt(yaml, target, comp) ?? yaml;
}

// Create the resource and link it to the node's `resource:` in one commit, so it's never left unlinked.
function insertLinkedResource(
  { yaml, connectionName, connectionType, components }: InsertParams,
  target: ResourceForNodeInsert
): InsertResult | null {
  if (connectionType !== target.kind) {
    return null;
  }
  const created = createResourceAndReturnLabel(yaml, target.kind, connectionName, components);
  if (!created) {
    return null;
  }
  return { yaml: linkResourceToNode(created.yaml, target.target, created.label) };
}

// Caches/rate limits append to their top-level resource array.
function insertResource(
  { yaml, connectionName, components }: InsertParams,
  connectionType: 'cache' | 'rate_limit'
): InsertResult | null {
  const resource = buildInsertableComponent(connectionName, connectionType, components);
  const resourceKey: ResourceArrayKey = resourceArrayKey(connectionType);
  if (!resource) {
    return null;
  }
  const next = appendResource(yaml, resourceKey, resource);
  return next === null
    ? null
    : { yaml: next, selectTarget: { kind: 'resource', resourceKey, index: seqLengthAt(next, [resourceKey]) - 1 } };
}

// Spine or slot insert — both carry an index; the spine targets the top-level processors array.
function insertStep(
  { yaml, connectionName, components }: InsertParams,
  target: IndexedInsert,
  connectionType: 'processor' | 'input' | 'output'
): InsertResult | null {
  const component = buildInsertableComponent(connectionName, connectionType, components);
  if (!component) {
    return null;
  }
  const containerPath = target.context === 'slot' ? target.containerPath : ['pipeline', 'processors'];
  const next = insertComponentAt(yaml, containerPath, target.index, component);
  if (next === null) {
    return null;
  }
  // insertComponentAt clamps the index to the array length; mirror that to locate the new node.
  const insertedIndex = Math.min(target.index, seqLengthAt(next, containerPath) - 1);
  const selectTarget: EditTarget =
    target.context === 'slot'
      ? { kind: 'path', path: [...containerPath, insertedIndex], componentType: target.accepts }
      : { kind: 'processor', index: insertedIndex };
  return { yaml: next, selectTarget };
}

// Resolve the chosen connector + target to the next YAML (null on failure). Caches/rate limits
// append to their top-level resource arrays; everything else splices into the target container.
function buildInsertedYaml(params: InsertParams): InsertResult | null {
  const { target, connectionType } = params;
  if (target.context === 'switchCase') {
    return insertSwitchCase(params, target);
  }
  if (target.context === 'resourceForNode') {
    return insertLinkedResource(params, target);
  }
  if (connectionType === 'cache' || connectionType === 'rate_limit') {
    return insertResource(params, connectionType);
  }
  if (connectionType === 'processor' || connectionType === 'input' || connectionType === 'output') {
    return insertStep(params, target, connectionType);
  }
  return null;
}

const UNDO_SHORTCUT = formatShortcut(modKey(), 'Z');
const REDO_SHORTCUT = formatShortcut(modKey(), shiftKey(), 'Z');

const ShortcutLabel = ({ label, keys }: { label: string; keys: string }) => (
  <span className="flex items-center gap-2">
    {label}
    <Kbd size="xs" variant="filled">
      {keys}
    </Kbd>
  </span>
);

// Classify a canvas keydown; presses inside text fields / Monaco keep their own editing semantics.
type CanvasKeyAction = 'undo' | 'redo' | 'deselect' | 'delete' | 'palette';

// Focused controls own their keys: text fields / Monaco keep editing semantics, and buttons, selects,
// switches, radios, menus and our popovers (not any role="dialog", which a host shell's own dialog would
// match) must not have Delete open the confirm dialog or `/` open the palette.
const FOCUS_GUARD_SELECTOR =
  'input, textarea, select, button, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="menu"], [role="switch"], [role="radio"], [role="checkbox"], [data-slot="popover-content"], .monaco-editor';

// Unmodified canvas keys: `/` opens the palette, Escape deselects, Delete/Backspace deletes.
function plainCanvasKeyAction(e: KeyboardEvent): CanvasKeyAction | null {
  // `/` opens the palette — ⌘K is taken by the outer app-shell search.
  if (e.key === '/' && !(e.metaKey || e.ctrlKey || e.altKey)) {
    return 'palette';
  }
  if (e.key === 'Escape') {
    return 'deselect';
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    return 'delete';
  }
  return null;
}

// History chords: ⌘Z undoes, ⌘⇧Z / ⌘Y redo.
function historyKeyAction(e: KeyboardEvent): CanvasKeyAction | null {
  if (!(e.metaKey || e.ctrlKey)) {
    return null;
  }
  const key = e.key.toLowerCase();
  if (key === 'y' || (key === 'z' && e.shiftKey)) {
    return 'redo';
  }
  if (key === 'z') {
    return 'undo';
  }
  return null;
}

function canvasKeyAction(e: KeyboardEvent): CanvasKeyAction | null {
  // Another layer (a chip popover, a dialog) already handled this key.
  if (e.defaultPrevented) {
    return null;
  }
  const target = e.target as HTMLElement | null;
  if (target?.closest(FOCUS_GUARD_SELECTOR)) {
    return null;
  }
  return plainCanvasKeyAction(e) ?? historyKeyAction(e);
}

// Undo/redo via YAML snapshots (⌘Z / ⌘⇧Z), stored to survive lane switches; `recordEdit` no-ops on
// unchanged round-trips and folds an external (Monaco) edit into one step when seen on return.
function useEditHistory(
  yaml: string,
  onChange: (next: string) => void,
  onNavigate?: (from: string, to: string) => void,
  // Runs before a history step applies — discards the inspector's in-flight draft (positional node
  // ids shift when a step is undone, so the draft can't safely re-commit).
  beforeApply?: () => void
) {
  const undoStack = usePipelineEditorStore((s) => s.editUndoStack);
  const redoStack = usePipelineEditorStore((s) => s.editRedoStack);
  const baseline = usePipelineEditorStore((s) => s.editBaseline);
  const recordEdit = usePipelineEditorStore((s) => s.recordEdit);
  const commitEditHistory = usePipelineEditorStore((s) => s.commitEditHistory);

  // Observe every document state; recordEdit pushes an undo step only on a real change.
  useEffect(() => {
    recordEdit(yaml);
  }, [yaml, recordEdit]);

  const undo = useCallback(() => {
    if (undoStack.length === 0 || baseline === null) {
      return;
    }
    beforeApply?.();
    const target = undoStack.at(-1) as string;
    commitEditHistory({ undo: undoStack.slice(0, -1), redo: [baseline, ...redoStack], baseline: target });
    onChange(target);
    onNavigate?.(baseline, target);
  }, [undoStack, redoStack, baseline, commitEditHistory, onChange, onNavigate, beforeApply]);

  const redo = useCallback(() => {
    if (redoStack.length === 0 || baseline === null) {
      return;
    }
    beforeApply?.();
    const target = redoStack[0];
    commitEditHistory({ undo: [...undoStack, baseline], redo: redoStack.slice(1), baseline: target });
    onChange(target);
    onNavigate?.(baseline, target);
  }, [undoStack, redoStack, baseline, commitEditHistory, onChange, onNavigate, beforeApply]);

  return { undo, redo, canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 };
}

type VisualEditorPanelProps = {
  mode: 'view' | 'edit' | 'create';
  yamlContent: string;
  onYamlChange: (yaml: string) => void;
  /** Parsed component specs, used to generate templates for inserted components. */
  components: ConnectComponentSpec[];
  /** Raw component list for the connector picker. */
  componentList: ComponentList;
  /** Server lint hints, surfaced in context on the nodes they map to. */
  lintHints?: LintHint[];
  /** Reused page flows (edit mode only): add input/output placeholders, redpanda setup hints. */
  onAddConnector?: (type: ConnectComponentType | 'resource') => void;
  onAddTopic?: (section: string, componentName: string) => void;
  onAddSasl?: (section: string, componentName: string) => void;
  /** Open the template gallery (edit mode); shows a floating entry point when empty. */
  onBrowseTemplates?: () => void;
  /** Switch to the YAML lane and reveal the given node there (inspector "View in YAML"). */
  onNavigateToYaml?: (nodeId: string) => void;
  /** The pipeline config is still loading — the canvas shows a skeleton until it's ready. */
  isLoading?: boolean;
  /** A deployed pipeline (view mode): show live per-step metrics on the canvas. */
  stepMetrics?: StepMetricsSource;
};

type NodeRef = { id: string; target: EditTarget; caseTarget?: EditTarget };
// `name` snapshots the component's key at selection time: targets are positional, so a reorder can
// leave a different component at the same target — the name mismatch lets us detect that.
type SelectedNode = NodeRef & { name?: string };

// Inspector edits auto-commit on leave / save (no per-node Apply): `commitRef` holds the selected
// node's pending commit, flushed before selection changes and on save; a flush consumes the draft,
// so flushing at multiple points never double-applies.
function usePendingNodeCommit(yamlContent: string, onYamlChange: (yaml: string) => void) {
  const commitRef = useRef<PendingNodeCommit | null>(null);
  const yamlRef = useRef(yamlContent);
  yamlRef.current = yamlContent;
  // Returns the YAML after the flush, for a caller that edits on top of it in the same tick.
  const commitPending = useCallback((): string => {
    const pending = commitRef.current;
    if (!pending) {
      return yamlRef.current;
    }
    const next = pending.commit(yamlRef.current);
    if (next !== yamlRef.current) {
      onYamlChange(next);
      yamlRef.current = next;
    }
    return next;
  }, [onYamlChange]);

  // Expose the flush so the page's pipeline Save commits the still-selected node before saving.
  const setPendingEditCommit = usePipelineEditorStore((s) => s.setPendingEditCommit);
  useEffect(() => {
    setPendingEditCommit(commitPending);
    return () => setPendingEditCommit(null);
  }, [commitPending, setPendingEditCommit]);

  return { commitRef, yamlRef, commitPending };
}

// The node open in the inspector, how it changes (committing the previous node's draft first), and
// the canvas recentre target for selections made away from the canvas.
function useInspectorSelection(yamlContent: string, onYamlChange: (yaml: string) => void) {
  const { commitRef, yamlRef, commitPending } = usePendingNodeCommit(yamlContent, onYamlChange);
  const [selected, setSelected] = useState<SelectedNode | null>(null);
  // Recenter the canvas on a node picked from the command palette (token re-pans on re-pick).
  const [focus, setFocus] = useState<{ id: string; token: number }>({ id: '', token: 0 });

  // Select a different node (or none), committing the current node's pending edits first. The name
  // is read pre-commit, which is safe: the commit rewrites a node in place and never reorders.
  const selectNode = useCallback(
    (next: NodeRef | null) => {
      commitPending();
      setSelected(next ? { ...next, name: componentNameAt(yamlRef.current, next.target) } : null);
    },
    [commitPending, yamlRef]
  );
  // Select AND recenter (palette jump, problems list, inspector child nav) — the node may be off-screen.
  const selectAndReveal = useCallback(
    (next: NodeRef) => {
      selectNode(next);
      setFocus((f) => ({ id: next.id, token: f.token + 1 }));
    },
    [selectNode]
  );
  // Close the inspector without committing its draft (the node is gone, or being removed).
  const dropSelection = useCallback(() => {
    commitRef.current?.discard();
    setSelected(null);
  }, [commitRef]);

  // Mirror the selection into the shared store so the YAML lane (a separate tree) can reveal the node.
  const setSelectedNodeId = usePipelineEditorStore((s) => s.setSelectedNodeId);
  useEffect(() => {
    setSelectedNodeId(selected?.id ?? null);
  }, [selected, setSelectedNodeId]);

  return {
    commitRef,
    yamlRef,
    commitPending,
    selected,
    setSelected,
    focus,
    selectNode,
    selectAndReveal,
    dropSelection,
  };
}

type InspectorSelection = ReturnType<typeof useInspectorSelection>;

// The selection against the current YAML: as is; followed to its new path when it moves but stays the
// same node (a broker member, when the broker's own stop condition wraps or unwraps it); or null once
// an undo/redo or external edit removes the node or puts a different component at its positional target.
function liveSelectionOf(
  selected: SelectedNode | null,
  yamlContent: string,
  flowNodes: PipelineFlowNode[]
): SelectedNode | null {
  if (!selected) {
    return null;
  }
  const comp = getComponentAt(yamlContent, selected.target);
  if (comp !== undefined && (selected.name === undefined || componentKeyAt(selected.target, comp) === selected.name)) {
    return selected;
  }
  // Followed only to a target that really holds the component, so this settles in one sync.
  const moved = flowNodes.find((n) => n.id === selected.id)?.editTarget;
  return moved && !editTargetsEqual(moved, selected.target) && componentNameAt(yamlContent, moved) === selected.name
    ? { ...selected, target: moved }
    : null;
}

// The selection the inspector shows (see liveSelectionOf), with the state kept in step with it and a
// vanished node's stale draft dropped.
function useLiveSelection(
  selection: InspectorSelection,
  yamlContent: string,
  flowNodes: PipelineFlowNode[]
): SelectedNode | null {
  const { selected, setSelected, dropSelection } = selection;
  const liveSelected = useMemo(
    () => liveSelectionOf(selected, yamlContent, flowNodes),
    [selected, yamlContent, flowNodes]
  );
  useEffect(() => {
    if (liveSelected === selected) {
      return;
    }
    if (liveSelected) {
      setSelected(liveSelected);
    } else {
      dropSelection();
    }
  }, [liveSelected, selected, setSelected, dropSelection]);
  return liveSelected;
}

// Undo/redo plus its feedback: a brief pulse on the node(s) a step touched, so the change is easy to
// spot, and an inspector-form remount onto the restored YAML.
function useCanvasHistory(
  yamlContent: string,
  onYamlChange: (yaml: string) => void,
  commitRef: InspectorSelection['commitRef']
) {
  const [flash, setFlash] = useState<{ ids: ReadonlySet<string>; token: number }>({ ids: new Set(), token: 0 });
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped on undo/redo so the inspector form remounts to the restored YAML instead of keeping
  // (now stale) in-place edit state. Same-node commits/resyncs deliberately do NOT bump it.
  const [formEpoch, setFormEpoch] = useState(0);
  const handleNavigate = useCallback((from: string, to: string) => {
    setFormEpoch((e) => e + 1);
    const ids = changedNodeIds(from, to);
    if (ids.length === 0) {
      return;
    }
    setFlash((f) => ({ ids: new Set(ids), token: f.token + 1 }));
    if (flashTimer.current) {
      clearTimeout(flashTimer.current);
    }
    flashTimer.current = setTimeout(() => setFlash((f) => ({ ids: new Set(), token: f.token })), 1400);
  }, []);
  useEffect(() => () => clearTimeout(flashTimer.current ?? undefined), []);

  const discardPendingEdit = useCallback(() => {
    commitRef.current?.discard();
  }, [commitRef]);
  const history = useEditHistory(yamlContent, onYamlChange, handleNavigate, discardPendingEdit);
  return { ...history, flash, formEpoch };
}

type CanvasHistory = ReturnType<typeof useCanvasHistory>;

// Nodes whose config differs from the last-saved pipeline (unsaved dot); view mode is never unsaved.
// The baseline is signed once per save — re-signing the constant initialYaml on every keystroke
// would double the diff's parse cost.
function useUnsavedNodes(yamlContent: string, isEditing: boolean, flowNodes: PipelineFlowNode[]) {
  const initialYaml = usePipelineEditorStore((s) => s.initialYaml);
  const baselineSignatures = useMemo(
    () => (isEditing && initialYaml !== null ? nodeConfigSignatures(initialYaml) : null),
    [isEditing, initialYaml]
  );
  const unsavedNodeIds = useMemo(
    () => (baselineSignatures ? new Set(changedNodeIdsFromBaseline(baselineSignatures, yamlContent)) : EMPTY_NODE_IDS),
    [baselineSignatures, yamlContent]
  );
  // Jumpable list for the floating "unsaved" panel — only nodes with an edit target can be selected.
  const unsavedNodeList = useMemo(
    () =>
      flowNodes
        .filter((n) => unsavedNodeIds.has(n.id) && n.editTarget)
        .map((n) => ({ id: n.id, label: n.label, detail: n.labelText })),
    [flowNodes, unsavedNodeIds]
  );
  return { unsavedNodeIds, unsavedNodeList };
}

// Node-mapped lint hints, each clickable to select its node; `mapped` lets the rest be listed inert.
function nodeProblems(
  lintByNode: Map<string, LintHint[]>,
  flowNodes: PipelineFlowNode[]
): { list: PipelineProblem[]; mapped: Set<LintHint> } {
  const nodesById = new Map(flowNodes.map((n) => [n.id, n]));
  const mapped = new Set<LintHint>();
  const list: PipelineProblem[] = [];
  for (const [nodeId, hints] of lintByNode) {
    const node = nodesById.get(nodeId);
    const caseTarget = caseTargetForNode(node, flowNodes);
    for (const hint of hints) {
      mapped.add(hint);
      list.push({
        key: `${nodeId}-${hint.line}:${hint.column}-${hint.hint}`,
        message: hint.hint,
        line: hint.line || undefined,
        nodeId,
        nodeLabel: node?.label,
        target: node?.editTarget,
        caseTarget,
      });
    }
  }
  return { list, mapped };
}

// Flat problems list for the floating overview: node-mapped hints are clickable, the rest inert.
function buildProblems(
  all: LintHint[],
  lintByNode: Map<string, LintHint[]>,
  flowNodes: PipelineFlowNode[]
): PipelineProblem[] {
  if (all.length === 0) {
    return [];
  }
  const { list, mapped } = nodeProblems(lintByNode, flowNodes);
  const unmapped = all
    .filter((hint) => !mapped.has(hint))
    .map((hint) => ({
      key: `unmapped-${hint.line}:${hint.column}-${hint.hint}`,
      message: hint.hint,
      line: hint.line || undefined,
    }));
  return [...list, ...unmapped];
}

// Each node's hint messages, for its canvas badge and inspector.
function hintMessagesByNode(hintsByNode: Map<string, LintHint[]>): Map<string, string[]> {
  return new Map([...hintsByNode].map(([id, hints]) => [id, hints.map((h) => h.hint)]));
}

// Deprecated components in use, as located hints: they map to nodes and problems the way lint does.
function useDeprecations(yamlContent: string, components: ConnectComponentSpec[], flowNodes: PipelineFlowNode[]) {
  const hints = useMemo(
    () =>
      findDeprecatedUsages(yamlContent, components).map(({ notice, range }) =>
        create(LintHintSchema, {
          line: range.startLineNumber,
          column: range.startColumn,
          hint: deprecationMessage(notice),
        })
      ),
    [yamlContent, components]
  );
  const byNode = useMemo(() => mapLintHintsToNodes(yamlContent, hints), [yamlContent, hints]);
  const deprecationsByNode = useMemo(() => hintMessagesByNode(byNode), [byNode]);
  const deprecations = useMemo(() => buildProblems(hints, byNode, flowNodes), [hints, byNode, flowNodes]);
  return { deprecationsByNode, deprecations };
}

type FlowOverviewOptions = {
  yamlContent: string;
  components: ConnectComponentSpec[];
  lintHints?: LintHint[];
  isEditing: boolean;
  selectedId?: string;
};

// What the canvas overlays show about the document: its nodes, lint, deprecations, unsaved changes,
// and the selected node's children for the inspector.
function useFlowOverview({ yamlContent, components, lintHints, isEditing, selectedId }: FlowOverviewOptions) {
  const flowNodes = useMemo(() => parsePipelineFlowTree(yamlContent).nodes, [yamlContent]);
  const offerTemplate = useMemo(() => shouldOfferTemplate(yamlContent, flowNodes), [yamlContent, flowNodes]);

  // Map server lint hints to their nodes (badge on the node, full messages in the inspector).
  const lintByNode = useMemo(() => mapLintHintsToNodes(yamlContent, lintHints ?? []), [yamlContent, lintHints]);
  const lintMessagesByNode = useMemo(() => hintMessagesByNode(lintByNode), [lintByNode]);
  const { unsavedNodeIds, unsavedNodeList } = useUnsavedNodes(yamlContent, isEditing, flowNodes);

  const childItems = useMemo<InspectorChildItem[]>(
    () => (selectedId ? buildChildItems(selectedId, flowNodes, lintByNode) : []),
    [selectedId, flowNodes, lintByNode]
  );
  const problems = useMemo(
    () => buildProblems(lintHints ?? [], lintByNode, flowNodes),
    [lintHints, lintByNode, flowNodes]
  );
  const { deprecationsByNode, deprecations } = useDeprecations(yamlContent, components, flowNodes);
  // The pipeline ends when its top-level input does (a broker/sequence aggregates its members).
  const pipelineEnd = useMemo(() => {
    const top = flowNodes.find((n) => n.section === 'input' && n.parentId === 'section-input' && n.endBehavior);
    return { status: pipelineEndStatus(top?.endBehavior), behavior: top?.endBehavior, rows: inputEndRows(flowNodes) };
  }, [flowNodes]);

  return {
    flowNodes,
    offerTemplate,
    lintByNode,
    lintMessagesByNode,
    deprecationsByNode,
    deprecations,
    unsavedNodeIds,
    unsavedNodeList,
    childItems,
    problems,
    pipelineEnd,
  };
}

type FlowOverview = ReturnType<typeof useFlowOverview>;

// Secrets referenced as ${secrets.X} that don't exist yet — surfaced with a quick-add flow.
function useMissingSecrets(yamlContent: string, isEditing: boolean, onYamlChange: (yaml: string) => void) {
  const { data: secretsResponse } = useListSecretsQuery({}, { enabled: isEditing });
  const [isSecretsDialogOpen, setIsSecretsDialogOpen] = useState(false);
  const existingSecrets = useMemo(
    () => (secretsResponse?.secrets ? secretsResponse.secrets.map((s) => s?.id || '').filter(Boolean) : []),
    [secretsResponse]
  );
  const missingSecrets = useMemo(() => {
    // Only warn once the secrets list has actually loaded.
    if (!(isEditing && secretsResponse)) {
      return [];
    }
    const referenced = getUniqueSecretNames(extractSecretReferences(yamlContent));
    const existingSet = new Set(existingSecrets);
    return referenced.filter((name) => !existingSet.has(name));
  }, [isEditing, secretsResponse, yamlContent, existingSecrets]);

  // Rename a missing secret by rewriting references in the YAML (the visual lane has no text editor).
  const handleRenameSecretReferences = useCallback(
    (oldName: string, newName: string) => {
      const updated = yamlContent.replaceAll(`\${secrets.${oldName}}`, `\${secrets.${newName}}`);
      if (updated !== yamlContent) {
        onYamlChange(updated);
      }
    },
    [yamlContent, onYamlChange]
  );

  return { existingSecrets, missingSecrets, isSecretsDialogOpen, setIsSecretsDialogOpen, handleRenameSecretReferences };
}

// Deletes are confirmed: the trash action / Delete key stage the target, the dialog commits it.
function usePendingDelete(
  yamlContent: string,
  onYamlChange: (yaml: string) => void,
  dropSelection: () => void,
  flowNodes: PipelineFlowNode[]
) {
  const [pendingDelete, setPendingDelete] = useState<EditTarget | null>(null);
  const pendingDeleteComponent = useMemo(
    () => (pendingDelete ? getComponentAt(yamlContent, pendingDelete) : undefined),
    [pendingDelete, yamlContent]
  );
  const pendingDeleteName =
    pendingDelete && pendingDeleteComponent ? componentKeyAt(pendingDelete, pendingDeleteComponent) : undefined;
  const pendingDeleteHasStop = isStopConditionSet(
    pendingDelete
      ? flowNodes.find((n) => editTargetsEqual(n.editTarget, pendingDelete))?.stopSlot?.condition
      : undefined
  );

  // Warn when other nodes still reference the resource by label — deleting would leave them dangling.
  const pendingDeleteRefCount = useMemo(() => {
    if (pendingDelete?.kind !== 'resource') {
      return 0;
    }
    const comp = getComponentAt(yamlContent, pendingDelete);
    const label = comp && typeof comp.label === 'string' ? comp.label : undefined;
    // Kind-scoped: a same-labelled resource of the other kind must not inflate the warning.
    return label ? countResourceReferences(yamlContent, label, resourceTargetKind(pendingDelete)) : 0;
  }, [pendingDelete, yamlContent]);

  const confirmDeleteNode = useCallback(() => {
    if (pendingDelete) {
      const next = removeComponentAt(yamlContent, pendingDelete);
      if (next === null) {
        // Removal can fail on YAML the surgical editor can't safely rewrite (e.g. a shared anchor) — say so.
        showToast({ status: 'error', title: 'Couldn’t remove this node — edit it in the YAML view instead.' });
      } else {
        onYamlChange(next);
      }
    }
    // Deleting discards any pending edit for the node (don't commit it).
    dropSelection();
    setPendingDelete(null);
  }, [pendingDelete, yamlContent, onYamlChange, dropSelection]);

  return {
    pendingDelete,
    setPendingDelete,
    pendingDeleteName,
    pendingDeleteHasStop,
    pendingDeleteRefCount,
    confirmDeleteNode,
  };
}

type PendingDelete = ReturnType<typeof usePendingDelete>;

type StopConditionEdit = { yaml: string } | { error: string };

// The YAML with a node's stop condition set (a null draft clears it), or null when nothing changes.
function stopConditionEdit(
  yaml: string,
  nodes: PipelineFlowNode[],
  nodeId: string,
  draft: StopConditionDraft | null
): StopConditionEdit | null {
  const slot = nodes.find((n) => n.id === nodeId)?.stopSlot;
  if (!slot) {
    return { error: 'Couldn’t find that input any more — it may have been removed.' };
  }
  const stop = draft ? resolveStopCondition(slot.condition, draft) : null;
  if (isStopConditionSet(stop) ? sameStopCondition(stop, slot.condition) : !slot.condition) {
    return null;
  }
  const next = setStopCondition(yaml, slot.path, stop);
  if (next === null || next === yaml) {
    return { error: 'Couldn’t update the stop condition — edit it in the YAML view instead.' };
  }
  return { yaml: next };
}

// Lands a stop condition edit in the YAML; false when it's refused, after a toast (one id, so retries don't stack).
function applyStopEdit(edit: ReturnType<typeof stopConditionEdit>, onYamlChange: (yaml: string) => void): boolean {
  if (edit && 'error' in edit) {
    showToast({ id: 'rpcn-stop-condition-edit', status: 'error', title: edit.error });
    return false;
  }
  if (edit) {
    onYamlChange(edit.yaml);
  }
  return true;
}

// Set/clear an input's stop condition (a card's stop row, inspector section). Pending inspector
// edits land first — wrapping moves the component, so a later flush would miss its path — and
// stay their own undo step.
function useSetStopCondition(
  yamlContent: string,
  flowNodes: PipelineFlowNode[],
  selection: InspectorSelection,
  onYamlChange: (yaml: string) => void
) {
  const { yamlRef, commitPending } = selection;
  const recordEdit = usePipelineEditorStore((s) => s.recordEdit);
  return useCallback(
    (nodeId: string, draft: StopConditionDraft | null): boolean => {
      const before = yamlRef.current;
      const yaml = commitPending();
      if (yaml !== before) {
        recordEdit(yaml);
      }
      // The canvas already parsed this YAML unless a pending edit just landed.
      const nodes = yaml === yamlContent ? flowNodes : parsePipelineFlowTree(yaml).nodes;
      return applyStopEdit(stopConditionEdit(yaml, nodes, nodeId, draft), onYamlChange);
    },
    [yamlRef, commitPending, flowNodes, onYamlChange, recordEdit, yamlContent]
  );
}

// The just-added node (matched by edit target in the reparse), to select so it can be configured.
function insertedNodeSelection(result: InsertResult): SelectedNode | null {
  const { selectTarget } = result;
  if (!selectTarget) {
    return null;
  }
  const added = parsePipelineFlowTree(result.yaml).nodes.find((n) => editTargetsEqual(n.editTarget, selectTarget));
  if (!added?.editTarget) {
    return null;
  }
  return {
    id: added.id,
    target: added.editTarget,
    caseTarget: added.caseEditTarget,
    name: componentNameAt(result.yaml, added.editTarget),
  };
}

// Apply an insert and auto-select the node it added. A null result means the slot's container
// vanished (e.g. an undo while the picker was open) — say so.
function applyInsertResult(
  result: InsertResult | null,
  connectionName: string,
  { onYamlChange, select }: { onYamlChange: (yaml: string) => void; select: (next: SelectedNode) => void }
): void {
  if (result === null) {
    showToast({ status: 'error', title: `Couldn’t add ${connectionName} — the insert position no longer exists.` });
    return;
  }
  onYamlChange(result.yaml);
  const added = insertedNodeSelection(result);
  if (added) {
    select(added);
  }
}

type NodeInsertOptions = {
  yamlContent: string;
  components: ConnectComponentSpec[];
  onYamlChange: (yaml: string) => void;
  selection: InspectorSelection;
};

// The connector picker's pending insert and the canvas/inspector entry points that open it. Each
// commits any pending inspector edit first — the insert builds on the current YAML, so the draft
// would otherwise be lost.
function useNodeInsert({ yamlContent, components, onYamlChange, selection }: NodeInsertOptions) {
  const { selected, setSelected, commitPending } = selection;
  const [pendingInsert, setPendingInsert] = useState<PendingInsert | null>(null);

  const handleInsertSelected = useCallback(
    (connectionName: string, connectionType: ConnectComponentType) => {
      const target = pendingInsert;
      setPendingInsert(null);
      if (target !== null) {
        const result = buildInsertedYaml({ yaml: yamlContent, connectionName, connectionType, target, components });
        applyInsertResult(result, connectionName, { onYamlChange, select: setSelected });
      }
    },
    [pendingInsert, components, yamlContent, onYamlChange, setSelected]
  );

  // In-container "+": open the picker filtered to the slot's type.
  const handleSlotInsert = useCallback(
    (payload: FlowInsertPayload) => {
      commitPending();
      if (payload.kind === 'addChild') {
        setPendingInsert({
          context: 'switchCase',
          containerPath: payload.containerPath,
          section: payload.section,
        });
        return;
      }
      setPendingInsert({
        context: 'slot',
        containerPath: payload.containerPath,
        accepts: payload.accepts,
        index: payload.index,
      });
    },
    [commitPending]
  );
  const handleSpineInsert = useCallback(
    (index: number) => {
      commitPending();
      setPendingInsert({ context: 'spine', index });
    },
    [commitPending]
  );

  // "Create new resource" from a node's resource field: the pick is created and linked in one step.
  const handleRequestCreateResource = useCallback(
    (kind: ResourceKind) => {
      if (selected) {
        // Flush in-progress edits first — the insert re-links the node on the current YAML.
        commitPending();
        setPendingInsert({ context: 'resourceForNode', kind, target: selected.target });
      }
    },
    [selected, commitPending]
  );

  return {
    pendingInsert,
    setPendingInsert,
    handleInsertSelected,
    handleSlotInsert,
    handleSpineInsert,
    handleRequestCreateResource,
  };
}

type NodeInsert = ReturnType<typeof useNodeInsert>;

type CanvasKeyboardOptions = {
  isEditing: boolean;
  selection: InspectorSelection;
  history: CanvasHistory;
  stageDelete: (target: EditTarget) => void;
  /** One of the editor's own dialogs is open. */
  dialogOpen: boolean;
};

// Canvas shortcuts (`/` palette, Escape, Delete, undo/redo), and the palette they open.
function useCanvasKeyboard({ isEditing, selection, history, stageDelete, dialogOpen }: CanvasKeyboardOptions) {
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const { selected, selectNode } = selection;
  const { undo, redo } = history;

  useEffect(() => {
    const handlers: Record<CanvasKeyAction, (e: KeyboardEvent) => void> = {
      palette: (e) => {
        e.preventDefault();
        setIsPaletteOpen(true);
      },
      deselect: () => selectNode(null),
      delete: (e) => {
        if (isEditing && selected) {
          e.preventDefault();
          stageDelete(selected.target);
        }
      },
      undo: (e) => {
        if (isEditing) {
          e.preventDefault();
          undo();
        }
      },
      redo: (e) => {
        if (isEditing) {
          e.preventDefault();
          redo();
        }
      },
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // Shortcuts stay inert while one of the editor's own dialogs is open. Checked against component
      // state, not a role="dialog" query, so a host-shell dialog can't disable us.
      if (dialogOpen || isPaletteOpen) {
        return;
      }
      const action = canvasKeyAction(e);
      if (action) {
        handlers[action](e);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isEditing, undo, redo, selected, selectNode, stageDelete, dialogOpen, isPaletteOpen]);

  return { isPaletteOpen, setIsPaletteOpen };
}

// Selection entry points away from the inspector: the canvas itself, the command palette's
// "go to", the floating unsaved list, and "View in YAML" for the open node.
function useSelectionEntryPoints(
  flowNodes: PipelineFlowNode[],
  selection: InspectorSelection,
  onNavigateToYaml: VisualEditorPanelProps['onNavigateToYaml']
) {
  const { selected, selectNode, selectAndReveal } = selection;
  // Stable canvas callbacks — inline arrows here would change identity every render and
  // defeat the canvas's Dagre-layout memo (which keys on these props).
  const selectFromCanvas = useCallback(
    (id: string, target: EditTarget, caseTarget?: EditTarget) => selectNode({ id, target, caseTarget }),
    [selectNode]
  );
  const clearSelection = useCallback(() => selectNode(null), [selectNode]);

  // Command-palette "go to": select + recenter (only nodes with an edit target are listed).
  const jumpToNode = useCallback(
    (node: PipelineFlowNode) => {
      const jump = resolveJumpTarget(node, flowNodes);
      if (jump) {
        selectAndReveal(jump);
      }
    },
    [flowNodes, selectAndReveal]
  );
  const jumpToNodeId = useCallback(
    (nodeId: string) => {
      const node = flowNodes.find((n) => n.id === nodeId);
      if (node) {
        jumpToNode(node);
      }
    },
    [flowNodes, jumpToNode]
  );

  // Inspector and palette "View in YAML", when the page can reveal the node there.
  const openSelectedInYaml = selected && onNavigateToYaml ? () => onNavigateToYaml(selected.id) : undefined;

  return { selectFromCanvas, clearSelection, jumpToNode, jumpToNodeId, openSelectedInYaml };
}

type SelectionEntryPoints = ReturnType<typeof useSelectionEntryPoints>;

// The slot dictates the picker's component types; the top-level spine also offers resources.
function insertPickerTypes(pending: PendingInsert | null): ConnectComponentType[] {
  if (pending?.context === 'slot') {
    return [pending.accepts];
  }
  if (pending?.context === 'switchCase') {
    return [pending.section];
  }
  if (pending?.context === 'resourceForNode') {
    return [pending.kind];
  }
  return INSERTABLE_TYPES;
}

// The one component kind a slot or switch-case insert adds, if it's that narrow.
function insertSlotKind(pending: PendingInsert | null): 'input' | 'processor' | 'output' | undefined {
  if (pending?.context === 'slot') {
    return pending.accepts;
  }
  if (pending?.context === 'switchCase') {
    return pending.section;
  }
}

// Title/placeholder name the exact kind being added, e.g. "Insert an output" inside a switch.
function insertPickerCopy(pending: PendingInsert | null): { title: string; searchPlaceholder: string } {
  if (pending?.context === 'resourceForNode') {
    return {
      title: `Add ${pending.kind === 'cache' ? 'cache' : 'rate limit'} resource`,
      searchPlaceholder: 'Search caches, rate limits…',
    };
  }
  const slotKind = insertSlotKind(pending);
  if (slotKind) {
    return { title: `Insert ${INSERT_KIND_LABEL[slotKind]}`, searchPlaceholder: `Search ${slotKind}s…` };
  }
  return { title: 'Insert a step or resource', searchPlaceholder: 'Search components…' };
}

function InsertConnectorPicker({ componentList, insert }: { componentList: ComponentList; insert: NodeInsert }) {
  const { title, searchPlaceholder } = insertPickerCopy(insert.pendingInsert);
  return (
    <AddConnectorDialog
      components={componentList}
      connectorType={insertPickerTypes(insert.pendingInsert)}
      isOpen={insert.pendingInsert !== null}
      onAddConnector={insert.handleInsertSelected}
      onCloseAddConnector={() => insert.setPendingInsert(null)}
      searchPlaceholder={searchPlaceholder}
      title={title}
    />
  );
}

const HistoryToolbar = ({ history }: { history: CanvasHistory }) => (
  <TooltipProvider>
    <div className="flex items-center gap-0.5 rounded-md border border-border bg-background/90 p-0.5 shadow-sm backdrop-blur-sm">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button aria-label="Undo" disabled={!history.canUndo} onClick={history.undo} size="icon-sm" variant="ghost">
              <Undo2 />
            </Button>
          }
        />
        <TooltipContent>
          <ShortcutLabel keys={UNDO_SHORTCUT} label="Undo" />
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button aria-label="Redo" disabled={!history.canRedo} onClick={history.redo} size="icon-sm" variant="ghost">
              <Redo2 />
            </Button>
          }
        />
        <TooltipContent>
          <ShortcutLabel keys={REDO_SHORTCUT} label="Redo" />
        </TooltipContent>
      </Tooltip>
    </div>
  </TooltipProvider>
);

type CanvasStageProps = Pick<
  VisualEditorPanelProps,
  'yamlContent' | 'onYamlChange' | 'isLoading' | 'onAddConnector' | 'onAddTopic' | 'onAddSasl' | 'onBrowseTemplates'
> & {
  isEditing: boolean;
  selection: InspectorSelection;
  history: CanvasHistory;
  overview: FlowOverview;
  insert: NodeInsert;
  entryPoints: SelectionEntryPoints;
  missingSecrets: string[];
  onAddSecrets: () => void;
  metrics: StepMetricsView;
};

// The canvas with its floating overlays: history toolbar, problems/unsaved panels, template entry point.
function CanvasStage({
  yamlContent,
  onYamlChange,
  isLoading,
  onAddConnector,
  onAddTopic,
  onAddSasl,
  onBrowseTemplates,
  isEditing,
  selection,
  history,
  overview,
  insert,
  entryPoints,
  missingSecrets,
  onAddSecrets,
  metrics,
}: CanvasStageProps) {
  const { selected, focus, selectAndReveal } = selection;
  const setStop = useSetStopCondition(yamlContent, overview.flowNodes, selection, onYamlChange);
  const handleAddConnectorSection = useCallback(
    (section: string) => onAddConnector?.(section as ConnectComponentType),
    [onAddConnector]
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {metrics.shown ? (
        <LaneToolbar>
          {(inTabRow) => (
            <StepMetricsToolbar
              inTabRow={inTabRow}
              onSettingsChange={metrics.setSettings}
              settings={metrics.settings}
              state={metrics.state}
            />
          )}
        </LaneToolbar>
      ) : null}
      <div className="relative min-h-0 flex-1">
        {/* Don't mount the canvas pre-hydration — its parse debounce would briefly render a placeholder graph. */}
        {isLoading ? (
          <PipelineFlowSkeleton />
        ) : (
          <>
            <PipelineFlowCanvas
              configYaml={yamlContent}
              deprecationsByNode={overview.deprecationsByNode}
              flashNodeIds={history.flash.ids}
              flashToken={history.flash.token}
              focusNodeId={focus.id || undefined}
              focusToken={focus.token}
              lintErrorsByNode={overview.lintMessagesByNode}
              onAddConnector={isEditing && onAddConnector ? handleAddConnectorSection : undefined}
              onAddSasl={isEditing ? onAddSasl : undefined}
              onAddTopic={isEditing ? onAddTopic : undefined}
              onClearSelection={entryPoints.clearSelection}
              onInsert={isEditing ? insert.handleSpineInsert : undefined}
              onSelectNode={entryPoints.selectFromCanvas}
              onSetStopCondition={isEditing ? setStop : undefined}
              onSlotInsert={isEditing ? insert.handleSlotInsert : undefined}
              selectedNodeId={selected?.id}
              selectedTargetKind={selected?.target.kind}
              stepMetrics={metrics.shown ? metrics.canvas : undefined}
              unsavedNodeIds={overview.unsavedNodeIds}
            />
            <div className="absolute top-3 left-3 z-10 flex items-center gap-2">
              {isEditing ? <HistoryToolbar history={history} /> : null}
              <PipelineEndChip
                behavior={overview.pipelineEnd.behavior}
                onSelectInput={entryPoints.jumpToNodeId}
                rows={overview.pipelineEnd.rows}
                status={overview.pipelineEnd.status}
              />
            </div>
            <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-2">
              <PipelineProblemsPanel
                deprecations={overview.deprecations}
                missingSecrets={missingSecrets}
                onAddSecrets={isEditing ? onAddSecrets : undefined}
                onSelectProblem={(id, target, caseTarget) => selectAndReveal({ id, target, caseTarget })}
                problems={overview.problems}
              />
              <PipelineUnsavedPanel nodes={overview.unsavedNodeList} onSelect={entryPoints.jumpToNodeId} />
            </div>
            {onBrowseTemplates ? (
              <TemplateGalleryCta
                className="right-auto bottom-6 left-1/2 w-80 max-w-[calc(100%-2rem)] -translate-x-1/2"
                hint={
                  <>
                    or press{' '}
                    <Kbd size="xs" variant="filled">
                      /
                    </Kbd>{' '}
                    to search nodes &amp; actions
                  </>
                }
                onBrowseTemplates={onBrowseTemplates}
                show={isEditing && overview.offerTemplate}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

type InspectorRailProps = Pick<VisualEditorPanelProps, 'yamlContent' | 'onYamlChange' | 'components' | 'onAddTopic'> & {
  isEditing: boolean;
  selection: InspectorSelection;
  history: CanvasHistory;
  overview: FlowOverview;
  insert: NodeInsert;
  entryPoints: SelectionEntryPoints;
  stageDelete: (target: EditTarget) => void;
  metrics: StepMetricsView;
};

function stepInspectorViews(view: StepMetricsView, nodeId: string) {
  if (!view.shown) {
    return {};
  }
  const binding = view.state.bindings.get(nodeId);
  return {
    metricsSection: binding ? <StepMetricsInspectorSection binding={binding} view={view} /> : undefined,
    stepLogs: view.errors.byNode.get(nodeId),
  };
}

// Inspector rail. Animate its width (not a transform) so the canvas and its right-anchored
// minimap/zoom controls glide in lockstep instead of snapping.
function InspectorRail({
  yamlContent,
  onYamlChange,
  components,
  onAddTopic,
  isEditing,
  selection,
  history,
  overview,
  insert,
  entryPoints,
  stageDelete,
  metrics,
}: InspectorRailProps) {
  const { commitRef, commitPending, selectNode, selectAndReveal } = selection;
  const selected = useLiveSelection(selection, yamlContent, overview.flowNodes);
  const setStop = useSetStopCondition(yamlContent, overview.flowNodes, selection, onYamlChange);
  const selectedFlowNode = selected ? overview.flowNodes.find((n) => n.id === selected.id) : undefined;
  const resourceLinks = useMemo(
    () => (selected ? buildResourceLinks(selected.id, overview.flowNodes) : undefined),
    [selected, overview.flowNodes]
  );
  return (
    <AnimatePresence>
      {selected ? (
        <motion.aside
          animate={{ width: 384, opacity: 1 }}
          className="relative shrink-0 overflow-hidden"
          exit={{ width: 0, opacity: 0 }}
          initial={{ width: 0, opacity: 0 }}
          key="node-inspector"
          transition={{ type: 'tween', duration: 0.2, ease: 'easeOut' }}
        >
          {/* min-width clips the content instead of reflowing it while the rail width animates. */}
          <div className="absolute inset-0 flex min-w-[24rem] flex-col overflow-hidden border-l border-border bg-background">
            <NodeInspector
              {...stepInspectorViews(metrics, selected.id)}
              caseTarget={selected.caseTarget}
              childItems={overview.childItems}
              commitRef={isEditing ? commitRef : undefined}
              components={components}
              deprecations={overview.deprecationsByNode.get(selected.id)}
              lintHints={overview.lintByNode.get(selected.id)}
              nodeId={selected.id}
              onAddTopic={isEditing ? onAddTopic : undefined}
              onApply={onYamlChange}
              onClose={() => selectNode(null)}
              onCreateResource={isEditing ? insert.handleRequestCreateResource : undefined}
              onDelete={isEditing ? stageDelete : undefined}
              onOpenInYaml={entryPoints.openSelectedInYaml}
              onRequestCommit={isEditing ? commitPending : undefined}
              onSelectChild={selectAndReveal}
              onSetStopCondition={
                isEditing && selectedFlowNode?.stopSlot ? (draft) => setStop(selected.id, draft) : undefined
              }
              readOnly={!isEditing}
              resetToken={history.formEpoch}
              resourceLinks={resourceLinks}
              stop={
                selectedFlowNode?.stopSlot && selectedFlowNode.endBehavior
                  ? {
                      slot: selectedFlowNode.stopSlot,
                      effective: selectedFlowNode.endBehavior,
                      isGroup: selectedFlowNode.kind === 'group',
                    }
                  : undefined
              }
              target={selected.target}
              yaml={yamlContent}
            />
          </div>
        </motion.aside>
      ) : null}
    </AnimatePresence>
  );
}

const DeleteNodeDialog = ({ deletion }: { deletion: PendingDelete }) => {
  const { pendingDelete, setPendingDelete, pendingDeleteName, pendingDeleteHasStop, pendingDeleteRefCount } = deletion;
  return (
    <AlertDialog onOpenChange={(open) => (open ? undefined : setPendingDelete(null))} open={pendingDelete !== null}>
      <AlertDialogContent>
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>Remove this node?</AlertDialogTitle>
          <AlertDialogDescription>
            {pendingDeleteName ? (
              <>
                This removes the <span className="font-mono">{pendingDeleteName}</span> node
                {pendingDeleteHasStop ? ' and its stop condition' : ''} from the pipeline. You can undo it with{' '}
                {UNDO_SHORTCUT}.
              </>
            ) : (
              <>This removes the node from the pipeline. You can undo it with {UNDO_SHORTCUT}.</>
            )}
          </AlertDialogDescription>
          {pendingDeleteRefCount > 0 ? (
            <Alert className="mt-1" icon={<TriangleAlert />} variant="warning">
              <AlertDescription>
                <span>
                  This resource is still referenced by{' '}
                  <span className="font-semibold">{pluralizeWithNumber(pendingDeleteRefCount, 'node')}</span>. Removing
                  it leaves {pendingDeleteRefCount === 1 ? 'that reference' : 'those references'} pointing at a missing
                  resource.
                </span>
              </AlertDescription>
            </Alert>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel render={<Button variant="ghost">Cancel</Button>} />
          <AlertDialogAction
            onClick={deletion.confirmDeleteNode}
            render={<Button variant="destructive">Remove</Button>}
          />
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

// A resource's own card wins over the components that reference it.
function linkedNode(
  bindings: StepMetricsView['state']['bindings'],
  step: NonNullable<StepMetricsSource['initialStep']>
) {
  const matches = [...bindings.values()].filter((b) => b.path === step.path && (b.label ?? '') === (step.label ?? ''));
  return (matches.find((b) => !b.resourceNodeId) ?? matches[0])?.nodeId;
}

// The ways into the selection, and the metrics view (whose shared links select a step through them).
function useEntryPointsAndMetrics({
  overview,
  selection,
  onNavigateToYaml,
  stepMetrics,
  isEditing,
  yamlContent,
}: {
  overview: ReturnType<typeof useFlowOverview>;
  selection: ReturnType<typeof useInspectorSelection>;
  onNavigateToYaml?: VisualEditorPanelProps['onNavigateToYaml'];
  stepMetrics?: StepMetricsSource;
  isEditing: boolean;
  yamlContent: string;
}) {
  const entryPoints = useSelectionEntryPoints(overview.flowNodes, selection, onNavigateToYaml);
  const metrics = useStepMetricsView({
    source: stepMetrics,
    enabled: !isEditing,
    yaml: yamlContent,
    nodes: overview.flowNodes,
  });
  // Selection belongs to the editor. Apply a URL once the matching node is present,
  // and let subsequent clicks take precedence until the URL changes.
  const linked = isEditing ? undefined : stepMetrics?.initialStep;
  const target = linked && linkedNode(metrics.state.bindings, linked);
  const key = linked && `${linked.path}\u0000${linked.label ?? ''}`;
  const applied = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!key) {
      applied.current = undefined;
    } else if (target && applied.current !== key) {
      applied.current = key;
      entryPoints.jumpToNodeId(target);
    }
  }, [key, target, entryPoints.jumpToNodeId]);
  return { entryPoints, metrics };
}

/**
 * The Visual lane: a pannable canvas laying the pipeline out as a left→right flow. In edit mode,
 * contextual actions (add input/output, insert steps, per-node edit/remove) mutate the canonical YAML.
 */
export function VisualEditorPanel({
  mode,
  yamlContent,
  onYamlChange,
  components,
  componentList,
  lintHints,
  onAddConnector,
  onAddTopic,
  onAddSasl,
  onBrowseTemplates,
  onNavigateToYaml,
  isLoading,
  stepMetrics,
}: VisualEditorPanelProps) {
  const isEditing = mode !== 'view';
  const selection = useInspectorSelection(yamlContent, onYamlChange);
  const history = useCanvasHistory(yamlContent, onYamlChange, selection.commitRef);
  const overview = useFlowOverview({
    yamlContent,
    components,
    lintHints,
    isEditing,
    selectedId: selection.selected?.id,
  });
  const secrets = useMissingSecrets(yamlContent, isEditing, onYamlChange);
  const deletion = usePendingDelete(yamlContent, onYamlChange, selection.dropSelection, overview.flowNodes);
  const insert = useNodeInsert({ yamlContent, components, onYamlChange, selection });
  const { isPaletteOpen, setIsPaletteOpen } = useCanvasKeyboard({
    isEditing,
    selection,
    history,
    stageDelete: deletion.setPendingDelete,
    dialogOpen: insert.pendingInsert !== null || deletion.pendingDelete !== null || secrets.isSecretsDialogOpen,
  });
  const { entryPoints, metrics } = useEntryPointsAndMetrics({
    overview,
    selection,
    onNavigateToYaml,
    stepMetrics,
    isEditing,
    yamlContent,
  });

  return (
    // reducedMotion="user": the global prefers-reduced-motion CSS can't reach JS-driven motion animations.
    <MotionConfig reducedMotion="user">
      <div className="flex h-full w-full">
        <CanvasStage
          entryPoints={entryPoints}
          history={history}
          insert={insert}
          isEditing={isEditing}
          isLoading={isLoading}
          metrics={metrics}
          missingSecrets={secrets.missingSecrets}
          onAddConnector={onAddConnector}
          onAddSasl={onAddSasl}
          onAddSecrets={() => secrets.setIsSecretsDialogOpen(true)}
          onAddTopic={onAddTopic}
          onBrowseTemplates={onBrowseTemplates}
          onYamlChange={onYamlChange}
          overview={overview}
          selection={selection}
          yamlContent={yamlContent}
        />

        <InspectorRail
          components={components}
          entryPoints={entryPoints}
          history={history}
          insert={insert}
          isEditing={isEditing}
          metrics={metrics}
          onAddTopic={onAddTopic}
          onYamlChange={onYamlChange}
          overview={overview}
          selection={selection}
          stageDelete={deletion.setPendingDelete}
          yamlContent={yamlContent}
        />

        <InsertConnectorPicker componentList={componentList} insert={insert} />

        <AddSecretsDialog
          existingSecrets={secrets.existingSecrets}
          isOpen={secrets.isSecretsDialogOpen}
          missingSecrets={secrets.missingSecrets}
          onClose={() => secrets.setIsSecretsDialogOpen(false)}
          onSecretsCreated={() => secrets.setIsSecretsDialogOpen(false)}
          onUpdateEditorContent={secrets.handleRenameSecretReferences}
        />

        <CanvasCommandPalette
          canRedo={history.canRedo}
          canUndo={history.canUndo}
          nodes={overview.flowNodes}
          onJumpToNode={entryPoints.jumpToNode}
          onOpenChange={setIsPaletteOpen}
          onRedo={isEditing ? history.redo : undefined}
          onUndo={isEditing ? history.undo : undefined}
          onViewSelectedInYaml={entryPoints.openSelectedInYaml}
          open={isPaletteOpen}
        />

        <DeleteNodeDialog deletion={deletion} />
      </div>
    </MotionConfig>
  );
}
