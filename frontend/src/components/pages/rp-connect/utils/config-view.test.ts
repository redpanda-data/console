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

import { type ConfigRow, componentConfigView, componentConfigYaml, fieldHint, secretDisplay } from './config-view';
import { describe, expect, test } from 'bun:test';
import type { ConnectComponentSpec, RawFieldSpec } from '../types/schema';

const field = (name: string, type: string, kind = 'scalar', extra: Partial<RawFieldSpec> = {}): RawFieldSpec =>
  ({ name, type, kind, description: '', ...extra }) as RawFieldSpec;

const spec = (name: string, type: string, config: RawFieldSpec): ConnectComponentSpec =>
  ({ name, type, config }) as unknown as ConnectComponentSpec;

const HTTP_CLIENT = spec(
  'http_client',
  'output',
  field('', 'object', 'scalar', {
    children: [
      field('url', 'string', 'scalar', { shortDescription: 'The URL to connect to.' }),
      field('verb', 'string'),
      field('headers', 'string', 'map'),
      field('basic_auth', 'object', 'scalar', {
        children: [field('enabled', 'bool'), field('username', 'string'), field('password', 'string')],
      }),
      field('batching', 'object', 'scalar', {
        children: [field('count', 'int'), field('processors', 'processor', 'array')],
      }),
      field('max_in_flight', 'int'),
    ],
  })
);

const rowsOf = (view: ReturnType<typeof componentConfigView>): ConfigRow[] => (view.kind === 'fields' ? view.rows : []);

