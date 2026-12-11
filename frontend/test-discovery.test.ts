import { Glob } from 'bun';

import bunfig from './bunfig.toml';
import browser from './rstest.config.browser';
import browserComponents from './rstest.config.browser-components';
import canary from './rstest.config.e2e-canary';
import federation from './rstest.config.federation';
import integration from './rstest.config.integration';
import bundle from './tests/bundle/rstest.config';
import consoleVariant from './tests/test-variant-console/rstest.config';
import enterprise from './tests/test-variant-console-enterprise/rstest.config';
import kafka from './tests/test-variant-kafka/rstest.config';
import kafkaConnect from './tests/test-variant-kafka-connect/rstest.config';
import { expect, test } from 'bun:test';
import { join, relative } from 'node:path';

const frontend = import.meta.dir;
const EXTENSIONS = '{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}';
const TEST_FILES = [`*.${EXTENSIONS}`, `{src,tests,lint-rules,scripts}/**/*.${EXTENSIONS}`];

type Runner = { name: string; root: string; include: string[]; exclude: string[] };
type Config = { root?: string; include?: unknown; exclude?: unknown };

const patterns = (value: unknown) => (Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : []);

const rstest = (name: string, config: unknown) => {
  const { root = frontend, include, exclude } = config as Config;
  return { name, root, include: patterns(include), exclude: patterns(exclude) } satisfies Runner;
};

const runners: Runner[] = [
  { name: 'unit', root: frontend, include: ['**/*.{test,spec}.*'], exclude: bunfig.test.pathIgnorePatterns },
  rstest('integration', integration),
  rstest('federation', federation),
  rstest('browser', browser),
  rstest('browser components', browserComponents),
  rstest('canary', canary),
  rstest('bundle', bundle),
  rstest('console', consoleVariant),
  rstest('console-enterprise', enterprise),
  rstest('kafka', kafka),
  rstest('kafka-connect', kafkaConnect),
];

const matches = (globs: string[], path: string) => globs.some((glob) => new Glob(glob).match(path));

const runnersOf = (file: string) =>
  runners
    .filter(({ root, include, exclude }) => {
      const path = relative(root, join(frontend, file));
      return !path.startsWith('..') && matches(include, path) && !matches(exclude, path);
    })
    .map(({ name }) => name);

test('every test file belongs to exactly one runner', () => {
  const files = TEST_FILES.flatMap((pattern) => [...new Glob(pattern).scanSync({ cwd: frontend })]);
  const misplaced = files
    .map((file) => ({ file, runners: runnersOf(file) }))
    .filter(({ runners: { length } }) => length !== 1);

  expect(files.length).toBeGreaterThan(300);
  expect(misplaced).toEqual([]);
});

const examples: { file: string; owners: string[] }[] = [
  { file: 'src/utils/name.test.ts', owners: ['unit'] },
  { file: 'src/components/name.test.tsx', owners: ['integration'] },
  { file: 'src/components/name.browser.test.tsx', owners: ['browser components'] },
  { file: 'src/components/name.browser.test.ts', owners: [] },
  { file: 'src/components/name.spec.ts', owners: [] },
  { file: 'tests/name.test.tsx', owners: [] },
  { file: 'tests/browser/name.browser.test.ts', owners: ['browser'] },
  { file: 'tests/test-variant-kafka/topics/name.e2e.test.ts', owners: ['kafka'] },
];

test.each(examples)('$file runs in $owners', ({ file, owners }) => {
  expect(runnersOf(file)).toEqual(owners);
});
