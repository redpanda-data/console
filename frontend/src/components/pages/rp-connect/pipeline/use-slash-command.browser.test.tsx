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

import { describe, expect, rs, test } from '@rstest/core';
import { act, renderHook, waitFor } from '@testing-library/react';

import { useSlashCommand } from './use-slash-command';
import { openMonaco } from '../../../../browser.test-utils';

type HookProps = { enabled: boolean; onOpen?: () => void };

function setup(value: string, initialProps: HookProps = { enabled: true }) {
  const instance = openMonaco(value);
  const hook = renderHook((props: HookProps) => useSlashCommand(instance, props.enabled, props.onOpen), {
    initialProps,
  });
  const type = (text: string) => act(() => instance.trigger('keyboard', 'type', { text }));
  return { ...hook, instance, type };
}

describe('the slash command trigger', () => {
  test.each([
    { before: '', column: 1, where: 'at the start of a line' },
    { before: '  ', column: 3, where: 'after whitespace' },
  ])('typing / $where opens the menu there', ({ before, column }) => {
    const onOpen = rs.fn();
    const { result, type } = setup(before, { enabled: true, onOpen });

    type('/');

    expect(result.current.isOpen).toBe(true);
    expect(result.current.slashPosition).toEqual({ lineNumber: 1, column });
    expect(onOpen).toHaveBeenCalledOnce();
  });

  test.each([
    { before: 'input', text: '/', what: 'a / inside a word' },
    { before: 'hell', text: 'o', what: 'any other character' },
  ])('$what leaves the menu closed', ({ before, text }) => {
    const onOpen = rs.fn();
    const { result, type } = setup(before, { enabled: true, onOpen });

    type(text);

    expect(result.current.isOpen).toBe(false);
    expect(result.current.slashPosition).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  test('a second / keeps the menu on the first one', () => {
    const { result, type } = setup('  ');
    type('/');
    type('/');
    expect(result.current.isOpen).toBe(true);
    expect(result.current.slashPosition).toEqual({ lineNumber: 1, column: 3 });
  });

  test('follows the enabled flag and the latest onOpen', () => {
    const stale = rs.fn();
    const latest = rs.fn();
    const { rerender, type } = setup('', { enabled: false, onOpen: stale });
    type('/ ');
    expect(stale).not.toHaveBeenCalled();

    rerender({ enabled: true, onOpen: stale });
    rerender({ enabled: true, onOpen: latest });
    type('/');
    expect(latest).toHaveBeenCalledOnce();
    expect(stale).not.toHaveBeenCalled();
  });

  test('stops listening once unmounted', () => {
    const onOpen = rs.fn();
    const { type, unmount } = setup('', { enabled: true, onOpen });
    unmount();
    type('/');
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('choosing a slash command', () => {
  test('replaces the slash, closes the menu and returns focus to the editor', async () => {
    const { instance, result, type } = setup('  ');
    type('/');

    act(() => result.current.handleSlashSelect('kafka_franz'));

    expect(instance.getValue()).toBe('  kafka_franz');
    expect(result.current.isOpen).toBe(false);
    await waitFor(() => expect(instance.hasTextFocus()).toBe(true));
  });

  test('still replaces the slash after the menu closed to open a dialog', async () => {
    const { instance, result, type } = setup('  ');
    type('/');
    act(() => result.current.close());
    expect(result.current.slashPosition).toBeNull();
    await waitFor(() => expect(instance.hasTextFocus()).toBe(true));

    act(() => result.current.handleSlashSelect('secrets.API_KEY'));

    expect(instance.getValue()).toBe('  secrets.API_KEY');
  });

  test('inserts at the cursor when no slash was typed', () => {
    const { instance, result } = setup('hello');
    act(() => result.current.handleSlashSelect(' world'));
    expect(instance.getValue()).toBe('hello world');
  });
});