describe('componentConfigView', () => {
  test('lists the keys as written, matched to their schema fields', () => {
    const view = componentConfigView(
      {
        label: 'audit',
        http_client: {
          verb: 'POST',
          url: 'http://audit:8080/events',
          max_in_flight: 4,
          headers: { 'Content-Type': 'application/json' },
        },
      },
      'http_client',
      HTTP_CLIENT
    );
    const rows = rowsOf(view);
    expect(rows.map((r) => r.name)).toEqual(['verb', 'url', 'max_in_flight', 'headers']);
    expect(rows[1]).toEqual({
      key: 'url',
      name: 'url',
      hint: 'The URL to connect to.',
      value: { kind: 'text', text: 'http://audit:8080/events', block: false },
    });
    expect(rows[2].value).toEqual({ kind: 'text', text: '4', block: false });
    // A map has no fields of its own to list: it reads as YAML.
    expect(rows[3].value).toEqual({ kind: 'yaml', text: 'Content-Type: application/json' });
  });

  test('nests groups, masks secrets and counts the components a field holds', () => {
    const rows = rowsOf(
      componentConfigView(
        {
          http_client: {
            basic_auth: { enabled: true, username: 'svc', password: 'hunter2' },
            batching: { count: 10, processors: [{ archive: { format: 'lines' } }] },
          },
        },
        'http_client',
        HTTP_CLIENT
      )
    );
    const auth = rows[0].value;
    expect(auth.kind).toBe('group');
    const authRows = auth.kind === 'group' ? auth.rows : [];
    expect(authRows.map((r) => r.value)).toEqual([
      { kind: 'text', text: 'true', block: false },
      { kind: 'text', text: 'svc', block: false },
      { kind: 'secret', text: '••••••••' },
    ]);
    const batching = rows[1].value;
    expect(batching.kind === 'group' ? batching.rows[1].value : undefined).toEqual({
      kind: 'nested',
      count: 1,
      noun: 'processor',
    });
  });

  test('reads long or multi-line strings, and a bare mapping, as code blocks', () => {
    const mapping = spec('mapping', 'processor', field('', 'string'));
    expect(componentConfigView({ mapping: 'root = this\nroot.at = now()\n' }, 'mapping', mapping)).toEqual({
      kind: 'value',
      value: { kind: 'text', text: 'root = this\nroot.at = now()', block: true },
    });
    expect(componentConfigView({ mapping: 'root = this' }, 'mapping', mapping)).toEqual({
      kind: 'value',
      value: { kind: 'text', text: 'root = this', block: true },
    });
    expect(componentConfigView({ resource: 'enrich' }, 'resource')).toEqual({
      kind: 'value',
      value: { kind: 'text', text: 'enrich', block: false },
    });
    const long = 'x'.repeat(80);
    expect(rowsOf(componentConfigView({ http_client: { url: long } }, 'http_client', HTTP_CLIENT))[0].value).toEqual({
      kind: 'text',
      text: long,
      block: true,
    });
  });

  test('counts a list of components and the cases or branches a container holds', () => {
    const fallback = spec('fallback', 'output', field('', 'output', 'array'));
    expect(componentConfigView({ fallback: [{ drop: {} }, { drop: {} }] }, 'fallback', fallback)).toEqual({
      kind: 'value',
      value: { kind: 'nested', count: 2, noun: 'outputs' },
    });
    const switchOutput = spec(
      'switch',
      'output',
      field('', 'object', 'scalar', {
        children: [
          field('cases', 'object', 'array', {
            children: [field('check', 'string'), field('output', 'output'), field('continue', 'bool')],
          }),
          field('strict_mode', 'bool'),
        ],
      })
    );
    const rows = rowsOf(
      componentConfigView(
        { switch: { strict_mode: true, cases: [{ check: 'true', output: { drop: {} } }] } },
        'switch',
        switchOutput
      )
    );
    expect(rows.map((r) => r.value)).toEqual([
      { kind: 'text', text: 'true', block: false },
      { kind: 'nested', count: 1, noun: 'case' },
    ]);
    const workflow = spec(
      'workflow',
      'processor',
      field('', 'object', 'scalar', {
        children: [
          field('order', 'string', '2darray'),
          field('branches', 'object', 'map', {
            children: [field('request_map', 'string'), field('processors', 'processor', 'array')],
          }),
        ],
      })
    );
    const wfRows = rowsOf(
      componentConfigView(
        { workflow: { order: [['a', 'b'], ['c']], branches: { a: {}, b: {}, c: {} } } },
        'workflow',
        workflow
      )
    );
    expect(wfRows.map((r) => r.value)).toEqual([
      { kind: 'list', items: ['a, b', 'c'] },
      { kind: 'nested', count: 3, noun: 'branches' },
    ]);
  });

  test('keeps keys beside the component, and keys the schema does not know', () => {
    const rows = rowsOf(
      componentConfigView(
        { label: 'in', http_client: { custom: ['a', 'b'] }, processors: [{ mapping: 'root = this' }] },
        'http_client',
        HTTP_CLIENT
      )
    );
    expect(rows.map((r) => [r.name, r.hint, r.value])).toEqual([
      ['custom', undefined, { kind: 'list', items: ['a', 'b'] }],
      ['processors', undefined, { kind: 'nested', count: 1, noun: 'processor' }],
    ]);
  });

  test('is empty for a component with nothing set, and without a schema still reads', () => {
    expect(componentConfigView({ drop: {} }, 'drop')).toEqual({ kind: 'empty' });
    expect(componentConfigView({ label: 'x', noop: null }, 'noop')).toEqual({ kind: 'empty' });
    expect(rowsOf(componentConfigView({ log: { level: 'INFO', fields: { a: 1 } } }, 'log'))).toEqual([
      { key: 'level', name: 'level', hint: undefined, value: { kind: 'text', text: 'INFO', block: false } },
      { key: 'fields', name: 'fields', hint: undefined, value: { kind: 'yaml', text: 'a: 1' } },
    ]);
  });
});

const HTTP_DEFAULTS = spec(
  'http_client',
  'output',
  field('', 'object', 'scalar', {
    children: [
      field('url', 'string'),
      field('verb', 'string', 'scalar', { defaultValue: 'POST' }),
      field('timeout', 'string', 'scalar', { defaultValue: '5s' }),
      field('retry_period', 'string', 'scalar', { defaultValue: '1s', advanced: true }),
      field('rate_limit', 'string', 'scalar', { defaultValue: '' }),
      field('path', 'string', 'scalar', { defaultValue: '/old', deprecated: true }),
      // The wire carries string defaults only.
      field('max_in_flight', 'int', 'scalar', { defaultValue: '' }),
      field('oauth', 'object', 'scalar', {
        children: [field('enabled', 'bool'), field('scope', 'string', 'scalar', { defaultValue: 'read' })],
      }),
    ],
  })
);

const defaultsOf = (view: ReturnType<typeof componentConfigView>) =>
  view.kind === 'fields'
    ? view.defaults.map((d) => [d.name, d.value.kind === 'text' ? d.value.text : '', d.advanced])
    : [];

