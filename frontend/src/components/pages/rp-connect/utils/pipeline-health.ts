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
  received?: number;
  sent?: number;
  errors: number;
  /** Inputs and outputs whose connection is down, counted per replica. */
  disconnected: number;
  /** Its busiest steps, containers included. */
  steps: PipelineHealthStep[];
};

/** What a list row leads with. */
export type PipelineHealthSignal = 'errors' | 'disconnected' | 'idle' | 'incoming' | 'outgoing' | 'unknown';

// A series may lack any label, whatever the wire type says.
type HealthResult = { labels: Record<string, string | undefined>; value?: { value?: number } };

const emptyHealth = (): PipelineHealth => ({ errors: 0, disconnected: 0, steps: [] });

function addSample(health: PipelineHealth, { labels: { metric, path, label }, value }: HealthResult): boolean {
  const amount = value?.value;
  if (amount === undefined || !Number.isFinite(amount) || amount < 0) {
    return false;
  }
  if (metric === 'step_time' && path && amount > 0) {
    health.steps.push({ path, ...(label ? { label } : {}), nsPerSecond: amount });
    return true;
  }
  if (metric === 'received' || metric === 'sent' || metric === 'errors' || metric === 'disconnected') {
    health[metric] = (health[metric] ?? 0) + amount;
    return true;
  }
  return false;
}

/** Missing rates stay unknown. Only an observed zero can indicate inactivity. */
export function parsePipelineHealth(results: readonly HealthResult[]): Map<string, PipelineHealth> {
  const byPipeline = new Map<string, PipelineHealth>();
  for (const result of results) {
    const id = result.labels.pipeline_id;
    if (!id) {
      continue;
    }
    const health = byPipeline.get(id) ?? emptyHealth();
    if (addSample(health, result)) {
      byPipeline.set(id, health);
    }
  }
  return byPipeline;
}

/**
 * The catalog ranks five steps by total time. A container includes its children,
 * and the only available denominator is pipeline input, not step invocations.
 */
export function busiestStep(health: PipelineHealth): { path: string; label?: string; nsPerInput: number } | undefined {
  if (!health.received) {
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
    nsPerInput: top.nsPerSecond / health.received,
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
  if (health.received) {
    return 'incoming';
  }
  if (health.sent) {
    return 'outgoing';
  }
  return health.received === 0 ? 'idle' : 'unknown';
}

const ROOT_PREFIX = /^root\./;

/** A step's name for a list: its label, else its path without the leading `root.`. */
export const stepName = (step: { path: string; label?: string }): string =>
  step.label ?? step.path.replace(ROOT_PREFIX, '');
