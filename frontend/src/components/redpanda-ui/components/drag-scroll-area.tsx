'use client';

import React from 'react';
import { useScrollShadow } from '../lib/use-scroll-shadow';
import { cn, type SharedProps } from '../lib/utils';

const DRAG_THRESHOLD = 4;

const DEFAULT_FADE_SIZE = 32;

function scrollChildIntoView(scroller: HTMLDivElement, child: Element, fadeSize: number) {
  const view = scroller.getBoundingClientRect();
  const rect = child.getBoundingClientRect();
  if (rect.left < view.left + fadeSize) {
    scroller.scrollLeft -= view.left + fadeSize - rect.left;
  } else if (rect.right > view.right - fadeSize) {
    scroller.scrollLeft += rect.right - (view.right - fadeSize);
  }
}

function useFocusScroll(ref: React.RefObject<HTMLDivElement | null>, fadeSize: number) {
  React.useEffect(() => {
    const el = ref.current;
    if (el === null) {
      return;
    }
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof Element && el.contains(target)) {
        scrollChildIntoView(el, target, fadeSize);
      }
    };
    el.addEventListener('focusin', onFocusIn);
    return () => {
      el.removeEventListener('focusin', onFocusIn);
    };
  }, [ref, fadeSize]);
}

function useDragScroll(ref: React.RefObject<HTMLDivElement | null>) {
  const drag = React.useRef<{ x: number; left: number } | null>(null);
  const dragged = React.useRef(false);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (el === null || e.button !== 0) {
      return;
    }
    drag.current = { x: e.clientX, left: el.scrollLeft };
    dragged.current = false;
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    const start = drag.current;
    if (!(el !== null && start !== null)) {
      return;
    }
    const dx = e.clientX - start.x;
    if (!dragged.current && Math.abs(dx) <= DRAG_THRESHOLD) {
      return;
    }
    dragged.current = true;
    if (typeof el.setPointerCapture === 'function' && !el.hasPointerCapture(e.pointerId)) {
      el.setPointerCapture(e.pointerId);
    }
    el.scrollLeft = start.left - dx;
  };
  const onPointerEnd = () => {
    drag.current = null;
  };
  const onClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragged.current && e.detail > 0) {
      e.preventDefault();
      e.stopPropagation();
    }
    dragged.current = false;
  };
  return { onPointerDown, onPointerMove, onPointerEnd, onClickCapture };
}

function edgeMask(start: boolean, end: boolean, fadeSize: number, preserveBottomEdge: number) {
  if (!(start || end)) {
    return;
  }
  const left = start ? `transparent 0, #000 ${fadeSize}px` : '#000 0';
  const right = end ? `#000 calc(100% - ${fadeSize}px), transparent 100%` : '#000 100%';
  const horizontal = `linear-gradient(to right, ${left}, ${right})`;

  if (preserveBottomEdge === 0 || Number.isNaN(preserveBottomEdge)) {
    return horizontal;
  }
  const bottom = `linear-gradient(to top, #000 ${preserveBottomEdge}px, transparent ${preserveBottomEdge}px)`;
  return `${horizontal}, ${bottom}`;
}

type DragScrollAreaProps = React.ComponentProps<'div'> &
  SharedProps & {
    fadeSize?: number | undefined;
    preserveBottomEdge?: number | undefined;
  };

/**
 * Makes an overflowing horizontal strip drag-scrollable, with alpha edge fades and
 * keyboard-focus-into-view. Wrap any single-row content that can overflow its container
 * (tab strips, toolbars, chip rows). Horizontal only by design.
 */
function DragScrollArea({
  className,
  children,
  fadeSize = DEFAULT_FADE_SIZE,
  preserveBottomEdge = 0,
  testId,
  style,
  ...props
}: DragScrollAreaProps) {
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);
  const edges = useScrollShadow(scrollerRef, true, 'horizontal');
  const drag = useDragScroll(scrollerRef);
  useFocusScroll(scrollerRef, fadeSize);

  const maskStyle = {
    '--drag-scroll-mask': edgeMask(edges.start, edges.end, fadeSize, preserveBottomEdge),
    ...style,
  } satisfies React.CSSProperties & { '--drag-scroll-mask': string | undefined };
  const overflowing = edges.start || edges.end;

  return (
    <div
      {...props}
      className={cn(
        'min-w-0 [scrollbar-width:none] overflow-x-auto overscroll-x-contain mask-(--drag-scroll-mask) mask-add [&::-webkit-scrollbar]:hidden',
        overflowing && 'cursor-grab active:cursor-grabbing',
        className
      )}
      data-slot="drag-scroll-area"
      data-testid={testId}
      onClickCapture={drag.onClickCapture}
      onPointerDown={drag.onPointerDown}
      onPointerLeave={drag.onPointerEnd}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.onPointerEnd}
      ref={scrollerRef}
      style={maskStyle}
    >
      {children}
    </div>
  );
}

export { DragScrollArea, type DragScrollAreaProps };
