import { afterAll, beforeAll, expect, test } from '@rstest/core';

import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const directory = resolve('tests/.rstest', `bun-isolation-${crypto.randomUUID()}`);
let result: SpawnSyncReturns<string>;

beforeAll(() => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    resolve(directory, 'exports.test.ts'),
    `
    import { expect, test } from 'bun:test';
    import { api, rest } from ${JSON.stringify(resolve('src/state/backend-api.ts'))};
    test('unmocked backend exports remain available', () => {
      expect(typeof rest).toBe('function');
      expect(typeof api.refreshTopics).toBe('function');
      expect(api.validateConnectorConfig._isMockFunction).not.toBe(true);
    });
  `
  );
  result = spawnSync(
    'bun',
    ['run', 'test:file:unit', './src/state/connect/state.test.ts', resolve(directory, 'exports.test.ts')],
    {
      encoding: 'utf8',
      timeout: 15_000,
    }
  );
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

test('bun store units leave shared backend exports intact for subsequent files', () => {
  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
});
