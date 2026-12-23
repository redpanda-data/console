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

import { parsePipelineFlowTree } from './pipeline-flow-parser';
import { errorCountText, groupStepErrors, logNodeIndex, type StepLogRecord } from './step-errors';
import { bindStepMetrics } from './step-metrics';
import { describe, expect, it } from 'bun:test';

// A pipeline whose switch check fails on every message, as the logs of a real one show.
const PROBE = `
input:
  generate:
    interval: 20ms
    mapping: 'root = {"id": uuid_v4(), "n": random_int(max: 100)}'
pipeline:
  processors:
    - mapping: root.doubled = this.n * 2
    - cache:
        resource: probe_cache
        operator: set
        key: \${! json("id") }
        value: \${! content() }
    - switch:
        - check: this.n > 50
          processors:
            - mapping: root.big = true
        - processors:
            - sleep:
                duration: 2ms
output:
  drop: {}
cache_resources:
  - label: probe_cache
    memory: {}
`;

const SWITCH_PATH = 'root.pipeline.processors.2';

function probe() {
  const { nodes } = parsePipelineFlowTree(PROBE);
  const bindings = bindStepMetrics(PROBE, nodes);
  const idAt = (path: string, resource = false) =>
    [...bindings.values()].find(
      (b) => b.path === path && Boolean(b.resourceNodeId) === false && (!resource || b.role === 'resource')
    )?.nodeId;
  return { nodeOf: logNodeIndex(bindings), idAt, order: nodes.map((node) => node.id) };
}

const line = (record: Partial<StepLogRecord>): StepLogRecord => ({
  time: 1000,
  level: 'ERROR',
  message: 'failed',
  ...record,
});

describe('logNodeIndex', () => {
  it('finds the node at a line’s path', () => {
    const { nodeOf, idAt } = probe();
    expect(nodeOf(SWITCH_PATH, undefined)).toBe(idAt(SWITCH_PATH));
  });

  it('gives a resource’s lines to its own card, not to the step that runs it', () => {
    const { nodeOf, idAt } = probe();
    const resource = idAt('root.cache_resources', true);
    expect(resource).toBeDefined();
    expect(nodeOf('root.cache_resources', 'probe_cache')).toBe(resource);
  });

  it('keeps unknown resources separate instead of blaming the first one at the path', () => {
    const { nodeOf } = probe();
    const path = 'root.cache_resources';
    const groups = groupStepErrors([line({ path, label: 'old' }), line({ path, label: 'other' })], nodeOf);
    expect(groups).toHaveLength(2);
    expect(groups.every((group) => !group.nodeId)).toBe(true);
  });

  it('gives a path no node draws to the nearest step holding it', () => {
    const { nodeOf, idAt } = probe();
    expect(nodeOf(`${SWITCH_PATH}.switch.9.processors.0`, undefined)).toBe(idAt(SWITCH_PATH));
  });

  it('finds no node for a line without a path', () => {
    expect(probe().nodeOf(undefined, undefined)).toBeUndefined();
  });
});

describe('groupStepErrors', () => {
  it('groups error and warning lines by step, and leaves the rest out', () => {
    const { nodeOf, idAt } = probe();
    const groups = groupStepErrors(
      [
        line({ path: SWITCH_PATH, message: 'Failed to test case 0: cannot compare types null' }),
        line({ path: 'root.pipeline.processors.0', level: 'WARN', message: 'slow' }),
        line({ path: 'root.pipeline.processors.0', level: 'INFO', message: 'started' }),
        line({ path: SWITCH_PATH, level: 'DEBUG', message: 'tested' }),
      ],
      nodeOf
    );
    expect(groups.map((g) => [g.nodeId, g.errors, g.warnings])).toEqual([
      [idAt(SWITCH_PATH), 1, 0],
      [idAt('root.pipeline.processors.0'), 0, 1],
    ]);
  });

  it('folds lines that differ only in numbers or ids, keeping the latest text', () => {
    const { nodeOf } = probe();
    const [group] = groupStepErrors(
      [
        line({ path: SWITCH_PATH, time: 1000, message: 'write to partition 3 failed\n' }),
        line({ path: SWITCH_PATH, time: 3000, message: 'write to partition 7 failed' }),
        line({ path: SWITCH_PATH, time: 2000, message: 'connection reset' }),
      ],
      nodeOf
    );
    expect(group?.messages).toEqual([
      { level: 'error', text: 'write to partition 7 failed', count: 2, lastTime: 3000 },
      { level: 'error', text: 'connection reset', count: 1, lastTime: 2000 },
    ]);
  });

  it('puts steps with errors first, each in pipeline order however many lines it has', () => {
    const { nodeOf, order } = probe();
    const groups = groupStepErrors(
      [
        line({ path: 'root.pipeline.processors.0', level: 'WARN' }),
        line({ path: 'root.output' }),
        line({ path: 'root.output' }),
        line({ path: 'root.output' }),
        line({ path: SWITCH_PATH }),
        line({ path: 'root.nowhere' }),
      ],
      nodeOf,
      order
    );
    expect(groups.map((g) => g.path)).toEqual([
      SWITCH_PATH,
      'root.output',
      'root.nowhere',
      'root.pipeline.processors.0',
    ]);
  });

  it('keeps lines no node draws, by their path', () => {
    const groups = groupStepErrors([line({ message: 'config error' })], probe().nodeOf);
    expect(groups).toMatchObject([{ key: 'path:', errors: 1 }]);
    expect(groups[0]?.nodeId).toBeUndefined();
  });
});

describe('errorCountText', () => {
  it('counts each level it has', () => {
    expect(errorCountText({ errors: 1, warnings: 0 })).toBe('1 error');
    expect(errorCountText({ errors: 2, warnings: 1 })).toBe('2 errors, 1 warning');
    expect(errorCountText({ errors: 0, warnings: 3 })).toBe('3 warnings');
  });
});
