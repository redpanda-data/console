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

import type { ConnectComponentSpec, RawFieldSpec } from '../types/schema';
import { isObjectGroupField, isScalarArrayField, isScalarField } from '../utils/schema';

export type Leaf = { spec: RawFieldSpec; path: string[]; key: string };
export type Leaves = { scalars: Leaf[]; arrays: Leaf[] };

/** All scalar + scalar-array leaves (recursing into object groups), keyed by path. */
export function collectLeaves(fields: RawFieldSpec[], base: string[] = []): Leaves {
  const leaves: Leaves = { scalars: [], arrays: [] };
  for (const f of fields) {
    if (!f.deprecated) {
      collectFieldLeaves(f, [...base, f.name], leaves);
    }
  }
  return leaves;
}

// Files one field under its leaf kind, or recurses into it when it is an object group.
function collectFieldLeaves(field: RawFieldSpec, path: string[], leaves: Leaves): void {
  const leaf: Leaf = { spec: field, path, key: path.join('/') };
  if (isScalarField(field)) {
    leaves.scalars.push(leaf);
  } else if (isScalarArrayField(field)) {
    leaves.arrays.push(leaf);
  } else if (isObjectGroupField(field)) {
    const nested = collectLeaves(field.children ?? [], path);
    leaves.scalars.push(...nested.scalars);
    leaves.arrays.push(...nested.arrays);
  }
}

// Paths of the nested object groups the form renders as collapsible sections (tls, batching, …).
function collectGroupKeys(fields: RawFieldSpec[], base: string[] = [], out: string[] = []): string[] {
  for (const f of fields) {
    if (f.deprecated || !isObjectGroupField(f)) {
      continue;
    }
    const path = [...base, f.name];
    out.push(path.join('/'));
    collectGroupKeys(f.children ?? [], path, out);
  }
  return out;
}

/**
 * Keys the schema form renders — leaf inputs, `label`, and object-group sections — i.e. the
 * anchors lint errors can attach to. A group anchor renders at the top of its (auto-opened)
 * section, which is as specific as an error on the group itself (`batching: null`) can get.
 */
export function formFieldKeys(spec: ConnectComponentSpec): ReadonlySet<string> {
  const fields = spec.config?.children ?? [];
  const leaves = collectLeaves(fields);
  return new Set([
    'label',
    ...leaves.scalars.map((l) => l.key),
    ...leaves.arrays.map((l) => l.key),
    ...collectGroupKeys(fields),
  ]);
}

export const isCommitShortcut = (e: React.KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.key === 'Enter';
