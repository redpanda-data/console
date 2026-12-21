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

import {
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  type FitViewOptions,
  type Node,
  type NodeChange,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  useStoreApi,
  type Viewport,
  ViewportPortal,
} from '@xyflow/react';
import { cn } from 'components/redpanda-ui/lib/utils';
import { useThemeAppearance } from 'hooks/use-theme-appearance';
import { ChevronDown } from 'lucide-react';
import {
  memo,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { showToast } from 'utils/toast.utils';

import { useCanvasViewPrefs } from './canvas-view-prefs';
import { InvalidConfigNotice } from './invalid-config-notice';
import type { FlowCardData } from './pipeline-flow-canvas-nodes';
import { flowEdgeTypes, flowNodeTypes, sectionAccent } from './pipeline-flow-canvas-nodes';
import { PipelineFlowSkeleton } from './pipeline-flow-skeleton';
import type { CardStepMetrics } from './step-metrics-card';
import { useResilientParse } from './use-resilient-parse';
import { computeGraphLayout, type FlowInsertPayload } from '../utils/pipeline-flow-layout';
import { buildChildrenMap, type PipelineFlowNode } from '../utils/pipeline-flow-parser';
import type { StopConditionDraft } from '../utils/read-until';
import type { StepErrorGroup } from '../utils/step-errors';
import type { EditTarget } from '../utils/yaml';

const PARSE_DEBOUNCE_MS = 300;

// The first change after a quiet spell applies at once, so a visual edit shows on the canvas as it
// lands; during a burst the latest value applies at most once per `delay`, and always last.
function useLeadingDebouncedValue<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  const lastAppliedAt = useRef(0);
  useEffect(() => {
    if (Object.is(value, settled)) {
      return;
    }
    const apply = () => {
      lastAppliedAt.current = Date.now();
      setSettled(value);
    };
    const wait = delay - (Date.now() - lastAppliedAt.current);
    if (wait <= 0) {
      apply();
      return;
    }
    const timer = setTimeout(apply, wait);
    return () => clearTimeout(timer);
  }, [value, delay, settled]);
  return settled;
}
// How far past the diagram the canvas may be panned, so an edge node can be brought to the middle.
const PAN_PADDING = 240;

// RF's pan/zoom eases are d3-driven (JS), beyond the CSS reduced-motion rule — collapse them to instant.
const animMs = (ms: number): number =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : ms;

// Viewport moves resolve once their animation ends; surface a move that fails rather than dropping it.
const reportViewportMoveFailure = (error: unknown) => {
  showToast({ status: 'error', title: 'Failed to move the pipeline view', description: String(error) });
};

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.25;
// Floor for graphs too big to fit even at MIN_ZOOM — never below this, so it can't zoom out to a dot.
const ABSOLUTE_MIN_ZOOM = 0.05;

// Zoom-out floor: MIN_ZOOM normally, down to ABSOLUTE_MIN_ZOOM when the graph is too big to fit.
function fitMinZoom(graphW: number, graphH: number, paneW: number, paneH: number): number {
  if (graphW <= 0 || graphH <= 0 || paneW <= 0 || paneH <= 0) {
    return MIN_ZOOM;
  }
  // 0.9 leaves a little margin around the fully-zoomed-out graph.
  const fit = 0.9 * Math.min(paneW / graphW, paneH / graphH);
  return Math.min(MIN_ZOOM, Math.max(ABSOLUTE_MIN_ZOOM, fit));
}

// Bounding box of top-level nodes at their layout size; measured (not assumed from origin) since
// resource cards can sit at negative x.
function contentBounds(nodes: Node[]): ScopeBounds {
  const layoutSizeOnly: MeasuredById = new Map();
  const box = nodes
    .filter((node) => !node.parentId)
    .reduce<ScopeBounds | null>((acc, node) => growBounds(acc, nodeRect(node, layoutSizeOnly)), null);
  return box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}
// Fixed width; height tracks the diagram's aspect (clamped) so there's no unreachable letterbox space.
const MINIMAP_WIDTH = 132;
const MINIMAP_MIN_INNER_H = 32;
const MINIMAP_MAX_INNER_H = 168;
// Inset between drawing and frame so the viewport rect's border stays visible at the pan limits.
const MINIMAP_PAD = 2;
// The frame's 1px border (border-box) shrinks the svg's drawing area on each side.
const MINIMAP_BORDER = 1;

const clampValue = (value: number, lo: number, hi: number): number => Math.min(Math.max(value, lo), hi);

// Tint each blip with its node's role accent; structural marks (section labels) drop out.
function miniMapNodeColor(node: Node): string {
  return sectionAccent((node.data as FlowCardData | undefined)?.section) ?? 'transparent';
}

type FlowExtent = [[number, number], [number, number]];
// The live viewport in flow coordinates.
type FlowViewport = { left: number; top: number; width: number; height: number; zoom: number };
// Flow → minimap pixels, per axis.
type MiniMapProjection = {
  mapW: number;
  mapH: number;
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
};
type MiniMapLayout = {
  viewport: FlowViewport;
  ext: ScopeBounds;
  canPanX: boolean;
  canPanY: boolean;
  projection: MiniMapProjection;
  /** The viewport rect, in minimap pixels. */
  view: { x: number; y: number; w: number; h: number };
};

function flowViewport([tx, ty, zoom]: [number, number, number], paneWidth: number, paneHeight: number): FlowViewport {
  return { left: -tx / zoom, top: -ty / zoom, width: paneWidth / zoom, height: paneHeight / zoom, zoom };
}

// Per axis: viewport smaller than extent → whole extent is reachable, show it; else the axis is
// locked, so show the live visible window (RF pins an oversized viewport to an edge).
// The extent is unioned with the viewport because RF doesn't re-clamp the transform when
// `translateExtent` moves (an insert re-runs Dagre), so the viewport can sit partly outside the
// extent until the next pan — without the union its rect would draw past the svg edge and clip.
function miniMapWorld(ext: ScopeBounds, vp: FlowViewport): { world: ScopeBounds; canPanX: boolean; canPanY: boolean } {
  const canPanX = vp.width < ext.maxX - ext.minX;
  const canPanY = vp.height < ext.maxY - ext.minY;
  const world = {
    minX: canPanX ? Math.min(ext.minX, vp.left) : vp.left,
    maxX: canPanX ? Math.max(ext.maxX, vp.left + vp.width) : vp.left + vp.width,
    minY: canPanY ? Math.min(ext.minY, vp.top) : vp.top,
    maxY: canPanY ? Math.max(ext.maxY, vp.top + vp.height) : vp.top + vp.height,
  };
  return { world, canPanX, canPanY };
}