describe('defaults', () => {
  test('lists the known defaults of the fields not set, marking advanced ones', () => {
    const view = componentConfigView({ http_client: { url: 'http://x', verb: 'PUT' } }, 'http_client', HTTP_DEFAULTS);
    expect(defaultsOf(view)).toEqual([
      ['timeout', '5s', false],
      ['retry_period', '1s', true],
    ]);
  });

  test('reads a group by its defaults, and a component with only defaults as fields', () => {
    const view = componentConfigView({ http_client: { oauth: { enabled: true } } }, 'http_client', HTTP_DEFAULTS);
    const oauth = rowsOf(view).find((row) => row.name === 'oauth')?.value;
    expect(oauth?.kind === 'group' ? oauth.defaults.map((d) => d.name) : []).toEqual(['scope']);
    const bare = componentConfigView({ http_client: {} }, 'http_client', HTTP_DEFAULTS);
    expect(bare.kind).toBe('fields');
    expect(rowsOf(bare)).toEqual([]);
    expect(defaultsOf(bare).map(([name]) => name)).toEqual(['verb', 'timeout', 'retry_period']);
  });
});

const KAFKA_FRANZ = spec(
  'kafka_franz',
  'input',
  field('', 'object', 'scalar', {
    children: [
      field('seed_brokers', 'string', 'array'),
      field('sasl', 'object', 'array', {
        children: [field('mechanism', 'string'), field('username', 'string'), field('password', 'string')],
      }),
    ],
  })
);

describe('secrets', () => {
  test('masks literals, mixed references and secret collections in both inspector views', () => {
    const ref = '${secrets.API_KEY}';
    const component = {
      custom: {
        credentials: 'sensitive',
        token: `prefix${ref}`,
        password: 123_456,
        api_key: ['hidden'],
        client_secret: ref,
        nested: [{ password: 'literal' }],
      },
    };
    const schema = spec(
      'custom',
      'output',
      field('', 'object', 'scalar', { children: [field('credentials', 'string', 'scalar', { secret: true })] })
    );
    for (const text of [
      componentConfigYaml(component, 'custom', schema),
      JSON.stringify(componentConfigView(component, 'custom', schema)),
    ]) {
      expect(text).toContain(ref);
      expect(text).not.toMatch(/sensitive|prefix|123456|hidden|literal/);
    }
  });

  test('masks the secrets in a list of objects, and by name in keys the schema lacks', () => {
    const rows = rowsOf(
      componentConfigView(
        {
          kafka_franz: {
            sasl: [{ mechanism: 'PLAIN', username: 'u', password: 'hunter2' }],
            client_secret: 'abc',
            extra: { api_key: 'k3y', region: 'eu', nested: [{ token: 't0k' }] },
          },
        },
        'kafka_franz',
        KAFKA_FRANZ
      )
    );
    expect(rows.map((r) => r.value)).toEqual([
      { kind: 'yaml', text: '- mechanism: PLAIN\n  username: u\n  password: ••••••••' },
      { kind: 'secret', text: '••••••••' },
      { kind: 'yaml', text: 'api_key: ••••••••\nregion: eu\nnested:\n  - token: ••••••••' },
    ]);
  });

  test('masks secrets by name in a component missing from the schema', () => {
    const rows = rowsOf(componentConfigView({ custom: { url: 'http://a', password: 'hunter2' } }, 'custom'));
    expect(rows.map((r) => r.value.kind)).toEqual(['text', 'secret']);
  });
});

describe('fieldHint', () => {
  test('prefers the short description, else the first paragraph of the long one', () => {
    expect(fieldHint(field('a', 'string', 'scalar', { shortDescription: ' Short. ' }))).toBe('Short.');
    expect(fieldHint(field('a', 'string', 'scalar', { description: 'The `url` to hit.\n\nMore detail here.' }))).toBe(
      'The url to hit.'
    );
    expect(fieldHint(field('a', 'string', 'scalar', { description: 'y'.repeat(300) }))?.length).toBe(220);
    expect(fieldHint(field('a', 'string'))).toBeUndefined();
  });
});

describe('secretDisplay', () => {
  test('masks literals and shows references as written', () => {
    expect(secretDisplay('hunter2')).toBe('••••••••');
    expect(secretDisplay('${secrets.API_KEY}')).toBe('${secrets.API_KEY}');
  });
});
