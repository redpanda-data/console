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

import { describe, expect, it } from '@rstest/core';
import { render, screen, within } from 'test-utils';

import { LaneToolbarSlotContext, laneToolbarStart } from './lane-toolbar-layout';
import { LaneToolbar } from './lane-toolbar-slot';

const toolbar = (
  <div data-testid="lane">
    <LaneToolbar>{(inTabRow) => <span>{inTabRow ? 'in tab row' : 'own bar'}</span>}</LaneToolbar>
  </div>
);

describe('the lane toolbar', () => {
  it('renders in the lane as its own bar when the tab row has no room', () => {
    render(toolbar);
    expect(within(screen.getByTestId('lane')).getByText('own bar')).toBeInTheDocument();
  });

  it('moves into the tab row when it offers a slot', () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    render(<LaneToolbarSlotContext.Provider value={slot}>{toolbar}</LaneToolbarSlotContext.Provider>);
    expect(within(slot).getByText('in tab row')).toBeInTheDocument();
    expect(within(screen.getByTestId('lane')).queryByText('in tab row')).not.toBeInTheDocument();
    slot.remove();
  });
});

// A tab trigger whose right edge sits at `right`.
function trigger(right: number): HTMLElement {
  const element = document.createElement('button');
  element.dataset.slot = 'tabs-trigger';
  element.getBoundingClientRect = () => ({ left: right - 60, right }) as DOMRect;
  return element;
}

function tabs(...triggers: HTMLElement[]): HTMLElement {
  const root = document.createElement('div');
  root.dataset.slot = 'tabs';
  root.append(...triggers);
  return root;
}

describe('laneToolbarStart', () => {
  it('starts past the last lane tab, ignoring tabs among the controls in the slot', () => {
    const row = document.createElement('div');
    row.getBoundingClientRect = () => ({ left: 0, right: 1200 }) as DOMRect;
    const overlay = document.createElement('div');
    overlay.append(tabs(trigger(900)));
    row.append(tabs(trigger(100), trigger(200)), overlay);
    expect(laneToolbarStart(row)).toBe(216);
  });
});
