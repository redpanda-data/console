import { afterAll, beforeAll, expect, test } from '@rstest/core';

import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve('tests/.rstest', `runner-cli-${crypto.randomUUID()}`);
const projectDirectory = (project: string) => resolve(root, project);

type Project = { config: string; files: Record<string, string> };

const waitingTest = (directory: string, name: string, other: string) => `
import { expect, test } from '@rstest/core';
import { existsSync, writeFileSync } from 'node:fs';
test('independent ${name} file', async () => {
  writeFileSync(${JSON.stringify(resolve(directory, name))}, 'started');
  await expect.poll(() => existsSync(${JSON.stringify(resolve(directory, other))}), {
    timeout: 1500, interval: 25,
  }).toBe(true);
});
`;

const e2eProject = (project: string, variant: string, retries: number) => `
import { e2eConfig } from ${JSON.stringify(resolve('tests/shared/rstest-config.ts'))};
export default {
  ...e2eConfig(${JSON.stringify(variant)}, { workers: 1, retries: ${retries} }),
  root: ${JSON.stringify(projectDirectory(project))},
  globalSetup: [],
};
`;

const focusedProject = (project: string, focused: string) =>
  ({
    config: e2eProject(project, 'console', 0),
    files: { 'focused.e2e.test.ts': `import { test, describe } from '@rstest/core';\n${focused}` },
  }) satisfies Project;

const retryProject = (
  project: string,
  {
    variant,
    base,
    screenshotKept,
    videoMissing,
  }: Record<'variant' | 'base', string> & Record<'screenshotKept' | 'videoMissing', boolean>
) =>
  ({
    config: e2eProject(project, variant, 1),
    files: {
      'artifacts.e2e.test.ts': `
import { expect, test as base } from ${JSON.stringify(resolve('tests/shared/e2e.ts'))};
import { definePlaywrightOptions } from ${JSON.stringify(resolve('tests/shared/playwright-options.ts'))};
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const test = ${base};
test('retry artifact policy', async ({ page, task, testInfo }) => {
  await page.setContent('<h1>Retry artifacts</h1>');
  const marker = ${JSON.stringify(resolve(projectDirectory(project), 'failure-path.txt'))};
  if (task.retryCount === 0) {
    expect(page.video()).toBeNull();
    writeFileSync(marker, testInfo.outputPath('failure.png'));
    throw new Error('Retry artifact canary');
  }
  expect(existsSync(readFileSync(marker, 'utf8'))).toBe(${screenshotKept});
  expect(page.video() === null).toBe(${videoMissing});
});
`,
    },
  }) satisfies Project;

const projects: Record<string, Project> = {
  concurrent: {
    config: `
import config from ${JSON.stringify(resolve('tests/test-variant-console/rstest.config.ts'))};
export default { ...config, root: ${JSON.stringify(projectDirectory('concurrent'))}, globalSetup: [], retry: 0 };
`,
    files: {
      'first.e2e.test.ts': waitingTest(projectDirectory('concurrent'), 'first', 'second'),
      'second.e2e.test.ts': waitingTest(projectDirectory('concurrent'), 'second', 'first'),
    },
  },
  'focused-test': focusedProject('focused-test', "test.only('focused', () => {});"),
  'focused-suite': focusedProject('focused-suite', "describe.only('focused', () => { test('nested', () => {}); });"),
  'retry-console': retryProject('retry-console', {
    variant: 'console',
    base: 'base',
    screenshotKept: true,
    videoMissing: false,
  }),
  'retry-enterprise': retryProject('retry-enterprise', {
    variant: 'console-enterprise',
    base: "base.extend({playwright: definePlaywrightOptions({storageState: {cookies: [], origins: []}}, 'console-enterprise')})",
    screenshotKept: false,
    videoMissing: true,
  }),
};

const runs = new Map<string, { status: number | null; output: string }>();

function runProject(name: string, { config, files }: Project) {
  const directory = projectDirectory(name);
  mkdirSync(directory, { recursive: true });
  for (const [file, source] of Object.entries({ ...files, 'rstest.config.ts': config })) {
    writeFileSync(resolve(directory, file), source);
  }
  const result = spawnSync('bun', ['run', 'rstest', '--config', resolve(directory, 'rstest.config.ts')], {
    encoding: 'utf8',
    env: { ...process.env, CI: 'true' },
    timeout: 20_000,
  });
  if (result.error) {
    throw result.error;
  }
  runs.set(name, { status: result.status, output: result.stdout + result.stderr });
}

beforeAll(() => {
  for (const [name, project] of Object.entries(projects)) {
    runProject(name, project);
  }
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

test('console CLI schedules independent files concurrently', () => {
  const run = runs.get('concurrent');
  expect(run?.status, run?.output).toBe(0);
});

test.each(['focused-test', 'focused-suite'])('the E2E CLI rejects focused coverage in CI: %s', (name) => {
  const run = runs.get(name);
  expect(run?.status).not.toBe(0);
  expect(run?.output).toContain('Focused tests are forbidden in CI');
});

test.each(['retry-console', 'retry-enterprise'])('the E2E CLI preserves retry artifacts: %s', (name) => {
  const run = runs.get(name);
  expect(run?.output).toContain('retry artifact policy');
  expect(run?.status, run?.output).toBe(0);
});
