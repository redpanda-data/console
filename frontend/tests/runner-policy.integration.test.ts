import { afterAll, beforeAll, expect, test } from '@rstest/core';

import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

type LintReport = { summary: { errors: number }; diagnostics: { category: string; severity: string }[] };

const RESTRICTED_IMPORT = 'lint/style/noRestrictedImports';
const FOCUSED_TEST = 'lint/suspicious/noFocusedTests';

const cases = [
  {
    name: 'rejects direct legacy runner imports, including subpaths',
    file: 'legacy-imports.test.ts',
    source:
      "import 'vitest'; import 'vitest/config'; import '@vitest/spy'; import 'jsdom'; import '@playwright/test'; void import('vitest/node'); export { JSDOM } from 'jsdom';",
    errors: Array.from({ length: 7 }, () => RESTRICTED_IMPORT),
    status: 1,
  },
  {
    name: 'rejects focused suites and tests across runners',
    file: 'focused.test.ts',
    source:
      "import { describe, test } from 'bun:test'; test.only('focused', () => {}); describe.only('focused', () => {});",
    errors: [FOCUSED_TEST, FOCUSED_TEST],
    status: 1,
  },
  {
    name: 'allows the supported runners, native browser APIs and DOM selector helpers',
    file: 'supported.test.ts',
    source:
      "import 'bun:test'; import '@rstest/core'; import '@rstest/playwright'; import 'playwright'; import 'happy-dom'; import 'ivya';",
    errors: [],
    status: 0,
  },
];

const directory = resolve('tests', `runner-policy-${crypto.randomUUID()}`);
const runs = new Map<string, SpawnSyncReturns<string>>();

beforeAll(() => {
  mkdirSync(directory);
  for (const { file, source } of cases) {
    writeFileSync(resolve(directory, file), source);
    runs.set(
      file,
      spawnSync(
        'bun',
        [
          'run',
          'lint:check:file',
          resolve(directory, file),
          '--only=style/noRestrictedImports',
          '--only=suspicious/noFocusedTests',
          '--formatter-enabled=false',
          '--assist-enabled=false',
          '--reporter=json',
        ],
        { encoding: 'utf8', timeout: 15_000 }
      )
    );
  }
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

test.each(cases)('$name', ({ file, errors, status }) => {
  const result = runs.get(file);
  expect(result?.error).toBeUndefined();
  expect(result?.status, `${result?.stdout}${result?.stderr}`).toBe(status);

  const report: LintReport = JSON.parse(result?.stdout ?? '');
  expect(report.summary.errors).toBe(errors.length);
  expect(report.diagnostics.filter(({ severity }) => severity === 'error').map(({ category }) => category)).toEqual(
    errors
  );
});
