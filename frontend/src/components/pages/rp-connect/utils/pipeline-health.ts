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

/** The catalog query with every pipeline's rates, disconnected components and busiest steps. */
export const PIPELINE_HEALTH_QUERY = 'connect_pipeline_health';

/** A step's time per second across all messages, in nanoseconds. */
export type PipelineHealthStep = { path: string; label?: string; nsPerSecond: number };

/** A pipeline's last five minutes, per second. */
export type PipelineHealth = {
  received: number;
  sent: number;
  errors: number;
  /** Inputs and outputs whose connection is down, counted per replica. */
  disconnected: number;
  /** Its busiest steps, containers included. */
  steps: PipelineHealthStep[];
};

/** What a list row leads with. */
export type PipelineHealthSignal = 'errors' | 'disconnected' | 'idle' | 'flowing';

// A series may lack any label, whatever the wire type says.
type HealthResult = { labels: Record<string, string | undefined>; value?: { value?: number } };

const RATE_METRICS = { received: 'received', sent: 'sent', errors: 'errors', disconnected: 'disconnected' } as const;

const emptyHealth = (): PipelineHealth => ({ received: 0, sent: 0, errors: 0, disconnected: 0, steps: [] });

// Folds one series into its pipeline's health.
function addResult(health: PipelineHealth, { labels, value }: HealthResult): void {
  const amount = value?.value;
  if (amount === undefined || !Number.isFinite(amount)) {
    return;
  }
  const metric = labels.metric ?? '';
  if (metric === 'step_time' && labels.path) {
    health.steps.push({ path: labels.path, ...(labels.label ? { label: labels.label } : {}), nsPerSecond: amount });
    return;
  }
  const key = RATE_METRICS[metric as keyof typeof RATE_METRICS];
  if (key) {
    health[key] += amount;
  }
}

/** Each pipeline's health, by pipeline id. */
export function parsePipelineHealth(results: readonly HealthResult[]): Map<string, PipelineHealth> {
  const byPipeline = new Map<string, PipelineHealth>();
  for (const result of results) {
    const id = result.labels.pipeline_id;
    if (!id) {
      continue;
    }
    const health = byPipeline.get(id) ?? emptyHealth();
    byPipeline.set(id, health);
    addResult(health, result);
  }
  return byPipeline;
}

/**
 * The step that takes the most time per message. A container's time includes its steps', so one
 * whose step is also listed is left out.
 */
export function slowestStep(
  health: PipelineHealth
): { path: string; label?: string; nsPerMessage: number } | undefined {
  if (health.received <= 0) {
    return;
  }
  const leaves = health.steps.filter((step) => !health.steps.some((other) => other.path.startsWith(`${step.path}.`)));
  const top = leaves.reduce<PipelineHealthStep | undefined>(
    (best, step) => (best && best.nsPerSecond >= step.nsPerSecond ? best : step),
    undefined
  );
  if (!top) {
    return;
  }
  return {
    path: top.path,
    ...(top.label ? { label: top.label } : {}),
    nsPerMessage: top.nsPerSecond / health.received,
  };
}

/** Errors first, then a lost connection, then whether messages are coming in. */
export function healthSignal(health: PipelineHealth): PipelineHealthSignal {
  if (health.errors > 0) {
    return 'errors';
  }
  if (health.disconnected > 0) {
    return 'disconnected';
  }
  return health.received > 0 ? 'flowing' : 'idle';
}

const ROOT_PREFIX = /^root\./;

/** A step's name for a list: its label, else its path without the leading `root.`. */
export const stepName = (step: { path: string; label?: string }): string =>
  step.label ?? step.path.replace(ROOT_PREFIX, '');