function miniMapProjection(world: ScopeBounds): MiniMapProjection {
  // Fill the frame's content box (frame minus its 1px border each side) so nothing is clipped.
  const mapW = MINIMAP_WIDTH - 2 * MINIMAP_BORDER;
  const worldW = Math.max(world.maxX - world.minX, 1);
  const worldH = Math.max(world.maxY - world.minY, 1);
  // Each axis scales independently so a clamp-forced aspect mismatch can't leave dead bands.
  const innerW = mapW - 2 * MINIMAP_PAD;
  const innerH = clampValue(innerW * (worldH / worldW), MINIMAP_MIN_INNER_H, MINIMAP_MAX_INNER_H);
  const scaleX = innerW / worldW;
  const scaleY = innerH / worldH;
  return {
    mapW,
    mapH: innerH + 2 * MINIMAP_PAD,
    scaleX,
    scaleY,
    offsetX: MINIMAP_PAD - world.minX * scaleX,
    offsetY: MINIMAP_PAD - world.minY * scaleY,
  };
}

function miniMapLayout(
  transform: [number, number, number],
  paneWidth: number,
  paneHeight: number,
  translateExtent: FlowExtent
): MiniMapLayout {
  const viewport = flowViewport(transform, paneWidth, paneHeight);
  // The SAME `translateExtent` passed to <ReactFlow>, so the minimap agrees with the canvas on reach.
  const [[minX, minY], [maxX, maxY]] = translateExtent;
  const ext = { minX, minY, maxX, maxY };
  const { world, canPanX, canPanY } = miniMapWorld(ext, viewport);
  const projection = miniMapProjection(world);
  const { scaleX, scaleY, offsetX, offsetY } = projection;
  // The world is built to contain the viewport (union above), so the rect needs no clamping; on a
  // locked axis it fills edge-to-edge.
  const view = {
    x: viewport.left * scaleX + offsetX,
    y: viewport.top * scaleY + offsetY,
    w: viewport.width * scaleX,
    h: viewport.height * scaleY,
  };
  return { viewport, ext, canPanX, canPanY, projection, view };
}

// The flow point to centre on for a pointer at minimap pixel (`px`, `py`): clamped to the drag
// extent, and locked to the extent centre on an axis too small to pan.
function miniMapPanCentre(layout: MiniMapLayout, px: number, py: number): { cx: number; cy: number } {
  const { ext, viewport: vp, projection, canPanX, canPanY } = layout;
  const fx = (px - projection.offsetX) / projection.scaleX;
  const fy = (py - projection.offsetY) / projection.scaleY;
  return {
    cx: canPanX ? clampValue(fx, ext.minX + vp.width / 2, ext.maxX - vp.width / 2) : (ext.minX + ext.maxX) / 2,
    cy: canPanY ? clampValue(fy, ext.minY + vp.height / 2, ext.maxY - vp.height / 2) : (ext.minY + ext.maxY) / 2,
  };
}

// Under this share of the diagram on screen, the minimap shows where the view is.
const MINIMAP_SHOWN_BELOW = 0.75;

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

// The minimap once a good part of the diagram is out of view; with most of it on screen it would
// only repeat it, and cover cards.
function OverviewMiniMap({ nodes, translateExtent }: { nodes: Node[]; translateExtent: FlowExtent }) {
  const transform = useStore((s) => s.transform);
  const paneWidth = useStore((s) => s.width);
  const paneHeight = useStore((s) => s.height);
  const bounds = useMemo(() => contentBounds(nodes), [nodes]);
  if (shareInView(bounds, flowViewport(transform, paneWidth, paneHeight)) >= MINIMAP_SHOWN_BELOW) {
    return null;
  }
  return <PipelineMiniMap nodes={nodes} translateExtent={translateExtent} />;
}

// Overview minimap; draws only the pan-reachable world (see `miniMapWorld`). Click/drag re-centres.
// Exported for tests.
export function PipelineMiniMap({ nodes, translateExtent }: { nodes: Node[]; translateExtent: FlowExtent }) {
  const transform = useStore((s) => s.transform);
  const paneWidth = useStore((s) => s.width);
  const paneHeight = useStore((s) => s.height);
  const { setCenter } = useReactFlow();
  const draggingRef = useRef(false);
  const layout = miniMapLayout(transform, paneWidth, paneHeight, translateExtent);
  const {
    projection: { mapW, mapH, scaleX, scaleY, offsetX, offsetY },
    view,
  } = layout;

  const panToEvent = (e: ReactPointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const { cx, cy } = miniMapPanCentre(layout, e.clientX - rect.left, e.clientY - rect.top);
    setCenter(cx, cy, { zoom: layout.viewport.zoom, duration: 0 }).catch(reportViewportMoveFailure);
  };

  return (
    <div
      className="nodrag nopan absolute z-10 overflow-hidden rounded-md border border-border bg-card shadow-sm"
      style={{ width: MINIMAP_WIDTH, height: mapH + 2 * MINIMAP_BORDER, right: 52, bottom: 12 }}
    >
      <svg
        aria-label="Pipeline overview"
        className="block cursor-pointer"
        height={mapH}
        onPointerCancel={() => {
          // An interrupted drag never fires pointerup — clear the flag so moves stop re-centering.
          draggingRef.current = false;
        }}
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          panToEvent(e);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) {
            panToEvent(e);
          }
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          e.currentTarget.releasePointerCapture(e.pointerId);
        }}
        role="img"
        width={mapW}
      >
        {nodes.map((node) => {
          const color = miniMapNodeColor(node);
          if (node.parentId || color === 'transparent') {
            return null;
          }
          const w = ((node.initialWidth ?? node.width ?? 0) as number) * scaleX;
          const h = ((node.initialHeight ?? node.height ?? 0) as number) * scaleY;
          return (
            <rect
              height={Math.max(h, 2)}
              key={node.id}
              rx={1.5}
              style={{ fill: color, opacity: 0.85 }}
              width={Math.max(w, 2)}
              x={node.position.x * scaleX + offsetX}
              y={node.position.y * scaleY + offsetY}
            />
          );
        })}
        <rect
          fill="color-mix(in srgb, var(--color-primary) 12%, transparent)"
          height={view.h}
          rx={2}
          stroke="var(--color-primary)"
          strokeWidth={1.5}
          width={view.w}
          x={view.x}
          y={view.y}
        />
      </svg>
    </div>
  );
}

// Reveal margin (px), and how long to wait for the inspector rail's open animation before measuring.
const SELECTION_REVEAL_MARGIN = 32;
const RAIL_SETTLE_MS = 240;

// In scope if it's a member by id, or carries the construct's id as `ownerId` (marks outside the parser tree).
function nodeInScope(node: Node, scope: ReadonlySet<string>): boolean {
  return scope.has(node.id) || scope.has((node.data as FlowCardData).ownerId ?? ' ');
}

// Selecting a control-flow construct focuses its branch: nodes outside its scope fade back so its members read clearly.
function focusDimNodes(rfNodes: Node[], selectedNodeId: string | undefined, focusOf: ScopeOf): Node[] {
  const selectedNode = selectedNodeId ? rfNodes.find((n) => n.id === selectedNodeId) : undefined;
  const focus = selectedNode?.type === 'flowSplit' ? focusOf(selectedNodeId) : undefined;
  if (!focus) {
    return rfNodes;
  }
  return rfNodes.map((node) =>
    nodeInScope(node, focus)
      ? node
      : {
          ...node,
          style: { ...(node.style as Record<string, unknown>), opacity: 0.3, transition: 'opacity 200ms ease' },
        }
  );
}

