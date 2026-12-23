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

import { type ReactNode, useContext } from 'react';
import { createPortal } from 'react-dom';

import { LaneToolbarSlotContext } from './lane-toolbar-layout';

/** Renders a lane's controls in the tab row when it has room, else where it stands. */
export function LaneToolbar({ children }: { children: (inTabRow: boolean) => ReactNode }) {
  const slot = useContext(LaneToolbarSlotContext);
  return slot ? createPortal(children(true), slot) : children(false);
}
