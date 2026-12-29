// Copyright 2026 Redpanda Data, Inc.

import { onTestFinished } from '@rstest/core';

const originals = new WeakMap<object, object>();

/** Applies values to a live singleton such as `config` or `api`, and restores it when the current test ends. */
export function overrideForTest<Target extends object>(target: Target, values: Partial<Target>) {
  const saved: Partial<Target> = originals.get(target) ?? {};
  if (!originals.has(target)) {
    originals.set(target, saved);
    onTestFinished(() => {
      originals.delete(target);
      Object.assign(target, saved);
    });
  }
  for (const key of Object.keys(values) as (keyof Target)[]) {
    if (!(key in saved)) {
      saved[key] = target[key];
    }
  }
  Object.assign(target, values);
}
