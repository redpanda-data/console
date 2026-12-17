import { version } from 'bun';

import { describe, expect, test } from 'bun:test';

// Copyright 2026 Redpanda Data, Inc.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

interface PackageJson {
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

const frontendRoot = new URL('../', import.meta.url);
const packageJson = JSON.parse(readFileSync(new URL('package.json', frontendRoot), 'utf8')) as PackageJson;

function findFiles(directory: URL, fileNamePattern: RegExp): URL[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const child = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directory);

    if (entry.isDirectory()) {
      return findFiles(child, fileNamePattern);
    }

    return fileNamePattern.test(entry.name) ? [child] : [];
  });
}

function findVitestUsages(files: URL[]): string[] {
  return files
    .filter((file) => /from ['"]vitest['"]|@testing-library\/jest-dom\/vitest|\bvi\./.test(readFileSync(file, 'utf8')))
    .map((file) => fileURLToPath(file));
}

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
const EXACT_RSTEST_VERSION = /^\d+\.\d+\.\d+(?:-(?:beta|rc)\.\d+)?$/;

function expectExactRstestPins(devDependencies: PackageJson['devDependencies']) {
  const core = devDependencies?.['@rstest/core'];
  const playwright = devDependencies?.['@rstest/playwright'];

  expect(devDependencies?.['@module-federation/rstest']).toMatch(EXACT_VERSION);
  expect(core).toMatch(EXACT_RSTEST_VERSION);
  expect(playwright).toMatch(EXACT_RSTEST_VERSION);
  expect(devDependencies?.['@rstest/coverage-v8']).toBe(core);
  // Prereleases ship as one set, so every Rstest package must use the same pin.
  if (core?.includes('-') || playwright?.includes('-')) {
    expect(playwright).toBe(core);
  }
}

describe('test runner policy', () => {
  test('runs units with Bun and integration and federation tests with Rstest', () => {
    const frontendWorkflow = readFileSync(
      new URL('../../.github/workflows/frontend-verify.yml', import.meta.url),
      'utf8'
    );

    expect(packageJson.scripts?.['test:unit']).toContain('bun test');
    expect(packageJson.scripts?.['test:integration']).toContain('rstest');
    expect(packageJson.scripts?.['test:federation']).toContain('rstest');
    expect(packageJson.scripts?.['test:ci']).toContain('test:federation');
    expect(packageJson.scripts?.['test:coverage']).toContain('test:unit --coverage');
    expectExactRstestPins(packageJson.devDependencies);
    expect(frontendWorkflow).toContain('bun run test:federation');
    expect(version).toMatch(/^1\./);
  });

  test('keeps frontend tests independent from Vitest', () => {
    const testFiles = [
      ...[new URL('src/', frontendRoot), new URL('tests/', frontendRoot), new URL('__mocks__/', frontendRoot)].flatMap(
        (directory) => findFiles(directory, /\.(?:test|spec|cases)\.tsx?$/)
      ),
      new URL('rstest.setup.ts', frontendRoot),
      new URL('bun.setup.ts', frontendRoot),
    ];

    expect(
      testFiles.every((file) =>
        /\.(?:test|spec|cases)\.tsx?$|\/(?:rstest|bun)\.setup(?:\.unit)?\.ts$/.test(fileURLToPath(file))
      )
    ).toBe(true);
    expect(findVitestUsages(testFiles)).toEqual([]);
    expect(packageJson.devDependencies?.vitest).toBeUndefined();
    expect(packageJson.devDependencies?.['@vitest/ui']).toBeUndefined();
    expect(packageJson.devDependencies?.['@vitest/coverage-v8']).toBeUndefined();
  });

  test('removes legacy Vitest configuration', () => {
    const legacyFiles = [
      'vitest.config.mts',
      'vitest.config.unit.mts',
      'vitest.config.integration.mts',
      'vitest.shared.mts',
      'vitest.setup.ts',
      'vitest.setup.unit.ts',
      'vitest.setup.integration.ts',
    ];

    expect(legacyFiles.filter((file) => existsSync(new URL(file, frontendRoot)))).toEqual([]);
  });

  test('keeps frontend testing guidance aligned with Rstest', () => {
    const guidanceFiles = [
      new URL('AGENTS.md', frontendRoot),
      ...findFiles(new URL('.claude/', frontendRoot), /\.md$/),
    ];
    const staleGuidance = guidanceFiles
      .filter((file) => /vitest|bun run test:ui/i.test(readFileSync(file, 'utf8')))
      .map((file) => fileURLToPath(file));

    expect(staleGuidance).toEqual([]);
    expect(packageJson.scripts?.['test:ui']).toBeUndefined();
  });
});
