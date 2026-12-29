import { afterAll, beforeAll, expect, test } from '@rstest/core';

import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const directory = resolve('tests/.rstest', `bun-runtime-${crypto.randomUUID()}`);
let result: SpawnSyncReturns<string>;

beforeAll(() => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    resolve(directory, 'capture.ts'),
    'globalThis.nativeNetworking = { fetch, Request, Response, Headers, URL, URLSearchParams, AbortController, AbortSignal, Blob, File, FormData, ReadableStream, WritableStream, TransformStream };'
  );
  writeFileSync(
    resolve(directory, 'bunfig.toml'),
    `[test]\npreload = ["./capture.ts", ${JSON.stringify(resolve('bun.setup.ts'))}]\n`
  );
  writeFileSync(
    resolve(directory, 'runtime.test.ts'),
    `
    import { expect, test } from 'bun:test';
    test('native networking and DOM coexist', async () => {
      for (const [name, value] of Object.entries(globalThis.nativeNetworking)) {
        expect(globalThis[name], name).toBe(value);
      }
      expect(await new Response(new Blob(['ready'])).text()).toBe('ready');
      const form = new FormData();
      form.set('key', 'value');
      expect(await new Request('http://localhost', { method: 'POST', body: form }).text()).toContain('value');
      expect(window).toBe(globalThis);
      expect(document.defaultView).toBe(window);
      expect(document.createElement('div').tagName).toBe('DIV');
      localStorage.setItem('host', 'ready');
      expect(localStorage.getItem('host')).toBe('ready');
    });
  `
  );
  result = spawnSync('bun', ['test'], {
    cwd: directory,
    encoding: 'utf8',
    timeout: 15_000,
  });
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

test('bun preload provides DOM globals without replacing native networking', () => {
  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
});
