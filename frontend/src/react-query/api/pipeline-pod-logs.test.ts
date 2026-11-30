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

import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { PipelineLogEntrySchema } from 'protogen/redpanda/api/console/v1alpha1/pipeline_pb';

import { podLogEntryToMessage } from './pipeline-pod-logs';
import { describe, expect, test } from 'bun:test';

describe('podLogEntryToMessage', () => {
  test('shapes a pod log line like a logs topic message', () => {
    const time = new Date('2026-11-30T16:36:06.123Z');
    const message = podLogEntryToMessage(
      create(PipelineLogEntrySchema, {
        time: timestampFromDate(time),
        level: 'ERROR',
        message: 'Failed to send message',
        path: 'root.output',
        label: 'out',
        instanceId: 'orders-abcde-7d9f-x2',
        container: 'connect',
        previous: true,
        attributes: { topic: 'orders' },
      }),
      3
    );

    expect(message.timestamp).toBe(time.getTime());
    expect(message.partitionID).toBe(-1);
    expect(message.offset).toBe(-4);
    expect(message.value.payload).toEqual({
      topic: 'orders',
      message: 'Failed to send message',
      time: time.toISOString(),
      instance_id: 'orders-abcde-7d9f-x2',
      container: 'connect',
      level: 'ERROR',
      path: 'root.output',
      label: 'out',
      previous_run: true,
    });
    expect(JSON.parse(message.valueJson)).toEqual(message.value.payload);
  });

  test('leaves out what a plain line does not have', () => {
    const message = podLogEntryToMessage(
      create(PipelineLogEntrySchema, { message: 'panic: boom', instanceId: 'pod', container: 'connect' }),
      0
    );
    expect(message.value.payload).toEqual({
      message: 'panic: boom',
      time: new Date(0).toISOString(),
      instance_id: 'pod',
      container: 'connect',
    });
  });
});