// The graph fades back while it's showing the stale (last-good) layout, cueing that it's not live.
const staleFlowClass = (stale: boolean): string => `transition-opacity duration-200 ${stale ? 'opacity-60' : ''}`;

// Centred over the top of the canvas, above the graph; the `floating` variant owns its look.
const CANVAS_NOTICE_POSITION = 'absolute top-3 left-1/2 z-20 -translate-x-1/2';

// Banner shown while rendering the last-good graph for invalid YAML (see useResilientParse).
function StaleParseBanner({ show }: { show: boolean }) {
  if (!show) {
    return null;
  }
  return (
    <InvalidConfigNotice className={CANVAS_NOTICE_POSITION} variant="floating">
      Can&apos;t visualize the latest YAML — showing the last valid layout.
    </InvalidConfigNotice>
  );
}

// The zoom tool's armed state: a magnifier-`+` (zoom in) or `-` (zoom out) cursor, or off.
type ZoomMode = 'in' | 'out' | null;
const ZOOM_STEP = 1.5;

function cursorForMode(mode: ZoomMode): string {
  return mode === 'in' ? 'zoom-in' : mode === 'out' ? 'zoom-out' : '';
}

// Paint the magnifier cursor while the zoom tool is armed. Set inline on the container AND its pane:
// RF styles the pane cursor itself, so a Tailwind class loses but an inline style wins.
function useZoomCursor(mode: ZoomMode, ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) {
      return;
    }
    const cursor = cursorForMode(mode);
    const panes = Array.from(root.querySelectorAll<HTMLElement>('.react-flow__pane'));
    root.style.cursor = cursor;
    for (const pane of panes) {
      pane.style.cursor = cursor;
    }
    return () => {
      root.style.cursor = '';
      for (const pane of panes) {
        pane.style.cursor = '';
      }
    };
  }, [mode, ref]);
}

// Free-pan is suppressed while the zoom tool is armed — else a pan-drag ends in a click that zooms.
const canPanCanvas = (mode: ZoomMode): boolean => mode === null;

// Spring-loaded: held Z → zoom-in, held Z + Option/Alt → zoom-out, nothing held → off.
function heldZoomMode(zDown: boolean, alt: boolean): ZoomMode {
  return zDown ? (alt ? 'out' : 'in') : null;
}

// Typing, or anything inside our popovers (e.g. a stop-condition editor's radios), keeps its own keys.
// Not any role="dialog": a host shell's dialog around the canvas would match.
const isTypingTarget = (target: EventTarget | null): boolean =>
  Boolean(
    (target as HTMLElement | null)?.closest(
      'input, textarea, [contenteditable="true"], [data-slot="popover-content"], .monaco-editor'
    )
  );

// Figma-style hold-to-activate zoom: while Z is held a click zooms toward the pointer (Option/Alt to
// zoom out); releasing returns to pan/select. The wheel is left to the page. Ignored while typing.
function ZoomTool({ mode, setMode, minZoom }: { mode: ZoomMode; setMode: (next: ZoomMode) => void; minZoom: number }) {
  const { screenToFlowPosition, getZoom, setCenter } = useReactFlow();

  // Track key-hold state via keydown/keyup, plus blur so a release missed while unfocused can't leave the tool stuck on.
  useEffect(() => {
    let zDown = false;
    let altHeld = false;
    const sync = () => setMode(heldZoomMode(zDown, altHeld));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        altHeld = true;
        sync();
        return;
      }
      // Match on `code` (not `key`) so Option+Z on macOS — which emits a special character — still
      // registers as Z. Meta/Ctrl are reserved for the app shell, so ignore those combos.
      if (e.code !== 'KeyZ' || e.metaKey || e.ctrlKey || isTypingTarget(e.target)) {
        return;
      }
      e.preventDefault();
      zDown = true;
      altHeld = e.altKey;
      sync();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        altHeld = false;
      } else if (e.code === 'KeyZ') {
        zDown = false;
      } else {
        return;
      }
      sync();
    };
    const reset = () => {
      zDown = false;
      altHeld = false;
      sync();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', reset);
    };
  }, [setMode]);

  useEffect(() => {
    if (!mode) {
      return;
    }
    const onClick = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest('.react-flow__pane, .react-flow__node')) {
        return;
      }
      // Take the click before React Flow's select/deselect runs, and zoom toward the pointer.
      e.preventDefault();
      e.stopPropagation();
      const point = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const next = clampValue(getZoom() * (mode === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP), minZoom, MAX_ZOOM);
      setCenter(point.x, point.y, { zoom: next, duration: animMs(200) }).catch(reportViewportMoveFailure);
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, [mode, minZoom, screenToFlowPosition, getZoom, setCenter]);

  return null;
}

const FIT_PADDING = 0.2;
// Below this a card's text is too small to read.
const READABLE_FIT_ZOOM = 0.6;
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

// Space kept between the legend's top and the first view's cards, past its own bottom offset.
const LEGEND_CLEARANCE_PX = 20;

// The bottom strip of the pane the legend covers.
const legendInset = (legend: HTMLElement | null): number =>
  legend?.offsetHeight ? legend.offsetHeight + LEGEND_CLEARANCE_PX : 0;

const sameViewport = (a: Viewport, b: Viewport): boolean =>
  Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.zoom - b.zoom) < 0.001;

