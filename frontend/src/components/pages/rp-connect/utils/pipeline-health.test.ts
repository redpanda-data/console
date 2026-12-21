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

import { busiestStep, healthSignal, type PipelineHealth, parsePipelineHealth, stepName } from './pipeline-health';
import { describe, expect, it } from 'bun:test';

const PROBE = 'dcg1phsodu0c73djth8g';
const IDLE = 'dcg2gbsodu0c73djtha0';

const result = (labels: Record<string, string>, value: number) => ({ labels, value: { value } });

// What the query returned on a local cluster, trimmed: the probe's try container holds its branch,
// which holds the mapping.
const RESULTS = [
  result({ pipeline_id: PROBE, metric: 'received' }, 50),
  result({ pipeline_id: PROBE, metric: 'sent' }, 50),
  result({ pipeline_id: PROBE, metric: 'errors' }, 99.7),
  result({ pipeline_id: PROBE, metric: 'step_time', path: 'root.pipeline.processors.1', label: 'guarded' }, 5_900_000),
  result({ pipeline_id: PROBE, metric: 'step_time', path: 'root.pipeline.processors.1.try.2' }, 4_900_000),
  result(
    { pipeline_id: PROBE, metric: 'step_time', path: 'root.pipeline.processors.1.try.2.branch.processors.0' },
    4_600_000
  ),
  result({ pipeline_id: PROBE, metric: 'step_time', path: 'root.pipeline.processors.3' }, 870_000),
  result({ pipeline_id: IDLE, metric: 'received' }, 0),
  result({ pipeline_id: IDLE, metric: 'disconnected' }, 1),
  result({ metric: 'received' }, 5),
];

const health = (patch: Partial<PipelineHealth>): PipelineHealth => ({
  received: 10,
  sent: 10,
  errors: 0,
  disconnected: 0,
  steps: [],
  ...patch,
});

describe('parsePipelineHealth', () => {
  it('gathers each pipeline’s rates and steps, and skips a series without a pipeline', () => {
    const byPipeline = parsePipelineHealth(RESULTS);
    expect([...byPipeline.keys()]).toEqual([PROBE, IDLE]);
    expect(byPipeline.get(PROBE)).toMatchObject({ received: 50, sent: 50, errors: 99.7, disconnected: 0 });
    expect(byPipeline.get(PROBE)?.steps).toHaveLength(4);
    expect(byPipeline.get(PROBE)?.steps[0]).toEqual({
      path: 'root.pipeline.processors.1',
      label: 'guarded',
      nsPerSecond: 5_900_000,
    });
    expect(byPipeline.get(IDLE)).toMatchObject({ received: 0, disconnected: 1 });
  });

  it('ignores invalid and unrecognized samples instead of creating idle rows', () => {
    expect(
      parsePipelineHealth([
        result({ pipeline_id: PROBE, metric: 'received' }, Number.NaN),
        result({ pipeline_id: PROBE, metric: 'received' }, -1),
        result({ pipeline_id: PROBE, metric: 'sent' }, Number.POSITIVE_INFINITY),
        result({ pipeline_id: PROBE, metric: 'unknown' }, 4),
        result({ pipeline_id: PROBE, metric: 'step_time', path: 'root.output' }, 0),
        { labels: { pipeline_id: PROBE, metric: 'received' } },
      ]).size
    ).toBe(0);
  });

  it('sums duplicate rates and leaves missing directions unknown', () => {
    const rows = parsePipelineHealth([
      result({ pipeline_id: PROBE, metric: 'sent' }, 2),
      result({ pipeline_id: PROBE, metric: 'sent' }, 3),
      result({ pipeline_id: IDLE, metric: 'errors' }, 0),
    ]);
    expect(rows.get(PROBE)?.sent).toBe(5);
    expect(rows.get(PROBE)?.received).toBeUndefined();
    expect(rows.get(IDLE)?.sent).toBeUndefined();
  });
});

describe('busiestStep', () => {
  it('takes the busiest step that holds no listed step, per input message', () => {
    const probe = parsePipelineHealth(RESULTS).get(PROBE) as PipelineHealth;
    expect(busiestStep(probe)).toEqual({
      path: 'root.pipeline.processors.1.try.2.branch.processors.0',
      nsPerInput: 92_000,
    });
  });

  it('has none without messages or steps', () => {
    expect(busiestStep(health({ received: 0, steps: [{ path: 'root.output', nsPerSecond: 5 }] }))).toBeUndefined();
    expect(busiestStep(health({}))).toBeUndefined();
  });

  it('does not take a sibling whose path only starts the same', () => {
    const steps = [
      { path: 'root.pipeline.processors.1', nsPerSecond: 900 },
      { path: 'root.pipeline.processors.10', nsPerSecond: 100 },
    ];
    expect(busiestStep(health({ steps }))?.path).toBe('root.pipeline.processors.1');
  });
});

describe('healthSignal', () => {
  it('leads with errors, then a lost connection, then whether messages come in', () => {
    expect(healthSignal(health({ errors: 0.01, disconnected: 1 }))).toBe('errors');
    expect(healthSignal(health({ disconnected: 1 }))).toBe('disconnected');
    expect(healthSignal(health({ received: 0 }))).toBe('outgoing');
    expect(healthSignal(health({ received: undefined }))).toBe('outgoing');
    expect(healthSignal(health({ received: undefined, sent: 0 }))).toBe('unknown');
    expect(healthSignal(health({}))).toBe('incoming');
    expect(healthSignal(health({ received: 0, sent: 0 }))).toBe('idle');
  });
});

describe('stepName', () => {
  it('uses the label, else the path inside root', () => {
    expect(stepName({ path: 'root.pipeline.processors.2', label: 'slow_scoring' })).toBe('slow_scoring');
    expect(stepName({ path: 'root.pipeline.processors.2' })).toBe('pipeline.processors.2');
  });
});
