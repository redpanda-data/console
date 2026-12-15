import { spawnSync } from 'bun';
import { z } from 'zod';

import { beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('../', import.meta.url));
const reportSchema = z.object({
  diagnostics: z.array(z.object({ code: z.string(), filename: z.string() })),
  number_of_files: z.number(),
});

type Fixture = [title: string, source: string, ...rules: string[]];

function lint(samples: Fixture[]) {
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
  try {
    const files = samples.map(([, source], index) => {
      const file = join(directory, `editor-${index}.tsx`);
      writeFileSync(file, source);
      return file;
    });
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
        '--threads=1',
        ...files,
      ],
      { cwd: frontend, stdout: 'pipe', stderr: 'pipe' }
    );
    const report = reportSchema.parse(JSON.parse(result.stdout.toString()));
    return { exitCode: result.exitCode, report };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const component = (effect: string) => `
  import { useEffect, useState } from 'react';
  function synchronize(id: string, setValue: (value: string) => void) { setValue(id); }
  export function Editor({ id }: { id: string }) {
    const [value, setValue] = useState('');
    useEffect(() => { ${effect} }, [id]);
    return <div>{value}</div>;
  }
`;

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

const fixtures: Fixture[] = [
  [
    'rejects a state setter forwarded to synchronous effect work',
    component('synchronize(id, setValue);'),
    'react-doctor(forwarded-set-state-in-effect)',
  ],
  [
    'allows a state setter called by an asynchronous effect subscription',
    component('const timer = setTimeout(() => synchronize(id, setValue), 10); return () => clearTimeout(timer);'),
  ],
  [
    'rejects class-shaped objects that skip construction',
    `
    class Session { state = 'ready'; }
    export const session: Session = { state: 'ready' };
  `,
    'typescript(no-unsafe-class-instance-assignment)',
  ],
  [
    'accepts a constructed class instance',
    `
    class Session { state = 'ready'; }
    export const session: Session = new Session();
  `,
  ],
  [
    'keeps void-return promise checks that the focused policy runner leaves off',
    `
    export function Save({ save }: { save: () => Promise<void> }) {
      return <button onClick={save} type="button">Save</button>;
    }
  `,
    'typescript(no-misused-promises)',
  ],
  [
    'rejects hidden unknown aliases and malformed generic API documentation',
    `
    export type Payload = unknown;
    /* @param input The input string. */
    export function parse(input: string) { return input; }
    /**
     Missing prefix
     * @param value The payload.
     * @template T
     */
    export function read<T>(value: T) { return value; }
  `,
    'anti-slop(no-unknown-type-aliases)',
    'jsdoc(no-bad-blocks)',
    'jsdoc(require-asterisk-prefix)',
    'jsdoc(require-template-description)',
    'jsdoc(require-hyphen-before-param-description)',
  ],
  [
    'accepts a parsed shape and documented generic API',
    `
    export type Payload = { id: string };
    /** @param input - The input string. */
    export function parse(input: string) { return input; }
    /**
     * Read a value.
     * @param value - The payload.
     * @template T - The stored value type.
     */
    export function read<T>(value: T) { return value; }
  `,
  ],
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
  ],
  [
    'rejects a queued state update that outlives the effect',
    component('queueMicrotask(() => setValue(id));'),
    'react-doctor(no-set-state-after-await-in-effect)',
  ],
  [
    'accepts a queued state update cancelled by effect cleanup',
    component(
      'let active = true; queueMicrotask(() => { if (active) { setValue(id); } }); return () => { active = false; };'
    ),
  ],
  ['rejects a Blob download that leaks its URL', download(''), 'react-doctor(no-create-object-url-without-revoke)'],
  ['accepts a Blob download that revokes its URL', download('setTimeout(() => URL.revokeObjectURL(url), 0);')],
];

// Share type inference within a batch, but check the real CLI exit status for both outcomes.
describe.each([0, 1])('typed lint exit %i', (exitCode) => {
  const batch = fixtures.filter(([, , ...rules]) => (rules.length > 0 ? 1 : 0) === exitCode);
  let result: ReturnType<typeof lint>;
  beforeAll(() => {
    result = lint(batch);
  });

  const probes = batch.map(([title, , ...expected], index) => ({ title, expected, file: `editor-${index}.tsx` }));
  test.each(probes)('$title', ({ expected, file }) => {
    expect(result.exitCode).toBe(exitCode);
    expect(result.report.number_of_files).toBe(batch.length);
    const actual = result.report.diagnostics
      .filter(({ filename }) => basename(filename) === file)
      .map(({ code }) => code);
    expect(new Set(actual)).toStrictEqual(new Set(expected));
  });
});
