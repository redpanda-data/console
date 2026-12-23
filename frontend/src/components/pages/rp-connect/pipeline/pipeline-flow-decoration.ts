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

import type { Edge, Node } from '@xyflow/react';

import type { CanvasStepMetrics } from './pipeline-flow-canvas';
import type { FlowCardData } from './pipeline-flow-canvas-nodes';
import type { CardStepMetrics } from './step-metrics-card';
import type { FlowInsertPayload } from '../utils/pipeline-flow-layout';
import type { StopConditionDraft } from '../utils/read-until';
import type { StepErrorGroup } from '../utils/step-errors';
import type { EditTarget } from '../utils/yaml';

export type CanvasCallbacks = {
  onAddConnector?: (section: string) => void;
  onAddTopic?: (section: string, componentName: string) => void;
  onAddSasl?: (section: string, componentName: string) => void;
  onSlotInsert?: (payload: FlowInsertPayload) => void;
  onSetStopCondition?: (nodeId: string, draft: StopConditionDraft | null) => boolean;
  collapsedIds: ReadonlySet<string>;
  toggleCollapse: (nodeId: string) => void;
  selectedNodeId?: string;
  /** Kind of the selected edit target — `'switchCase'` means the condition, not the component. */
  selectedTargetKind?: string;
  lintErrorsByNode?: Map<string, string[]>;
  /** Deprecation warnings by node id. */
  deprecationsByNode?: Map<string, string[]>;
  /** Node ids whose config differs from the last-saved pipeline. */
  unsavedNodeIds?: ReadonlySet<string>;
  flashNodeIds?: ReadonlySet<string>;
  flashToken?: number;
  /** Node ids present on the previous render — anything new is "appearing". */
  previousIds: ReadonlySet<string>;
  /** Metrics footers by node id. */
  stepCards?: ReadonlyMap<string, CardStepMetrics>;
  /** Latest error and warning log lines by node id. */
  stepLogs?: ReadonlyMap<string, StepErrorGroup>;
};

// Edit-mode fixes for a card's missing pieces: an empty section, a missing topic or SASL user.
function wireConnectorActions(data: FlowCardData, cb: CanvasCallbacks): void {
  if (data.label === 'none' && cb.onAddConnector) {
    data.onAddConnector = cb.onAddConnector;
  }
  if (data.missingTopic && cb.onAddTopic) {
    data.onAddTopic = cb.onAddTopic;
  }
  if (data.missingSasl && cb.onAddSasl) {
    data.onAddSasl = cb.onAddSasl;
  }
}

// Edit-mode inserts: a container's "add child" action and an insert slot's (+).
function wireInsertActions(data: FlowCardData, node: Node, cb: CanvasCallbacks): void {
  if (data.addAction && cb.onSlotInsert) {
    const payload = data.addAction.payload;
    data.onAddChild = () => cb.onSlotInsert?.(payload);
  }
  if (data.stopSlot && cb.onSetStopCondition) {
    const setStop = cb.onSetStopCondition;
    data.onSetStopCondition = (draft) => setStop(node.id, draft);
  }
  if (node.type === 'flowInsert' && cb.onSlotInsert) {
    (data as { onInsert?: (payload: FlowInsertPayload) => void }).onInsert = cb.onSlotInsert;
  }
}

// Collapse toggle and the selection ring.
function applyInteractionState(data: FlowCardData, node: Node, cb: CanvasCallbacks): void {
  if (data.collapsible) {
    data.collapsed = cb.collapsedIds.has(node.id);
    data.onToggle = () => cb.toggleCollapse(node.id);
  }
  if (cb.selectedNodeId && node.id === cb.selectedNodeId) {
    // The target kind picks whether to ring the condition row (case) or the whole card (component).
    if (data.caseEditTarget && cb.selectedTargetKind === 'switchCase') {
      data.conditionSelected = true;
    } else {
      data.selected = true;
    }
  }
}

// Lint and deprecation badges.
function applyIssueBadges(data: FlowCardData, node: Node, cb: CanvasCallbacks): void {
  const lintErrors = cb.lintErrorsByNode?.get(node.id);
  if (lintErrors?.length) {
    data.lintErrors = lintErrors;
  }
  const deprecations = cb.deprecationsByNode?.get(node.id);
  if (deprecations?.length) {
    data.deprecations = deprecations;
  }
}

