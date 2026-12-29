// Copyright 2026 Redpanda Data, Inc.

import { afterEach, expect } from '@rstest/core';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, configure } from '@testing-library/react';

import '../../src/globals.css';

expect.extend(jestDomMatchers);
// WARNING: Keep this above Testing Library's 1s default; Chromium and Monaco load lazily and share CI cores.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
