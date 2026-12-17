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

import { createContext, type ReactNode, useContext } from 'react';
import { createPortal } from 'react-dom';

/** Room in the lane tab row for a lane's own controls; null when the row has no room for them. */
export const LaneToolbarSlotContext = createContext<HTMLElement | null>(null);

/** Renders a lane's controls in the tab row when it has room, else where it stands. */
export function LaneToolbar({ children }: { children: (inTabRow: boolean) => ReactNode }) {
  const slot = useContext(LaneToolbarSlotContext);
  return slot ? createPortal(children(true), slot) : children(false);
}

const LANE_TOOLBAR_GAP_PX = 16;

// The lane tabs only: the controls in the slot can hold tabs of their own.
const TAB_TRIGGER = ':scope > [data-slot="tabs"] [data-slot="tabs-trigger"]';

/** Where a lane's controls can start in the tab row: just past the last lane tab. */
export function laneToolbarStart(row: HTMLElement): number {
  const triggers = row.querySelectorAll(TAB_TRIGGER);
  const last = triggers.item(triggers.length - 1);
  return last ? last.getBoundingClientRect().right - row.getBoundingClientRect().left + LANE_TOOLBAR_GAP_PX : 0;
}

/** Calls `measure` when the row or any lane tab resizes; returns the cleanup. */
export function observeTabRow(row: HTMLElement, measure: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') {
    return () => undefined;
  }
  const observer = new ResizeObserver(measure);
  observer.observe(row);
  for (const trigger of row.querySelectorAll(TAB_TRIGGER)) {
    observer.observe(trigger);
  }
  return () => observer.disconnect();
}
