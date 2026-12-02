/**
 * Copyright 2025 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { useEffect, useRef, useState } from 'react';
import { getWizardConnectionData } from 'state/rpcn-wizard-store';

import { generateYamlFromWizardData } from './yaml';
import type { ConnectComponentSpec } from '../types/schema';

const DEFAULT_TIMEOUT_MS = 3000;

/**
 * Resolves the serverless create-mode initial YAML and pushes it via `onResolved`: waits for the component
 * list, then generates from wizard session data. getWizardConnectionData() reads sessionStorage directly,
 * so no store-hydration gate is needed.
 */
export function useCreateModeInitialYaml(opts: {
  enabled: boolean;
  isServerlessMode: boolean;
  components: ConnectComponentSpec[];
  onResolved: (yaml: string) => void;
  timeoutMs?: number;
}): {
  isInitializing: boolean;
} {
  const { enabled, isServerlessMode, components, timeoutMs = DEFAULT_TIMEOUT_MS } = opts;
  const onResolvedRef = useRef(opts.onResolved);
  onResolvedRef.current = opts.onResolved;

  const [resolved, setResolved] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  // Timeout: only applies to serverless mode where we wait for async prerequisites
  useEffect(() => {
    if (!(enabled && isServerlessMode) || resolved) {
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), timeoutMs);
    return () => clearTimeout(timer);
  }, [enabled, isServerlessMode, resolved, timeoutMs]);

  // Serverless path: generate YAML from wizard data once components are loaded.
  // After the timeout has already surfaced the editor, never resolve late: the user may have
  // started typing, and resolveInitialYaml would replace the buffer with the generated YAML.
  useEffect(() => {
    if (!(enabled && isServerlessMode) || resolved || timedOut || components.length === 0) {
      return;
    }

    const { input, output } = getWizardConnectionData();
    const yaml = generateYamlFromWizardData(input, output, components);
    if (yaml) {
      onResolvedRef.current(yaml);
    }
    setResolved(true);
  }, [enabled, isServerlessMode, components, resolved, timedOut]);

  return { isInitializing: enabled && isServerlessMode && !resolved && !timedOut };
}
