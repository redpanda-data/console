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
import type { Window as HappyDOMWindow } from 'happy-dom';
import { overrideForTest } from 'scoped-override.test-utils';
import { render, screen } from 'test-utils';

import { EditorTipsBar } from './editor-tips-bar';

const MAC_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const LINUX_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko)';
const happyDOM: HappyDOMWindow['happyDOM'] = Reflect.get(window, 'happyDOM');

function renderVisualTips(userAgent: string) {
  overrideForTest(happyDOM.settings.navigator, { userAgent });
  render(<EditorTipsBar context="visual" />);
}

describe('the EditorTipsBar — shortcut chip formatting', () => {
  it('joins keys with "+" and spells out modifiers off macOS (Alt+Z, Ctrl+Z, Ctrl+Shift+Z)', () => {
    renderVisualTips(LINUX_USER_AGENT);
    expect(screen.getByText('Alt+Z')).toBeInTheDocument();
    expect(screen.getByText('Ctrl+Z')).toBeInTheDocument();
    expect(screen.getByText('Ctrl+Shift+Z')).toBeInTheDocument();
  });

  it('runs glyphs together on macOS (⌥Z, ⌘Z, ⌘⇧Z)', () => {
    renderVisualTips(MAC_USER_AGENT);
    expect(screen.getByText('⌥Z')).toBeInTheDocument();
    expect(screen.getByText('⌘Z')).toBeInTheDocument();
    expect(screen.getByText('⌘⇧Z')).toBeInTheDocument();
  });
});