// Issue badges, the unsaved dot, and the undo/redo pulse.
function applyStatusMarks(data: FlowCardData, node: Node, cb: CanvasCallbacks): void {
  applyIssueBadges(data, node, cb);
  // A condition edit is attributed to the non-rendered case-wrapper node — also mark its stand-in entry card.
  if (cb.unsavedNodeIds?.has(node.id) || (data.caseOwnerId && cb.unsavedNodeIds?.has(data.caseOwnerId))) {
    data.unsaved = true;
  }
  if (cb.flashNodeIds?.has(node.id)) {
    data.flash = true;
    data.flashToken = cb.flashToken;
  }
  const logged = cb.stepLogs?.get(node.id);
  if (logged) {
    data.loggedErrors = logged;
  }
}

export function injectNodeData(node: Node, cb: CanvasCallbacks): Node {
  const data = { ...node.data } as FlowCardData;
  data.stepMetrics = cb.stepCards?.get(node.id);
  applyInteractionState(data, node, cb);
  applyStatusMarks(data, node, cb);
  wireConnectorActions(data, cb);
  wireInsertActions(data, node, cb);
  // New nodes appear in place: drop the transform transition so they snap, then fade + grow in (`appeared`).
  if (!cb.previousIds.has(node.id)) {
    data.appeared = true;
    return {
      ...node,
      data,
      style: { ...(node.style as Record<string, unknown>), transition: undefined },
    };
  }
  return { ...node, data };
}

type DecorateEdgeOptions = {
  /** The selected node and all of its descendants (a container's whole subtree). */
  selectedScope?: ReadonlySet<string>;
  /** The hovered node and its descendants. */
  hoveredScope?: ReadonlySet<string>;
  onInsert?: (processorIndex: number) => void;
  /** Nested insert (into a control-flow body) carried on an edge's `slotPayload`. */
  onSlotInsert?: (payload: FlowInsertPayload) => void;
  /** Click a routing-condition label to edit its case (`selectId`/`selectTarget` on the edge). */
  onSelectNode?: (nodeId: string, target: EditTarget, caseTarget?: EditTarget) => void;
  /** Stroke width of a flow edge from the messages per second it carries (metrics on). */
  edgeWidth?: (source: string, target: string) => number | undefined;
  /** Whether messages pass along a flow edge (metrics on). */
  edgeFlows?: (source: string, target: string) => boolean;
  /** A switch's bypass while messages take it (metrics on). */
  bypass?: CanvasStepMetrics['bypass'];
};

// Reference edges are context lines: never below the "faint" tier, highlighted when an endpoint is active.
function decorateReferenceEdge(edge: Edge, activeScope: ReadonlySet<string> | undefined): Edge {
  const touchesActive = activeScope !== undefined && (activeScope.has(edge.source) || activeScope.has(edge.target));
  return { ...edge, data: { ...edge.data, emphasized: touchesActive, faint: !touchesActive } };
}

type EdgeActionData = {
  insertIndex?: number;
  slotPayload?: FlowInsertPayload;
  selectId?: string;
  selectTarget?: EditTarget;
};

// A graph edge's insert (+) handler: a top-level processor index, or a nested slot payload.
function withInsertHandler(edge: Edge, { onInsert, onSlotInsert }: DecorateEdgeOptions): Edge {
  const edgeData = edge.data as EdgeActionData | undefined;
  const insertIndex = edgeData?.insertIndex;
  const slotPayload = edgeData?.slotPayload;
  if (onInsert && edge.type === 'flowGraphEdge' && insertIndex !== undefined) {
    return { ...edge, data: { ...edge.data, onInsert: () => onInsert(insertIndex) } };
  }
  if (onSlotInsert && edge.type === 'flowGraphEdge' && slotPayload) {
    return { ...edge, data: { ...edge.data, onInsert: () => onSlotInsert(slotPayload) } };
  }
  return edge;
}

// A routing-condition label that selects its case to edit the condition.
function withLabelClick(edge: Edge, onSelectNode: DecorateEdgeOptions['onSelectNode']): Edge {
  const edgeData = edge.data as EdgeActionData | undefined;
  if (!(onSelectNode && edgeData?.selectId && edgeData.selectTarget)) {
    return edge;
  }
  const { selectId, selectTarget } = edgeData;
  return { ...edge, data: { ...edge.data, onLabelClick: () => onSelectNode(selectId, selectTarget) } };
}

