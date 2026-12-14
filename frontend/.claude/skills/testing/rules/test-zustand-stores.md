---
title: Zustand Store Testing
impact: HIGH
impactDescription: Prevents state leakage between tests
tags: rstest, zustand, state, testing
---

# Zustand Store Testing (HIGH)

Use the real store. A store created at module scope is shared by tests in the file.
Reset it to its initial state after each test, after unmounting subscribers.
Set the replacement flag to `true` so keys added by a test do not survive a merge.

For a persisted store, also clear its key in the configured test storage and
control rehydration. Resetting in-memory state does not remove a stored snapshot.

```typescript
import { afterEach, expect, test } from '@rstest/core';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useMyStore } from './store';

afterEach(() => {
  cleanup();
  useMyStore.setState(useMyStore.getInitialState(), true);
});

test('updates the value through the real store action', () => {
  const { result } = renderHook(() => useMyStore((state) => state.value));

  act(() => useMyStore.getState().setValue('new value'));

  expect(result.current).toBe('new value');
});
```
