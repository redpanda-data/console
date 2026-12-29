import { afterAll, beforeAll, describe, expect, test } from '@rstest/core';

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const frontendDirectory = fileURLToPath(new URL('../', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/rsdoctor-build.mjs', import.meta.url));
const bunExecutable = process.env.npm_execpath;
if (!bunExecutable) {
  throw new Error('Run these integration tests through bun run');
}

function expectNoReportsInDist(directory: string) {
  expect(existsSync(join(directory, 'dist/rsdoctor-report.html'))).toBe(false);
  expect(existsSync(join(directory, 'dist/rsdoctor-data.json'))).toBe(false);
}

async function expectCompressedAssetSizes(dataFile: string) {
  const report: unknown = JSON.parse(await readFile(dataFile, 'utf8'));
  expect(report).toMatchObject({
    data: {
      chunkGraph: {
        assets: expect.arrayContaining([
          expect.objectContaining({
            path: 'fixture.js',
            gzipSize: expect.any(Number),
            brotliSize: expect.any(Number),
          }),
        ]),
      },
    },
  });
}

async function digest(path: string) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

const build = (directory: string, { enabled, config = [] }: { enabled: boolean; config?: string[] }) =>
  execute(process.execPath, [fixture, directory, ...config], {
    cwd: tmpdir(),
    env: { ...process.env, RSDOCTOR: enabled ? 'true' : '', RSTEST: undefined },
    maxBuffer: 10 * 1024 * 1024,
  });

const analyzed = { directory: '', mainDigest: '', chunks: '' };
const plain = { directory: '' };
const mainReport = () => join(analyzed.directory, 'build-stats/rsdoctor/rsdoctor-data.json');

beforeAll(async () => {
  analyzed.directory = await mkdtemp(join(tmpdir(), 'console-rsdoctor-'));
  plain.directory = await mkdtemp(join(tmpdir(), 'console-rsdoctor-'));
  await Promise.all([build(analyzed.directory, { enabled: true }), build(plain.directory, { enabled: false })]);
  analyzed.mainDigest = await digest(mainReport());
  await build(analyzed.directory, { enabled: true, config: ['rsbuild.config.react19.ts'] });
  const { stdout } = await execute(
    bunExecutable,
    ['run', 'analyze:agent', 'chunks', 'list', '--data-file', mainReport()],
    { cwd: frontendDirectory, maxBuffer: 10 * 1024 * 1024 }
  );
  analyzed.chunks = stdout;
});

afterAll(async () => {
  await Promise.all([analyzed, plain].map(({ directory }) => rm(directory, { recursive: true, force: true })));
});

describe('console build analysis', () => {
  test('preserves separate main-app and React 19 analysis reports', async () => {
    expect(await digest(mainReport())).toBe(analyzed.mainDigest);
    expect(existsSync(join(analyzed.directory, 'build-stats/rsdoctor-react19/rsdoctor-data.json'))).toBe(true);
  });

  test('keeps analysis reports out of normal builds', () => {
    expect(existsSync(join(plain.directory, 'dist/fixture.js'))).toBe(true);
    expectNoReportsInDist(plain.directory);
    expect(existsSync(join(plain.directory, 'build-stats/rsdoctor'))).toBe(false);
  });

  test('emits offline and agent reports with gzip and Brotli sizes', async () => {
    expectNoReportsInDist(analyzed.directory);
    expect(existsSync(join(analyzed.directory, 'build-stats/rsdoctor/rsdoctor-report.html'))).toBe(true);
    await expectCompressedAssetSizes(mainReport());
    expect(JSON.parse(analyzed.chunks)).toMatchObject({
      ok: true,
      data: { total: 1, items: [{ name: 'main', assets: [{ name: 'fixture.js' }] }] },
    });
  });
});