export const bypassOf = (edge: Edge): string | undefined => (edge.data as { bypassOf?: string } | undefined)?.bypassOf;

// A flow edge's stroke width from its rate, moving while messages pass; reference edges and bypasses keep theirs.
function withRateWidth(edge: Edge, { edgeWidth, edgeFlows }: DecorateEdgeOptions): Edge {
  const flow = !(edge.id.startsWith('ref-') || bypassOf(edge));
  const rateWidth = edgeWidth && flow ? edgeWidth(edge.source, edge.target) : undefined;
  if (rateWidth === undefined) {
    return edge;
  }
  const flowing = edgeFlows?.(edge.source, edge.target) ?? false;
  return { ...edge, data: { ...edge.data, rateWidth, flowing } };
}

// A switch's bypass shows only while messages take it, labelled with their rate.
function withBypass(edge: Edge, { bypass }: DecorateEdgeOptions): Edge {
  const owner = bypassOf(edge);
  const shown = owner ? bypass?.(owner) : undefined;
  return shown
    ? { ...edge, hidden: false, data: { ...edge.data, label: shown.label, rateWidth: shown.width, flowing: true } }
    : edge;
}

// Per-render edge styling: reference edges stay faint until an endpoint is active; a selection
// emphasizes its own edges and dims the rest; graph edges get their insert (+) handler.
export function decorateEdges(edges: Edge[], options: DecorateEdgeOptions): Edge[] {
  const { selectedScope, hoveredScope } = options;
  const activeScope = selectedScope ?? hoveredScope;
  return edges.map((edge) => {
    const next = withBypass(
      withRateWidth(withLabelClick(withInsertHandler(edge, options), options.onSelectNode), options),
      options
    );
    if (next.id.startsWith('ref-')) {
      return decorateReferenceEdge(next, activeScope);
    }
    if (selectedScope !== undefined) {
      const touchesSelection = selectedScope.has(next.source) || selectedScope.has(next.target);
      return { ...next, data: { ...next.data, dimmed: !touchesSelection, emphasized: touchesSelection } };
    }
    return next;
  });
}

// Walk logical owners for structural nodes. Removing each visited node also breaks cycles.
function selectableOwner(node: Node, nodes: Node[]): Node | undefined {
  const remaining = new Map(nodes.map((item) => [item.id, item]));
  let current: Node | undefined = node;
  while (current && !(current.data as FlowCardData).editTarget) {
    remaining.delete(current.id);
    const ownerId: string | undefined = current.parentId ?? (current.data as FlowCardData).ownerId;
    current = ownerId ? remaining.get(ownerId) : undefined;
  }
  return current;
}

// What a click selects: the node itself if editable, else the nearest selectable ancestor
// (structural sub-nodes like switch cases have no `editTarget`).
export function selectionTargetForNode(
  node: Node,
  nodes: Node[]
): { id: string; target: EditTarget; caseTarget?: EditTarget } | null {
  const current = (node.data as FlowCardData).editTarget ? node : selectableOwner(node, nodes);
  const target = current && (current.data as FlowCardData).editTarget;
  if (!(current && target)) {
    return null;
  }
  // A case-entry node also carries its routing-condition target so the inspector can edit the condition too.
  const caseTarget = (current.data as FlowCardData).caseEditTarget;
  return caseTarget ? { id: current.id, target, caseTarget } : { id: current.id, target };
}

export type ScopeOf = (id: string | undefined) => ReadonlySet<string> | undefined;

/** A construct's scope plus the resources its members use, so selecting it keeps them lit. */
export function withUsedResources(scopeOf: ScopeOf, edges: Edge[]): ScopeOf {
  const uses = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.id.startsWith('ref-')) {
      uses.set(edge.source, [...(uses.get(edge.source) ?? []), edge.target]);
    }
  }
  return (id) => {
    const scope = scopeOf(id);
    const used = scope ? [...scope].flatMap((member) => uses.get(member) ?? []) : [];
    return scope && used.length > 0 ? new Set([...scope, ...used]) : scope;
  };
}
