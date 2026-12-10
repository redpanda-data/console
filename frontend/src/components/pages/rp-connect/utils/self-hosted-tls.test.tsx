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

import { parse as parseYaml } from 'yaml';

import * as actualExperience from './pipeline-experience' with { rstest: 'importActual' };

const { selfHosted } = rs.hoisted(() => ({ selfHosted: { value: true } }));

rs.mock('./pipeline-experience', () => ({
  ...actualExperience,
  isSelfHostedPipelines: () => selfHosted.value,
}));

import { mockComponents } from './__fixtures__/component-schemas';
import { operatorTlsConfig } from './pipeline-experience';
import { generateDefaultValue } from './schema';
import { buildInsertableComponent, patchRedpandaConfig } from './yaml';
import type { RawFieldSpec } from '../types/schema';

const tlsSpec = { name: 'tls', type: 'object', kind: 'scalar' } as RawFieldSpec;
const sasl = [{ mechanism: 'SCRAM-SHA-256', username: 'u', password: 'p' }];

describe('the TLS defaults', () => {
  beforeEach(() => {
    selfHosted.value = true;
  });

  // Their brokers are the user's to name, and are often another cluster's.
  test('components the operator does not configure trust the system CAs', () => {
    for (const componentName of ['kafka', 'kafka_franz', 'redpanda_migrator']) {
      expect(generateDefaultValue(tlsSpec, { componentName })).toEqual({ enabled: true });
    }
  });

  test('redpanda components are left to the operator', () => {
    expect(generateDefaultValue(tlsSpec, { componentName: 'redpanda' })).toBeUndefined();
  });

  test('are enabled in Cloud', () => {
    selfHosted.value = false;
    expect(generateDefaultValue(tlsSpec, { componentName: 'kafka_franz' })).toEqual({ enabled: true });
  });

  test('a top-level redpanda output connected as a user gets its TLS from the operator', () => {
    const result = patchRedpandaConfig('output:\n  redpanda:\n    topic: orders\n', 'output', 'redpanda', { sasl });
    expect(parseYaml(result ?? '').output.redpanda.tls).toBeUndefined();
  });

  test('a redpanda output inserted into a broker or a switch reads the TLS variables', () => {
    const inserted = buildInsertableComponent('redpanda', 'output', Object.values(mockComponents));
    expect((inserted?.redpanda as { tls?: unknown } | undefined)?.tls).toEqual(operatorTlsConfig());

    selfHosted.value = false;
    const cloud = buildInsertableComponent('redpanda', 'output', Object.values(mockComponents));
    expect((cloud?.redpanda as { tls?: unknown } | undefined)?.tls).toBeUndefined();
  });

  test('a redpanda input wrapped in read_until reads the TLS variables', () => {
    const yaml = "input:\n  read_until:\n    check: 'false'\n    input:\n      redpanda:\n        topics: [orders]\n";
    const result = patchRedpandaConfig(yaml, 'input', 'redpanda', { sasl });
    expect(parseYaml(result ?? '').input.read_until.input.redpanda.tls).toEqual(operatorTlsConfig());
  });
});
