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

import type { StepBinding } from '../utils/step-metrics';

/** URL search params that open the Visual tab on a step. */
const STEP_LINK_PARAMS = { view: 'view', step: 'step', label: 'stepLabel' } as const;

/** A link to this page that opens the Visual tab with `binding`'s step selected. */
export function stepLink(binding: StepBinding, href: string): string {
  const url = new URL(href);
  url.searchParams.set(STEP_LINK_PARAMS.view, 'visual');
  url.searchParams.set(STEP_LINK_PARAMS.step, binding.path);
  if (binding.label) {
    url.searchParams.set(STEP_LINK_PARAMS.label, binding.label);
  } else {
    url.searchParams.delete(STEP_LINK_PARAMS.label);
  }
  return url.toString();
}
