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

import type { ThemeInit } from 'components/redpanda-ui/components/theme-provider';

/**
 * Standalone Console's theme: the stored choice, else the OS preference. Embedded Console leaves the theme to
 * the Cloud UI host.
 */
export const STANDALONE_THEME_INIT = {
  defaultTheme: 'system',
  storageKey: 'redpanda-ui-theme',
} as const satisfies ThemeInit;