// Frames the graph in a `width`×`height` pane, above the bottom `inset` the legend covers; nothing
// while the pane or nodes are unmeasured.
function frameGraph(
  flow: ReturnType<typeof useReactFlow>,
  width: number,
  height: number,
  inset: number
): Promise<boolean> | undefined {
  const bounds = flow.getNodesBounds(flow.getNodes());
  const usable = height - inset;
  if (!(width > 0 && usable > 0 && bounds.width > 0 && bounds.height > 0)) {
    return;
  }
  // Too big to fit legibly: open at its start, readable; the rest is a pan (or Fit view) away.
  if (fitZoomOf(bounds, width, usable) < READABLE_FIT_ZOOM) {
    return flow.setViewport(startViewport(flow.getNodes(), bounds, width, height, inset));
  }
  // Small graphs stay capped so a few nodes aren't blown up.
  return flow.fitView({ padding: fitPadding(height, inset), maxZoom: 1 });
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

// Frame the graph on first load: centered and zoomed to fit, or at its start when that is too small
// to read. Retries each frame until pane size and node bounds are real, so it fires ASAP rather than
// waiting for a later resize (a visible "snap"). The legend can appear (metrics load) or resize
// after that: it frames again for it, unless the view has been moved since.
function FitOnInit({ legendRef }: { legendRef: RefObject<HTMLDivElement | null> }) {
  const nodeCount = useStore((s) => s.nodes.length);
  const storeApi = useStoreApi();
  const flow = useReactFlow();
  const doneRef = useRef(false);
  // The view this last set.
  const placedRef = useRef<Viewport | null>(null);
  const frame = useCallback(() => {
    const { width, height } = storeApi.getState();
    const moved = frameGraph(flow, width, height, legendInset(legendRef.current));
    moved
      ?.then(() => {
        placedRef.current = flow.getViewport();
      })
      .catch(reportViewportMoveFailure);
    return moved !== undefined;
  }, [storeApi, flow, legendRef]);
  useEffect(() => {
    if (doneRef.current || nodeCount === 0) {
      return;
    }
    let raf = 0;
    let tries = 0;
    const place = () => {
      if (frame()) {
        doneRef.current = true;
        return;
      }
      tries += 1;
      if (tries < 60) {
        raf = requestAnimationFrame(place);
      }
    };
    raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, [nodeCount, frame]);
  useEffect(() => {
    const legend = legendRef.current;
    if (!legend || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      const placed = placedRef.current;
      if (placed && sameViewport(placed, flow.getViewport())) {
        frame();
      }
    });
    observer.observe(legend);
    return () => observer.disconnect();
  }, [legendRef, flow, frame]);
  return null;
}

// Keeps the zoom-out floor in sync with graph size (see fitMinZoom); inside the provider for pane size.
function MinZoomController({
  graphWidth,
  graphHeight,
  onChange,
}: {
  graphWidth: number;
  graphHeight: number;
  onChange: (minZoom: number) => void;
}) {
  const paneWidth = useStore((s) => s.width);
  const paneHeight = useStore((s) => s.height);
  useEffect(() => {
    if (paneWidth > 0 && paneHeight > 0) {
      onChange(fitMinZoom(graphWidth, graphHeight, paneWidth, paneHeight));
    }
  }, [graphWidth, graphHeight, paneWidth, paneHeight, onChange]);
  return null;
}

// Recenters the viewport on a node (command-palette "go to"). Keyed by a token so re-picking the same node pans again.
function FocusNode({ nodeId, token }: { nodeId?: string; token?: number }) {
  const { getNodesBounds, setCenter, getZoom } = useReactFlow();
  // biome-ignore lint/correctness/useExhaustiveDependencies: token is the intentional re-trigger so re-picking the same node pans again.
  useEffect(() => {
    if (!nodeId) {
      return;
    }
    const bounds = getNodesBounds([nodeId]);
    if (!bounds || bounds.width === 0) {
      return;
    }
    // Keep the current zoom (clamped to a readable band) so jumping doesn't lurch the scale.
    const zoom = Math.min(Math.max(getZoom(), 0.8), 1);
    // Long ease so the pan reads as a glide, not a jump.
    setCenter(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { duration: animMs(600), zoom }).catch(
      reportViewportMoveFailure
    );
  }, [nodeId, token, getNodesBounds, setCenter, getZoom]);
  return null;
}

// Horizontal pan (screen px) that brings a node's box inside the reveal margins; 0 when it's in view.
function revealPanDx(
  bounds: { x: number; width: number },
  viewport: { x: number; zoom: number },
  paneWidth: number
): number {
  const screenLeft = bounds.x * viewport.zoom + viewport.x;
  const screenRight = (bounds.x + bounds.width) * viewport.zoom + viewport.x;
  if (screenRight > paneWidth - SELECTION_REVEAL_MARGIN) {
    // Off the right edge / behind the rail — pan content left to reveal it.
    return paneWidth - SELECTION_REVEAL_MARGIN - screenRight;
  }
  if (screenLeft < SELECTION_REVEAL_MARGIN) {
    return SELECTION_REVEAL_MARGIN - screenLeft;
  }
  return 0;
}

// Keeps the selected node visible when the inspector rail opens (a flex sibling stealing ~384px on
// the right). Once its open animation settles, nudge the viewport just enough to reveal a clipped node.
function KeepSelectionInView({ selectedNodeId, focusToken }: { selectedNodeId?: string; focusToken?: number }) {
  const { getNodesBounds, getViewport, setViewport } = useReactFlow();
  // Pane-width changes reset the settle timer, so the nudge fires once the rail stops resizing the canvas.
  const paneWidth = useStore((s) => s.width);
  // A palette "go to" centers via FocusNode; skip this nudge that cycle so the two don't compete.
  const lastFocusToken = useRef(focusToken);

  useEffect(() => {
    if (!selectedNodeId) {
      return;
    }
    if (focusToken !== lastFocusToken.current) {
      lastFocusToken.current = focusToken;
      return;
    }
    const timer = setTimeout(() => {
      const bounds = getNodesBounds([selectedNodeId]);
      if (!bounds || bounds.width === 0) {
        return;
      }
      const { x, y, zoom } = getViewport();
      const dx = revealPanDx(bounds, { x, zoom }, paneWidth);
      if (dx !== 0) {
        setViewport({ x: x + dx, y, zoom }, { duration: animMs(200) }).catch(reportViewportMoveFailure);
      }
    }, RAIL_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [selectedNodeId, paneWidth, focusToken, getNodesBounds, getViewport, setViewport]);

  return null;
}

// Padding (px) between a construct's members and the region edge; extra per nesting level so outer regions stand off.
const SCOPE_REGION_PAD = 6;
const SCOPE_REGION_TOP_PAD = 6;
const SCOPE_REGION_NEST_STEP = 4;

// The accent for a construct node; error/dead-letter paths (catch) get a distinct tone.
function constructAccent(node?: Node): string {
  const d = node?.data as FlowCardData | undefined;
  return d?.isErrorPath ? 'var(--color-destructive)' : (sectionAccent(d?.section) ?? 'var(--color-primary)');
}

type ScopeBounds = { minX: number; minY: number; maxX: number; maxY: number };
type Point = { x: number; y: number };
type MeasuredById = Map<string, { measured?: { width?: number; height?: number } }>;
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

type ScopeRegion = {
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

// One construct's enclosure: a faint dashed rect + arm to the entry marker; strengthens when the
// construct (or anything inside) is active. Non-interactive, behind the nodes, in flow coordinates.
const RegionBox = memo(({ region, active }: { region: ScopeRegion; active: boolean }) => {
  const { body, entry, accent, label, pad, topPad } = region;
  const borderColor = `color-mix(in srgb, ${accent} ${active ? 70 : 32}%, transparent)`;
  const backgroundColor = `color-mix(in srgb, ${accent} ${active ? 10 : 5}%, transparent)`;
  // Geometry is `active`-independent, so hover (colour only) doesn't recompute it.
  const { rects, path, bbox, anchor } = useMemo(
    () => regionGeometry(body, entry, pad, topPad),
    [body, entry, pad, topPad]
  );

  return (
    <>
      {/* Fill in height-capped pieces so a tall area never exceeds the browser paint limit (see MAX_REGION_PIECE_PX). */}
      {rects.flatMap((r) => {
        const width = r.maxX - r.minX;
        const height = r.maxY - r.minY;
        const pieceCount = Math.max(1, Math.ceil(height / MAX_REGION_PIECE_PX));
        const pieceHeight = height / pieceCount;
        return Array.from({ length: pieceCount }, (_, p) => {
          const topY = r.minY + p * pieceHeight;
          return (
            <div
              className="pointer-events-none absolute transition-[background-color] duration-200"
              data-region-fill="true"
              key={`${r.minX}-${topY}`}
              style={{
                transform: `translate(${r.minX}px, ${topY}px)`,
                width,
                height: pieceHeight,
                backgroundColor,
                zIndex: 0,
              }}
            />
          );
        });
      })}
      {/* Dashed border as one path — no per-piece seams. */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute"
        height={bbox.h}
        style={{ transform: `translate(${bbox.x}px, ${bbox.y}px)`, overflow: 'visible', zIndex: 0 }}
        width={bbox.w}
      >
        <path
          d={path}
          fill="none"
          stroke={borderColor}
          strokeDasharray="4 4"
          strokeLinejoin="round"
          strokeWidth={1}
          style={{ transition: 'stroke 200ms' }}
        />
      </svg>
      <div className="pointer-events-none absolute" style={{ transform: `translate(${anchor.x}px, ${anchor.y}px)` }}>
        <span
          className="absolute bottom-full left-2 mb-0.5 rounded px-1.5 py-0.5 text-2xs font-semibold tracking-wide uppercase transition-opacity duration-200"
          style={{
            color: accent,
            opacity: active ? 1 : 0.8,
            backgroundColor: 'var(--color-background)',
            border: `1px solid color-mix(in srgb, ${accent} ${active ? 55 : 32}%, transparent)`,
          }}
        >
          {label}
        </span>
      </div>
    </>
  );
});

type ScopeRegionDraft = Omit<ScopeRegion, 'pad' | 'topPad'>;
type RegionContext = {
  rfNodes: Node[];
  scopeOf: (id: string | undefined) => ReadonlySet<string> | undefined;
  nodeLookup: MeasuredById;
  /** try marker id → its fused catch marker id, so a try's area also covers its error handling. */
  tryCatchPairs: ReadonlyMap<string, string>;
};

// One construct's region (before nesting padding). Only the entry marker is held outside (reached by
// an arm); everything else — branches, the merge/join, and a try's fused catch — is in the body.
function scopeRegionDraft(node: Node, ctx: RegionContext): ScopeRegionDraft | null {
  const { rfNodes, scopeOf, nodeLookup, tryCatchPairs } = ctx;
  const own = scopeOf(node.id);
  if (!own || own.size < 2) {
    return null;
  }
  const catchId = tryCatchPairs.get(node.id);
  const scope = catchId ? new Set([...own, ...(scopeOf(catchId) ?? [])]) : own;
  const geom = scopeBounds(rfNodes, scope, nodeLookup, (n) => n.id === node.id);
  if (!geom) {
    return null;
  }
  return {
    id: node.id,
    scope,
    body: geom.body,
    entry: geom.entry,
    accent: constructAccent(node),
    label: (node.data as FlowCardData).label,
  };
}

// Faint enclosure boxes around each construct's sub-graph, emphasized when it (or anything inside) is
// active. Drawn via `ViewportPortal` (hover stays cheap); a box may span a scattered non-member card.
function ScopeRegions({
  hoveredId,
  selectedId,
  rfNodes,
  scopeOf,
  tryCatchPairs,
}: {
  hoveredId?: string;
  selectedId?: string;
  rfNodes: Node[];
  scopeOf: (id: string | undefined) => ReadonlySet<string> | undefined;
  tryCatchPairs: ReadonlyMap<string, string>;
}) {
  // The store's nodeLookup is stably mutated, so subscribing to it alone won't re-render;
  // `measuredKey` is a primitive digest that changes when cards measure, so boxes tighten to rendered sizes.
  const nodeLookup = useStore((s) => s.nodeLookup);
  // Only scoped cards affect region geometry, so the digest below covers just those — selector stays cheap.
  const scopedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const node of rfNodes) {
      if (node.type !== 'flowSplit') {
        continue;
      }
      const scope = scopeOf(node.id);
      if (scope) {
        for (const id of scope) {
          ids.add(id);
        }
      }
    }
    return ids;
  }, [rfNodes, scopeOf]);
  const measuredKey = useStore((s) => {
    // Integer digest of measured sizes (no per-frame string alloc); folds width+height so any reflow retriggers.
    let h = 0;
    for (const id of scopedIds) {
      const m = s.nodeLookup.get(id)?.measured;
      h = (h * 31 + Math.round(m?.width ?? 0)) % 2_147_483_647;
      h = (h * 31 + Math.round(m?.height ?? 0)) % 2_147_483_647;
    }
    return h;
  });
  // Geometry depends only on the layout + measurements, so cache it across hover/selection changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measuredKey re-triggers bounds when cards measure.
  const regions = useMemo<ScopeRegion[]>(() => {
    // A catch fused into a try is drawn as part of the try's area, not its own region.
    const absorbed = new Set(tryCatchPairs.values());
    const ctx: RegionContext = { rfNodes, scopeOf, nodeLookup, tryCatchPairs };
    const drafts = rfNodes
      .filter((n) => n.type === 'flowSplit' && !absorbed.has(n.id))
      .map((n) => scopeRegionDraft(n, ctx))
      .filter((d): d is ScopeRegionDraft => d !== null);
    // How many OTHER regions enclose each (its construct id is in their scope).
    const depthOf = (r: ScopeRegionDraft) => drafts.filter((o) => o.id !== r.id && o.scope.has(r.id)).length;
    const depths = drafts.map(depthOf);
    // Standoff scales with inner nesting depth (0 if none), so each enclosing box stands one step off the inner ones.
    const innerDepth = (i: number) =>
      drafts.reduce((h, o, j) => (j !== i && drafts[i].scope.has(o.id) ? Math.max(h, depths[j] - depths[i]) : h), 0);
    return drafts.map((r, i) => {
      const extra = innerDepth(i) * SCOPE_REGION_NEST_STEP;
      return { ...r, pad: SCOPE_REGION_PAD + extra, topPad: SCOPE_REGION_TOP_PAD + extra };
    });
  }, [rfNodes, scopeOf, nodeLookup, tryCatchPairs, measuredKey]);

  if (regions.length === 0) {
    return null;
  }
  // Emphasized when the active node is the construct or anywhere in its sub-graph (merge dots match via owner id).
  const activeId = hoveredId ?? selectedId;
  const activeOwner = activeId
    ? (rfNodes.find((n) => n.id === activeId)?.data as FlowCardData | undefined)?.ownerId
    : undefined;
  return (
    <ViewportPortal>
      {regions.map((region) => {
        const active =
          activeId !== undefined &&
          (region.scope.has(activeId) || (activeOwner ? region.scope.has(activeOwner) : false));
        return <RegionBox active={active} key={region.id} region={region} />;
      })}
    </ViewportPortal>
  );
}

type CanvasCallbacks = {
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

type LegendFlags = { condition: boolean; error: boolean; reference: boolean };

// A line swatch matching the edge styles drawn on the canvas.
function LegendSwatch({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <span
      className="inline-block h-0 w-5 shrink-0 align-middle"
      style={{ borderTopColor: color, borderTopWidth: 2, borderTopStyle: dashed ? 'dashed' : 'solid' }}
    />
  );
}

// A filled chip swatch for node-borne vocabulary (routing condition), vs. edge line swatches.
function LegendChipSwatch({ color }: { color: string }) {
  return (
    <span
      className="inline-block h-3 w-5 shrink-0 rounded-sm align-middle"
      style={{ backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)`, border: `1px solid ${color}` }}
    />
  );
}

const LegendItem = ({ swatch, children }: { swatch: ReactNode; children: ReactNode }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
    {swatch}
    {children}
  </span>
);

// Shows the legend as a "Legend" button, or hides it from a chevron at the end of its first row.
const LegendToggle = ({ open, onToggle }: { open: boolean; onToggle: () => void }) => (
  <button
    aria-expanded={open}
    aria-label="Legend"
    className={cn(
      'flex shrink-0 items-center gap-1 rounded-md text-2xs font-semibold tracking-wide text-muted-foreground/80 uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
      open ? 'p-0.5' : 'px-2.5 py-1.5'
    )}
    onClick={onToggle}
    type="button"
  >
    {open ? null : 'Legend'}
    <span className={cn('flex transition-transform', open ? '' : '-rotate-90')}>
      <ChevronDown className="size-3" />
    </span>
  </button>
);

// The legend's rows with a chevron that hides them, or the button that shows them.
function LegendBody({
  flags,
  extra,
  open,
  setOpen,
}: {
  flags: LegendFlags;
  extra?: ReactNode;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  return open ? (
    <div className="flex flex-col gap-1.5 py-2 pr-1.5 pl-2.5">
      {/* The toggle closes the first row rather than heading the legend: one row less. */}
      <div className="flex items-start gap-2">
        <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <LegendItem swatch={<LegendSwatch color="var(--color-primary)" />}>Flow</LegendItem>
          {flags.condition ? (
            <LegendItem swatch={<LegendChipSwatch color="var(--color-warning)" />}>Routing</LegendItem>
          ) : null}
          {flags.error ? (
            <LegendItem swatch={<LegendSwatch color="var(--color-destructive)" dashed />}>Error path</LegendItem>
          ) : null}
          {flags.reference ? (
            <LegendItem swatch={<LegendSwatch color="var(--color-muted-foreground)" dashed />}>
              Uses resource
            </LegendItem>
          ) : null}
        </div>
        <LegendToggle onToggle={() => setOpen(false)} open />
      </div>
      {extra}
    </div>
  ) : (
    <LegendToggle onToggle={() => setOpen(true)} open={false} />
  );
}

// Explains the diagram vocabulary; only the kinds present in the current diagram are listed.
function FlowLegend({
  flags,
  extra,
  ref,
}: {
  flags: LegendFlags;
  extra?: ReactNode;
  ref?: RefObject<HTMLDivElement | null>;
}) {
  const open = useCanvasViewPrefs((s) => s.legendOpen);
  const setOpen = useCanvasViewPrefs((s) => s.setLegendOpen);
  const empty = !(flags.condition || flags.error || flags.reference || extra);
  return (
    // Mounted even when empty, so the first fit can see it appear.
    <div
      className={cn(
        'nodrag nopan absolute bottom-3 left-3 z-10 flex max-w-[min(26rem,calc(100%-1.5rem))] flex-col rounded-md border border-border bg-background/90 text-body-sm text-muted-foreground shadow-sm backdrop-blur-sm',
        empty && 'hidden'
      )}
      data-testid={empty ? undefined : 'flow-legend'}
      ref={ref}
    >
      {empty ? null : <LegendBody extra={extra} flags={flags} open={open} setOpen={setOpen} />}
    </div>
  );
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

const bypassOf = (edge: Edge): string | undefined => (edge.data as { bypassOf?: string } | undefined)?.bypassOf;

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

// What a click selects: the node itself if editable, else the nearest selectable ancestor
// (structural sub-nodes like switch cases have no `editTarget`).
export function selectionTargetForNode(
  node: Node,
  nodes: Node[]
): { id: string; target: EditTarget; caseTarget?: EditTarget } | null {
  let current: Node | undefined = node;
  while (current && !(current.data as FlowCardData).editTarget) {
    // Nodes are positioned absolutely (no RF parentId), so walk the logical owner in `data.ownerId`.
    const ownerId: string | undefined = current.parentId ?? (current.data as FlowCardData).ownerId;
    current = ownerId ? nodes.find((n) => n.id === ownerId) : undefined;
  }
  const target = current && (current.data as FlowCardData).editTarget;
  if (!(current && target)) {
    return null;
  }
  // A case-entry node also carries its routing-condition target so the inspector can edit the condition too.
  const caseTarget = (current.data as FlowCardData).caseEditTarget;
  return caseTarget ? { id: current.id, target, caseTarget } : { id: current.id, target };
}

type PipelineFlowCanvasProps = {
  configYaml: string;
  /** Currently selected node id (highlighted on the canvas). */
  selectedNodeId?: string;
  /** Kind of the selected edit target — `'switchCase'` highlights the condition, not the card. */
  selectedTargetKind?: string;
  /** Lint messages mapped to node ids — badged in place on the canvas. */
  lintErrorsByNode?: Map<string, string[]>;
  /** Deprecation warnings mapped to node ids — badged in place on the canvas. */
  deprecationsByNode?: Map<string, string[]>;
  /** Node ids whose config differs from the last-saved pipeline — flagged with an unsaved dot. */
  unsavedNodeIds?: ReadonlySet<string>;
  /** Node ids to briefly pulse (e.g. after undo/redo), with a token to replay it. */
  flashNodeIds?: ReadonlySet<string>;
  flashToken?: number;
  /** Node id to recenter the viewport on (e.g. picked from the command palette); the token
      re-triggers the pan even when the same node is chosen twice. */
  focusNodeId?: string;
  focusToken?: number;
  /** Select a node by id + its edit target (clicking a node). */
  onSelectNode?: (nodeId: string, target: EditTarget, caseTarget?: EditTarget) => void;
  /** Clear the selection (clicking empty canvas). */
  onClearSelection?: () => void;
  // Edit-mode callbacks. When omitted the canvas is a read-only viewer.
  onInsert?: (processorIndex: number) => void;
  onSlotInsert?: (payload: FlowInsertPayload) => void;
  onAddConnector?: (section: string) => void;
  onAddTopic?: (section: string, componentName: string) => void;
  onAddSasl?: (section: string, componentName: string) => void;
  /** Set or clear an input's stop condition (`read_until`) from its card's stop row. */
  onSetStopCondition?: (nodeId: string, draft: StopConditionDraft | null) => boolean;
  /** Per-step metrics overlay (view mode): card footers, edge widths and their legend. */
  stepMetrics?: CanvasStepMetrics;
};

// A bypass the metrics show is an error path too.
function withShownErrors<F extends { error: boolean }>(flags: F, edges: Edge[]): F {
  return !flags.error && edges.some((e) => bypassOf(e) && !e.hidden) ? { ...flags, error: true } : flags;
}

export type CanvasStepMetrics = {
  cards: ReadonlyMap<string, CardStepMetrics>;
  edgeWidth?: (source: string, target: string) => number | undefined;
  edgeFlows?: (source: string, target: string) => boolean;
  /** The edge past a switch's cases, while messages take it. */
  bypass?: (switchId: string) => { width: number; label: string } | undefined;
  /** Latest error and warning log lines by node id. */
  logs?: ReadonlyMap<string, StepErrorGroup>;
  legend?: ReactNode;
};

// Layout-derived canvas geometry: the Dagre pass plus its pan extent, size and legend vocabulary.
function layoutCanvasGraph(nodes: PipelineFlowNode[], editable: boolean, metricsRows: boolean) {
  const layout = computeGraphLayout(nodes, editable, metricsRows);

  const margin = PAN_PADDING;
  const bounds = contentBounds(layout.rfNodes);
  const extent: FlowExtent = [
    [bounds.minX - margin, bounds.minY - margin],
    [bounds.maxX + margin, bounds.maxY + margin],
  ];

  // Which vocabularies appear — drives the adaptive legend (trivial pipelines stay legend-free).
  const legendFlags = {
    condition: layout.rfNodes.some((n: Node) => Boolean((n.data as FlowCardData | undefined)?.caseEditTarget)),
    error: layout.rfEdges.some((e: Edge) => !e.hidden && (e.data as { tone?: string } | undefined)?.tone === 'error'),
    reference: layout.rfEdges.some((e: Edge) => e.id.startsWith('ref-')),
  };

  return {
    layoutNodes: layout.rfNodes,
    layoutEdges: layout.rfEdges,
    translateExtent: extent,
    contentWidth: bounds.maxX - bounds.minX,
    contentHeight: bounds.maxY - bounds.minY,
    legend: legendFlags,
  };
}

// try marker → its fused catch marker (from the `error-<try>-<catch>` edge) so a try's region folds in its catch.
function tryCatchPairsOf(layoutEdges: Edge[]): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const edge of layoutEdges) {
    if (edge.id.startsWith('error-')) {
      pairs.set(edge.source, edge.target);
    }
  }
  return pairs;
}

type ScopeOf = (id: string | undefined) => ReadonlySet<string> | undefined;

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

// Parses (debounced, holding the last good graph) and lays out the YAML, plus each node's scope.
function useCanvasGraph(configYaml: string, editable: boolean, metricsRows: boolean) {
  const debouncedYaml = useLeadingDebouncedValue(configYaml, PARSE_DEBOUNCE_MS);
  const { nodes, error, showingStale } = useResilientParse(debouncedYaml);

  // A node's "scope" — itself plus all descendants — so selecting/hovering a container lights its whole branch.
  const childrenByParent = useMemo(() => buildChildrenMap(nodes), [nodes]);
  const scopeOf = useCallback(
    (id: string | undefined): ReadonlySet<string> | undefined => {
      if (id === undefined) {
        return;
      }
      const scope = new Set([id]);
      const queue = [id];
      while (queue.length > 0) {
        for (const child of childrenByParent.get(queue.pop() as string) ?? []) {
          scope.add(child.id);
          queue.push(child.id);
        }
      }
      return scope;
    },
    [childrenByParent]
  );

  // Expensive layout memo: the full Dagre pass plus everything derived from its geometry (pan
  // extent, legend). Keyed only on parsed nodes, edit mode and the metrics rows, so decoration changes
  // never re-run layout.
  const layout = useMemo(() => layoutCanvasGraph(nodes, editable, metricsRows), [nodes, editable, metricsRows]);
  const tryCatchPairs = useMemo(() => tryCatchPairsOf(layout.layoutEdges), [layout.layoutEdges]);
  const focusOf = useMemo(() => withUsedResources(scopeOf, layout.layoutEdges), [scopeOf, layout.layoutEdges]);
  return { ...layout, error, showingStale, scopeOf, focusOf, tryCatchPairs };
}

// The zoom tool's armed mode and the interactive zoom-out floor, with the magnifier cursor painted
// on the returned wrapper.
function useCanvasZoom() {
  // The armed zoom tool (Z / Option+Z) — drives the magnifier cursor and click-to-zoom.
  const [zoomMode, setZoomMode] = useState<ZoomMode>(null);
  // Interactive zoom-out floor — lowered for graphs too big to fit at MIN_ZOOM (MinZoomController).
  const [minZoom, setMinZoom] = useState(MIN_ZOOM);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // The legend, which the first fit keeps clear of.
  const legendRef = useRef<HTMLDivElement>(null);
  useZoomCursor(zoomMode, wrapperRef);
  return { wrapperRef, legendRef, zoomMode, setZoomMode, minZoom, setMinZoom };
}

type DecoratedNodesOptions = Omit<CanvasCallbacks, 'collapsedIds' | 'toggleCollapse' | 'previousIds'> & {
  layoutNodes: Node[];
  /** What a selected construct keeps lit. */
  focusOf: ScopeOf;
  showingStale: boolean;
};

// A new node object without `measured` makes React Flow drop its handle bounds, and edges skip the
// node until it re-measures, which a node that never resizes may never do. So every rebuilt node
// carries the size React Flow last measured for it.
function useMeasuredNodes(nodes: Node[]) {
  const measuredRef = useRef(new Map<string, NonNullable<Node['measured']>>());
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    for (const change of changes) {
      if (change.type === 'dimensions' && change.dimensions) {
        measuredRef.current.set(change.id, change.dimensions);
      }
    }
  }, []);
  const measuredNodes = useMemo(
    () =>
      nodes.map((node) => {
        const measured = measuredRef.current.get(node.id);
        return measured ? { ...node, measured } : node;
      }),
    [nodes]
  );
  return { measuredNodes, onNodesChange };
}

// Per-render node decoration (selection, lint, unsaved, collapse, edit actions) over the laid-out
// nodes, owning the collapse state and which nodes are new since the last commit.
function useDecoratedNodes({
  layoutNodes,
  focusOf,
  onAddConnector,
  onAddTopic,
  onAddSasl,
  onSlotInsert,
  onSetStopCondition,
  showingStale,
  selectedNodeId,
  selectedTargetKind,
  lintErrorsByNode,
  deprecationsByNode,
  unsavedNodeIds,
  flashNodeIds,
  flashToken,
  stepCards,
  stepLogs,
}: DecoratedNodesOptions): Node[] {
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(new Set());
  const toggleCollapse = useCallback((nodeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);
  // Node ids committed last render — anything new this render "appears" in place (see injectNodeData).
  const previousIdsRef = useRef<ReadonlySet<string>>(new Set());

  // Cheap decoration memo, keyed on decoration inputs only — a click re-runs this, not the Dagre
  // layout. Hover is excluded to stay on the cheap edges-only path.
  const rfNodes = useMemo(() => {
    const callbacks: CanvasCallbacks = {
      onAddConnector,
      onAddTopic,
      onAddSasl,
      onSlotInsert,
      // A stale layout's paths may no longer match the YAML, so its stop conditions are read-only.
      onSetStopCondition: showingStale ? undefined : onSetStopCondition,
      collapsedIds,
      toggleCollapse,
      selectedNodeId,
      selectedTargetKind,
      lintErrorsByNode,
      deprecationsByNode,
      unsavedNodeIds,
      flashNodeIds,
      flashToken,
      previousIds: previousIdsRef.current,
      stepCards,
      stepLogs,
    };
    return focusDimNodes(
      layoutNodes.map((node: Node) => injectNodeData(node, callbacks)),
      selectedNodeId,
      focusOf
    );
  }, [
    layoutNodes,
    collapsedIds,
    toggleCollapse,
    selectedNodeId,
    selectedTargetKind,
    lintErrorsByNode,
    deprecationsByNode,
    unsavedNodeIds,
    flashNodeIds,
    flashToken,
    onAddConnector,
    onAddTopic,
    onAddSasl,
    onSlotInsert,
    onSetStopCondition,
    showingStale,
    focusOf,
    stepCards,
    stepLogs,
  ]);

  // Record the committed node ids so the next render can tell which nodes are new.
  useEffect(() => {
    previousIdsRef.current = new Set(rfNodes.map((node) => node.id));
  }, [rfNodes]);

  return rfNodes;
}

export function PipelineFlowCanvas({
  configYaml,
  selectedNodeId,
  selectedTargetKind,
  lintErrorsByNode,
  deprecationsByNode,
  unsavedNodeIds,
  flashNodeIds,
  flashToken,
  focusNodeId,
  focusToken,
  onSelectNode,
  onClearSelection,
  onInsert,
  onSlotInsert,
  onAddConnector,
  onAddTopic,
  onAddSasl,
  onSetStopCondition,
  stepMetrics,
}: PipelineFlowCanvasProps) {
  // Hovering a node lights up its (otherwise faint) resource-reference edges.
  const [hoveredNodeId, setHoveredNodeId] = useState<string | undefined>();
  const { wrapperRef, legendRef, zoomMode, setZoomMode, minZoom, setMinZoom } = useCanvasZoom();
  // Must be told: react-flow stamps a bare `light`/`dark` class, and its `light` default re-declares
  // the light palette over the whole subtree.
  const appearance = useThemeAppearance();
  // Layout keys on this stable boolean, not the callback identity — else an ancestor re-creating
  // onSlotInsert would re-run the Dagre pass.
  const {
    error,
    showingStale,
    scopeOf,
    focusOf,
    layoutNodes,
    layoutEdges,
    translateExtent,
    contentWidth,
    contentHeight,
    legend,
    tryCatchPairs,
  } = useCanvasGraph(configYaml, Boolean(onSlotInsert), stepMetrics !== undefined);
  const rfNodes = useDecoratedNodes({
    layoutNodes,
    focusOf,
    onAddConnector,
    onAddTopic,
    onAddSasl,
    onSlotInsert,
    onSetStopCondition,
    showingStale,
    selectedNodeId,
    selectedTargetKind,
    lintErrorsByNode,
    deprecationsByNode,
    unsavedNodeIds,
    flashNodeIds,
    flashToken,
    stepCards: stepMetrics?.cards,
    stepLogs: stepMetrics?.logs,
  });
  const { measuredNodes, onNodesChange } = useMeasuredNodes(rfNodes);

  // Hover only restyles edges so node objects stay referentially stable — rebuilding the DOM under
  // the cursor looped mouseleave/mouseenter, flickering the cursor and eating clicks.
  const rfEdges = useMemo(
    () =>
      decorateEdges(layoutEdges, {
        selectedScope: scopeOf(selectedNodeId),
        hoveredScope: scopeOf(hoveredNodeId),
        onInsert,
        onSlotInsert,
        onSelectNode,
        edgeWidth: stepMetrics?.edgeWidth,
        edgeFlows: stepMetrics?.edgeFlows,
        bypass: stepMetrics?.bypass,
      }),
    [
      layoutEdges,
      scopeOf,
      selectedNodeId,
      hoveredNodeId,
      onInsert,
      onSlotInsert,
      onSelectNode,
      stepMetrics?.edgeWidth,
      stepMetrics?.edgeFlows,
      stepMetrics?.bypass,
    ]
  );

  if (rfNodes.length === 0) {
    return (
      <div className="relative h-full w-full">
        {/* Parse error with no last-good graph: keep the notice up (no dismiss) and point at the fix. */}
        {error ? (
          <InvalidConfigNotice className={CANVAS_NOTICE_POSITION} variant="floating">
            Unable to visualize this pipeline — fix the YAML in the YAML tab.
          </InvalidConfigNotice>
        ) : null}
        {/* Freeze the skeleton under an error (it's a backdrop, not a loading state). */}
        <div className={error ? 'opacity-40 **:animate-none!' : undefined}>
          <PipelineFlowSkeleton />
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full" ref={wrapperRef} style={{ height: '100%' }}>
      <StaleParseBanner show={showingStale} />
      <ReactFlowProvider>
        <ReactFlow
          className={staleFlowClass(showingStale)}
          colorMode={appearance}
          edges={rfEdges}
          edgeTypes={flowEdgeTypes}
          elementsSelectable={false}
          maxZoom={MAX_ZOOM}
          minZoom={minZoom}
          nodes={measuredNodes}
          nodesConnectable={false}
          nodesDraggable={false}
          nodesFocusable={false}
          nodeTypes={flowNodeTypes}
          onNodeClick={(_, node) => {
            const selection = selectionTargetForNode(node, rfNodes);
            if (selection) {
              onSelectNode?.(selection.id, selection.target, selection.caseTarget);
            }
          }}
          onNodeMouseEnter={(_, node) => setHoveredNodeId(node.id)}
          // Only clear when leaving the tracked node: crossing into a nested child fires
          // enter(child) then leave(parent), which must not wipe the child's hover.
          onNodeMouseLeave={(_, node) => setHoveredNodeId((prev) => (prev === node.id ? undefined : prev))}
          onNodesChange={onNodesChange}
          onPaneClick={() => onClearSelection?.()}
          panOnDrag={canPanCanvas(zoomMode)}
          panOnScroll={false}
          // The wheel scrolls the embedded page; zoom is via Z / Option+Z (ZoomTool), the Controls, and pinch.
          preventScrolling={false}
          proOptions={{ hideAttribution: true }}
          translateExtent={translateExtent}
          zoomOnDoubleClick
          zoomOnPinch
          zoomOnScroll={false}
        >
          {/* Faint plus-mark texture so the canvas doesn't read as blank — a background hint, not a grid. */}
          <Background
            color="color-mix(in srgb, var(--color-border) 30%, transparent)"
            gap={28}
            size={4}
            variant={BackgroundVariant.Cross}
          />
          <Controls position="bottom-right" showInteractive={false} />
          <OverviewMiniMap nodes={rfNodes} translateExtent={translateExtent} />
          {/* Renders only for control-flow markers (flowSplit/flowMerge). */}
          <ScopeRegions
            hoveredId={hoveredNodeId}
            rfNodes={rfNodes}
            scopeOf={scopeOf}
            selectedId={selectedNodeId}
            tryCatchPairs={tryCatchPairs}
          />
          <FitOnInit legendRef={legendRef} />
          <MinZoomController graphHeight={contentHeight} graphWidth={contentWidth} onChange={setMinZoom} />
          <KeepSelectionInView focusToken={focusToken} selectedNodeId={selectedNodeId} />
          <FocusNode nodeId={focusNodeId} token={focusToken} />
          <ZoomTool minZoom={minZoom} mode={zoomMode} setMode={setZoomMode} />
        </ReactFlow>
      </ReactFlowProvider>
      <FlowLegend extra={stepMetrics?.legend} flags={withShownErrors(legend, rfEdges)} ref={legendRef} />
    </div>
  );
}
