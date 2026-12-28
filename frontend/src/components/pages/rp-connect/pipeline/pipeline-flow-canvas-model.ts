import type { Edge, Node } from '@xyflow/react';

import type { FlowCardData } from './pipeline-flow-canvas-nodes';
import type { FlowInsertPayload } from '../utils/pipeline-flow-layout';
import type { StopConditionDraft } from '../utils/read-until';
import type { EditTarget } from '../utils/yaml';

// In scope if it's a member by id, or carries the construct's id as `ownerId` (marks outside the parser tree).
export function nodeInScope(node: Node, scope: ReadonlySet<string>): boolean {
  return scope.has(node.id) || scope.has((node.data as FlowCardData).ownerId ?? ' ');
}

export type ScopeBounds = { minX: number; minY: number; maxX: number; maxY: number };
type Point = { x: number; y: number };
export type MeasuredById = Map<string, { measured?: { width?: number; height?: number } }>;
// One rectangle over the `body` members; the `entry` marker sits outside, reached by an arm (see regionGeometry).
type ScopeGeometry = { body: ScopeBounds; entry: ScopeBounds | null };

export function nodeRect(n: Node, measuredById: MeasuredById): ScopeBounds {
  const m = measuredById.get(n.id)?.measured;
  const w = m?.width ?? n.initialWidth ?? n.width ?? 0;
  const h = m?.height ?? n.initialHeight ?? n.height ?? 0;
  return { minX: n.position.x, minY: n.position.y, maxX: n.position.x + w, maxY: n.position.y + h };
}

export const growBounds = (box: ScopeBounds | null, r: ScopeBounds): ScopeBounds =>
  box
    ? {
        minX: Math.min(box.minX, r.minX),
        minY: Math.min(box.minY, r.minY),
        maxX: Math.max(box.maxX, r.maxX),
        maxY: Math.max(box.maxY, r.maxY),
      }
    : r;

// Split a construct's scoped members into the body (everything but the entry marker) and the entry
// marker's own rect. Prefers measured size, falling back to layout size. Null when there's no body.
export function scopeBounds(
  nodes: Node[],
  scope: ReadonlySet<string>,
  measuredById: MeasuredById,
  isEntry?: (n: Node) => boolean
): ScopeGeometry | null {
  let body: ScopeBounds | null = null;
  let entry: ScopeBounds | null = null;
  for (const n of nodes) {
    if (!nodeInScope(n, scope)) {
      continue;
    }
    const r = nodeRect(n, measuredById);
    if (isEntry?.(n)) {
      entry = r;
    } else {
      body = growBounds(body, r);
    }
  }
  return body ? { body, entry } : null;
}

export type ScopeRegion = {
  id: string;
  scope: ReadonlySet<string>;
  body: ScopeBounds;
  entry: ScopeBounds | null;
  accent: string;
  label: string;
  /** Side / top padding — larger for outer regions so nested ones don't touch. */
  pad: number;
  topPad: number;
};

// Browsers silently drop a filled div's background past ~8k–16k device px, so tall region fills are
// painted as stacked pieces capped at this. Exported so the render test can assert the cap.
export const MAX_REGION_PIECE_PX = 3000;

type RegionGeometry = {
  /** Padded body rect + optional arm rect, painted as the fill (sliced by MAX_REGION_PIECE_PX). */
  rects: ScopeBounds[];
  /** Dashed outline path in bbox-local coords: the body rectangle with an arm out to the entry. */
  path: string;
  bbox: { x: number; y: number; w: number; h: number };
  /** Body's top-left corner, where the label sits. */
  anchor: Point;
};

// A thin arm from the body edge out to the entry marker, at the marker's row.
type ScopeArm = { side: 'left' | 'right'; outerX: number; top: number; bottom: number };

// Which side of the body the entry marker sits on (undefined if it overlaps the body horizontally).
function entrySide(entry: ScopeBounds, body: ScopeBounds): 'left' | 'right' | undefined {
  return entry.maxX <= body.minX ? 'left' : entry.minX >= body.maxX ? 'right' : undefined;
}

// The arm's span at the entry marker's own row: stretched to meet the padded body `pb` when the marker
// sits clear above/below it; otherwise clamped to the body so it stays thin and can't reach into a sibling.
function armSpan(entry: ScopeBounds, pb: ScopeBounds, pad: number): { top: number; bottom: number } {
  const top = entry.minY - pad;
  const bottom = entry.maxY + pad;
  if (bottom < pb.minY) {
    return { top, bottom: pb.minY };
  }
  if (top > pb.maxY) {
    return { top: pb.maxY, bottom };
  }
  return { top: Math.max(top, pb.minY), bottom: Math.min(bottom, pb.maxY) };
}

