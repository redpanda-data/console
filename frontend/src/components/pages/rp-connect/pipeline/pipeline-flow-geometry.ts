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

import type { FitViewOptions, Node } from '@xyflow/react';

import type { FlowCardData } from './pipeline-flow-canvas-nodes';

export type FlowViewport = { left: number; top: number; width: number; height: number; zoom: number };
// Flow → minimap pixels, per axis.
// The share of the diagram's area inside the viewport.
export function shareInView(bounds: ScopeBounds, vp: FlowViewport): number {
  const area = (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY);
  if (area <= 0) {
    return 1;
  }
  const w = Math.min(bounds.maxX, vp.left + vp.width) - Math.max(bounds.minX, vp.left);
  const h = Math.min(bounds.maxY, vp.top + vp.height) - Math.max(bounds.minY, vp.top);
  return (Math.max(0, w) * Math.max(0, h)) / area;
}

const FIT_PADDING = 0.2;
// Below this a card's text is too small to read.
export const READABLE_FIT_ZOOM = 0.6;
// Room left of the first card when the view opens at the start.
const START_INSET_PX = 32;

type FlowRect = { x: number; y: number; width: number; height: number };

// The zoom a padded fit of `bounds` would take.
export const fitZoomOf = (bounds: FlowRect, width: number, height: number): number =>
  Math.min(width / (bounds.width * (1 + FIT_PADDING)), height / (bounds.height * (1 + FIT_PADDING)));

// Room kept above the graph for the controls over the canvas's top-left, and below it at the edge.
const TOP_CLEARANCE_PX = 48;
const EDGE_PX = 16;

// The middle of the leftmost top-level card, where the flow starts; the graph's without one.
function startCentreY(nodes: Node[], bounds: FlowRect): number {
  const first = nodes
    .filter((node) => !node.parentId)
    .reduce<Node | undefined>((best, node) => (best && best.position.x <= node.position.x ? best : node), undefined);
  return first ? first.position.y + (first.measured?.height ?? first.height ?? 0) / 2 : bounds.y + bounds.height / 2;
}

// The vertical extent of the top-level cards between flow x `left` and `right`; `bounds` without any.
function windowBounds(nodes: Node[], bounds: FlowRect, left: number, right: number): FlowRect {
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    const width = node.measured?.width ?? node.width ?? 0;
    if (!node.parentId && node.position.x <= right && node.position.x + width >= left) {
      top = Math.min(top, node.position.y);
      bottom = Math.max(bottom, node.position.y + (node.measured?.height ?? node.height ?? 0));
    }
  }
  return top < bottom ? { ...bounds, y: top, height: bottom - top } : bounds;
}

// The flow's start at the left edge, readable. Vertically, by the cards that view shows: centred
// above the bottom `inset` the legend covers when they fit there, else as high as the top controls
// allow when they fit the pane, else centred on the first card.
export function startViewport(nodes: Node[], bounds: FlowRect, width: number, height: number, inset = 0) {
  const zoom = READABLE_FIT_ZOOM;
  const x = START_INSET_PX - bounds.x * zoom;
  const shown = windowBounds(nodes, bounds, -x / zoom, (width - x) / zoom);
  const bottom = height - Math.max(inset, EDGE_PX);
  if (shown.height * zoom <= bottom - TOP_CLEARANCE_PX) {
    return { x, y: (TOP_CLEARANCE_PX + bottom) / 2 - (shown.y + shown.height / 2) * zoom, zoom };
  }
  if (shown.height * zoom <= height - TOP_CLEARANCE_PX - EDGE_PX) {
    return { x, y: TOP_CLEARANCE_PX - shown.y * zoom, zoom };
  }
  return { x, y: height / 2 - startCentreY(nodes, bounds) * zoom, zoom };
}

// The plain fit padding, raised at the top to clear the controls there and at the bottom to clear
// the legend.
export function fitPadding(height: number, inset: number): FitViewOptions['padding'] {
  const side = (height - height / (1 + FIT_PADDING)) / 2;
  return {
    x: FIT_PADDING,
    top: `${Math.round(Math.max(side, TOP_CLEARANCE_PX))}px`,
    bottom: `${Math.round(Math.max(side, inset))}px`,
  };
}

// Bounding box of top-level nodes at their layout size; measured (not assumed from origin) since
// resource cards can sit at negative x.
export function contentBounds(nodes: Node[]): ScopeBounds {
  const layoutSizeOnly: MeasuredById = new Map();
  const box = nodes
    .filter((node) => !node.parentId)
    .reduce<ScopeBounds | null>((acc, node) => growBounds(acc, nodeRect(node, layoutSizeOnly)), null);
  return box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}
// In scope if it's a member by id, or carries the construct's id as `ownerId` (marks outside the parser tree).
export function nodeInScope(node: Node, scope: ReadonlySet<string>): boolean {
  return scope.has(node.id) || scope.has((node.data as FlowCardData).ownerId ?? ' ');
}

export type ScopeBounds = { minX: number; minY: number; maxX: number; maxY: number };
type Point = { x: number; y: number };
export type MeasuredById = Map<string, { measured?: { width?: number; height?: number } }>;
// One rectangle over the `body` members; the `entry` marker sits outside, reached by an arm (see regionGeometry).
type ScopeGeometry = { body: ScopeBounds; entry: ScopeBounds | null };

function nodeRect(n: Node, measuredById: MeasuredById): ScopeBounds {
  const m = measuredById.get(n.id)?.measured;
  const w = (m?.width ?? n.initialWidth ?? n.width ?? 0) as number;
  const h = (m?.height ?? n.initialHeight ?? n.height ?? 0) as number;
  return { minX: n.position.x, minY: n.position.y, maxX: n.position.x + w, maxY: n.position.y + h };
}

const growBounds = (box: ScopeBounds | null, r: ScopeBounds): ScopeBounds =>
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
