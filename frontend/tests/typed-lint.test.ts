import { spawnSync } from 'bun';
import { z } from 'zod';

import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('../', import.meta.url));
const reportSchema = z.object({ diagnostics: z.array(z.object({ code: z.string().optional() })) });

function createProject(source: string) {
  const directory = mkdtempSync(join(tmpdir(), 'console-typed-lint-'));
  symlinkSync(join(frontend, 'node_modules'), join(directory, 'node_modules'), 'dir');
  writeFileSync(
    join(directory, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        jsx: 'react-jsx',
        target: 'ES2025',
        moduleResolution: 'bundler',
        module: 'esnext',
      },
    })
  );
  const file = join(directory, 'editor.tsx');
  writeFileSync(file, source);
  return { directory, file };
}

function lint(source: string) {
  const { directory, file } = createProject(source);
  try {
    const result = spawnSync(
      [
        process.execPath,
        'run',
        'oxlint',
        '--config',
        join(frontend, 'oxlint.config.ts'),
        '--disable-nested-config',
        '--deny-warnings',
        '--report-unused-disable-directives-severity=error',
        '--format=json',
        file,
      ],
      { cwd: frontend, stdout: 'pipe', stderr: 'pipe' }
    );
    const report = reportSchema.parse(JSON.parse(result.stdout.toString()));
    return { exitCode: result.exitCode, rules: report.diagnostics.map((diagnostic) => diagnostic.code) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const FORWARDED_STATE_RULE = 'react-doctor(forwarded-set-state-in-effect)';
const component = (effect: string) => `
  import { useEffect, useState } from 'react';
  function synchronize(id: string, setValue: (value: string) => void) { setValue(id); }
  export function Editor({ id }: { id: string }) {
    const [value, setValue] = useState('');
    useEffect(() => { ${effect} }, [id]);
    return <div>{value}</div>;
  }
`;

test('rejects a state setter forwarded to synchronous effect work', () => {
  const result = lint(component('synchronize(id, setValue);'));
  expect(result.rules).toContain(FORWARDED_STATE_RULE);
  expect(result.exitCode).toBe(1);
});

test('allows a state setter called by an asynchronous effect subscription', () => {
  const result = lint(
    component('const timer = setTimeout(() => synchronize(id, setValue), 10); return () => clearTimeout(timer);')
  );
  expect(result.rules).toStrictEqual([]);
  expect(result.exitCode).toBe(0);
});

test('rejects class-shaped objects that skip construction', () => {
  const result = lint(`
    class Session { state = 'ready'; }
    export const session: Session = { state: 'ready' };
  `);
  expect(result.rules).toContain('typescript(no-unsafe-class-instance-assignment)');
  expect(result.exitCode).toBe(1);
});

test('accepts a constructed class instance', () => {
  const result = lint(`
    class Session { state = 'ready'; }
    export const session: Session = new Session();
  `);
  expect(result.rules).toStrictEqual([]);
  expect(result.exitCode).toBe(0);
});

const animation = (effect: string) => `
  import { useEffect } from 'react';
  export function Animation() {
    useEffect(() => { ${effect} }, []);
    return <div />;
  }
`;

const download = (cleanup: string) => `
  export function downloadBlob(blob: Blob) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.click();
    ${cleanup}
  }
`;

test.each<[string, string, string | undefined]>([
  [
    'rejects a self-scheduling animation effect without cancellation',
    animation('function frame() { requestAnimationFrame(frame); } requestAnimationFrame(frame);'),
    'react-doctor(effect-raf-loop-needs-cancel)',
  ],
  [
    'accepts an animation effect that cancels the latest frame',
    animation(
      'let id = requestAnimationFrame(frame); function frame() { id = requestAnimationFrame(frame); } return () => cancelAnimationFrame(id);'
    ),
    undefined,
  ],
  ['rejects a Blob download that leaks its URL', download(''), 'react-doctor(no-create-object-url-without-revoke)'],
  [
    'accepts a Blob download that revokes its URL',
    download('setTimeout(() => URL.revokeObjectURL(url), 0);'),
    undefined,
  ],
])('%s', (_, source, rule) => {
  const result = lint(source);
  if (rule !== undefined) {
    expect(result.rules).toContain(rule);
    expect(result.exitCode).toBe(1);
    return;
  }
  expect(result.rules).toStrictEqual([]);
  expect(result.exitCode).toBe(0);
});

test('keeps void-return promise checks that the focused policy runner leaves off', () => {
  const result = lint(`
    export function Save({ save }: { save: () => Promise<void> }) {
      return <button onClick={save} type="button">Save</button>;
    }
  `);
  expect(result.rules).toContain('typescript(no-misused-promises)');
  expect(result.exitCode).toBe(1);
});

test('rejects hidden unknown aliases and malformed generic API documentation', () => {
  const result = lint(`
    export type Payload = unknown;
    /* @param input The input string. */
    export function parse(input: string) { return input; }
    /**
     Missing prefix
     * @param value The payload.
     * @template T
     */
    export function read<T>(value: T) { return value; }
  `);
  expect(result.rules).toContain('anti-slop(no-unknown-type-aliases)');
  expect(result.rules).toContain('jsdoc(no-bad-blocks)');
  expect(result.rules).toContain('jsdoc(require-asterisk-prefix)');
  expect(result.rules).toContain('jsdoc(require-template-description)');
  expect(result.rules).toContain('jsdoc(require-hyphen-before-param-description)');
  expect(result.exitCode).toBe(1);
});

test('accepts a parsed shape and documented generic API', () => {
  const result = lint(`
    export type Payload = { id: string };
    /** @param input - The input string. */
    export function parse(input: string) { return input; }
    /**
     * Read a value.
     * @param value - The payload.
     * @template T - The stored value type.
     */
    export function read<T>(value: T) { return value; }
  `);
  expect(result.rules).toStrictEqual([]);
  expect(result.exitCode).toBe(0);
});