// The arm out to the entry marker, on whichever side of the body it sits (see armSpan).
function entryArm(entry: ScopeBounds, body: ScopeBounds, pb: ScopeBounds, pad: number): ScopeArm | undefined {
  const side = entrySide(entry, body);
  if (!side) {
    return;
  }
  const { top, bottom } = armSpan(entry, pb, pad);
  return bottom > top
    ? { side, outerX: side === 'left' ? entry.minX - pad : entry.maxX + pad, top, bottom }
    : undefined;
}

// The arm's own fill rect, between the padded body's edge and the arm's outer end.
function armRect(arm: ScopeArm, pb: ScopeBounds): ScopeBounds {
  return arm.side === 'left'
    ? { minX: arm.outerX, minY: arm.top, maxX: pb.minX, maxY: arm.bottom }
    : { minX: pb.maxX, minY: arm.top, maxX: arm.outerX, maxY: arm.bottom };
}

// The body rectangle traced clockwise, poking the arm out at the entry marker's row.
function regionPath(pb: ScopeBounds, arm?: ScopeArm): Point[] {
  const pts: Point[] = [
    { x: pb.minX, y: pb.minY },
    { x: pb.maxX, y: pb.minY },
  ];
  if (arm?.side === 'right') {
    pts.push(
      { x: pb.maxX, y: arm.top },
      { x: arm.outerX, y: arm.top },
      { x: arm.outerX, y: arm.bottom },
      { x: pb.maxX, y: arm.bottom }
    );
  }
  pts.push({ x: pb.maxX, y: pb.maxY }, { x: pb.minX, y: pb.maxY });
  if (arm?.side === 'left') {
    pts.push(
      { x: pb.minX, y: arm.bottom },
      { x: arm.outerX, y: arm.bottom },
      { x: arm.outerX, y: arm.top },
      { x: pb.minX, y: arm.top }
    );
  }
  return pts;
}

// A padded body rectangle plus a thin arm out to the entry marker, so it reads as part of the area
// while the box stays clear of whatever shares the marker's column.
export function regionGeometry(
  body: ScopeBounds,
  entry: ScopeBounds | null,
  pad: number,
  topPad: number
): RegionGeometry {
  const pb = { minX: body.minX - pad, minY: body.minY - topPad, maxX: body.maxX + pad, maxY: body.maxY + pad };
  const arm = entry ? entryArm(entry, body, pb, pad) : undefined;
  const rects: ScopeBounds[] = arm ? [pb, armRect(arm, pb)] : [pb];
  const outer = rects.reduce(growBounds);
  const path = `M${regionPath(pb, arm)
    .map((p) => `${p.x - outer.minX} ${p.y - outer.minY}`)
    .join('L')}Z`;
  return {
    rects,
    path,
    bbox: { x: outer.minX, y: outer.minY, w: outer.maxX - outer.minX, h: outer.maxY - outer.minY },
    anchor: { x: pb.minX, y: pb.minY },
  };
}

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
}

export function injectNodeData(node: Node, cb: CanvasCallbacks): Node {
  const data = { ...node.data } as FlowCardData;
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

// Per-render edge styling: reference edges stay faint until an endpoint is active; a selection
// emphasizes its own edges and dims the rest; graph edges get their insert (+) handler.
export function decorateEdges(edges: Edge[], options: DecorateEdgeOptions): Edge[] {
  const { selectedScope, hoveredScope } = options;
  const activeScope = selectedScope ?? hoveredScope;
  return edges.map((edge) => {
    const next = withLabelClick(withInsertHandler(edge, options), options.onSelectNode);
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

// The node itself if editable, else its nearest owner that is.
function nearestEditableNode(node: Node, nodes: Node[]): Node | undefined {
  let current: Node | undefined = node;
  // Built on the first step up, so a click on an editable node doesn't index the whole graph.
  let nodesById: Map<string, Node> | undefined;
  while (current && !(current.data as FlowCardData).editTarget) {
    // Nodes are positioned absolutely (no RF parentId), so walk the logical owner in `data.ownerId`.
    const ownerId: string | undefined = current.parentId ?? (current.data as FlowCardData).ownerId;
    nodesById ??= new Map(nodes.map((n) => [n.id, n]));
    current = ownerId ? nodesById.get(ownerId) : undefined;
  }
  return current;
}

// What a click selects: the node itself if editable, else the nearest selectable ancestor
// (structural sub-nodes like switch cases have no `editTarget`).
export function selectionTargetForNode(
  node: Node,
  nodes: Node[]
): { id: string; target: EditTarget; caseTarget?: EditTarget } | null {
  const current = nearestEditableNode(node, nodes);
  const target = current && (current.data as FlowCardData).editTarget;
  if (!(current && target)) {
    return null;
  }
  // A case-entry node also carries its routing-condition target so the inspector can edit the condition too.
  const caseTarget = (current.data as FlowCardData).caseEditTarget;
  return caseTarget ? { id: current.id, target, caseTarget } : { id: current.id, target };
}
