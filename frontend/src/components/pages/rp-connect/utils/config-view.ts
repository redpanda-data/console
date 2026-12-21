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

import { stringify as yamlStringify } from 'yaml';

import { asciidocToMarkdown, markdownToPlainText } from './asciidoc';
import { isComponentField, isSecretField, isSecretReference } from './schema';
import type { ConnectComponentSpec, RawFieldSpec } from '../types/schema';

/** How one configured value reads. */
export type ConfigValue =
  | { kind: 'text'; text: string; block: boolean }
  /** Masked unless it is a `${…}` reference. */
  | { kind: 'secret'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'group'; rows: ConfigRow[]; defaults: ConfigDefault[] }
  | { kind: 'yaml'; text: string }
  /** Components held in it, counted; their own config is theirs. */
  | { kind: 'nested'; count: number; noun: string };

/** A configured key: its name as written, a plain-text hint from the schema, and its value. */
export type ConfigRow = { key: string; name: string; hint?: string; value: ConfigValue };

/** A field left out, with the default it runs with; `advanced` as the schema marks it. */
export type ConfigDefault = ConfigRow & { advanced: boolean };

/** A component's configuration as the read-only inspector shows it. */
export type ConfigView =
  | { kind: 'fields'; rows: ConfigRow[]; defaults: ConfigDefault[] }
  | { kind: 'value'; value: ConfigValue }
  | { kind: 'empty' };

// Strings past this length, or with a line break, read as a code block.
const INLINE_TEXT_MAX = 64;
const HINT_MAX = 220;
const PARAGRAPH_BREAK = /\n\s*\n/;

type Scalar = string | number | boolean | null;

const isScalar = (value: unknown): value is Scalar =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Shortest useful help: the plain short description, else the long one's first paragraph, capped.
export function fieldHint(field: RawFieldSpec): string | undefined {
  const short = field.shortDescription?.trim();
  if (short) {
    return short;
  }
  const [first = ''] = asciidocToMarkdown(field.description ?? '').split(PARAGRAPH_BREAK);
  const text = markdownToPlainText(first);
  if (!text) {
    return;
  }
  return text.length > HINT_MAX ? `${text.slice(0, HINT_MAX - 1).trimEnd()}…` : text;
}

/** What a secret shows: a `${…}` reference as written, a literal masked. */
export const secretDisplay = (text: string): string => (isSecretReference(text) ? text : '••••••••');

// A key with no schema field, so only its name can mark it a secret.
const untypedField = (name: string): RawFieldSpec => ({ name, type: 'string', kind: 'scalar' }) as RawFieldSpec;

// `value` with every secret string masked, found by schema field or, without one, by name.
function maskSecrets(value: unknown, fields: RawFieldSpec[] = []): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => maskSecrets(item, fields));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const byName = new Map(fields.map((field) => [field.name, field]));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, maskField(item, byName.get(key) ?? untypedField(key))])
  );
}

function maskField(value: unknown, field: RawFieldSpec): unknown {
  if (isSecretField(field)) {
    return secretDisplay(typeof value === 'string' ? value : '');
  }
  // Each of a map's values takes the field's children.
  if (field.kind === 'map' && isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        maskField(item, { ...untypedField(key), children: field.children }),
      ])
    );
  }
  return maskSecrets(value, field.children);
}

// A field that is a component, or a list or map of entries that each hold one (cases, branches).
function holdsComponents(field: RawFieldSpec): boolean {
  if (isComponentField(field)) {
    return true;
  }
  const entries = field.kind === 'array' || field.kind === 'map';
  return entries && (field.children ?? []).some(isComponentField);
}

const countOf = (value: unknown): number => {
  if (Array.isArray(value)) {
    return value.length;
  }
  if (isPlainObject(value)) {
    return Object.keys(value).length;
  }
  return value === null || value === undefined ? 0 : 1;
};

const SINGULAR_ES = /(ch|sh|ss|x)es$/;
const ES_SUFFIX = /es$/;
const S_SUFFIX = /s$/;

// What the entries are: a component field's type, `cases` for entries with a `check`, else the key.
function pluralNoun(field: RawFieldSpec): string {
  if (isComponentField(field)) {
    return `${field.type}s`;
  }
  return (field.children ?? []).some((child) => child.name === 'check') ? 'cases' : field.name;
}

// `processors` → `processor`, `branches` → `branch`.
function nounOf(field: RawFieldSpec, count: number): string {
  const plural = pluralNoun(field);
  if (count !== 1) {
    return plural;
  }
  return SINGULAR_ES.test(plural) ? plural.replace(ES_SUFFIX, '') : plural.replace(S_SUFFIX, '');
}

function scalarValue(value: Scalar): ConfigValue {
  if (typeof value !== 'string') {
    return { kind: 'text', text: String(value), block: false };
  }
  const text = value.trimEnd();
  return { kind: 'text', text, block: text.includes('\n') || text.length > INLINE_TEXT_MAX };
}

// A list of scalars, or of scalar lists (a workflow's `order` tiers), one item per line.
function listItems(value: unknown[]): string[] | undefined {
  const items = value.map((item) => {
    if (isScalar(item)) {
      return String(item);
    }
    return Array.isArray(item) && item.every(isScalar) ? item.map(String).join(', ') : undefined;
  });
  return items.every((item) => item !== undefined) ? (items as string[]) : undefined;
}

function nestedValue(value: unknown, field: RawFieldSpec): ConfigValue {
  const count = countOf(value);
  return { kind: 'nested', count, noun: nounOf(field, count) };
}

function configValue(value: unknown, field: RawFieldSpec): ConfigValue {
  if (holdsComponents(field)) {
    return nestedValue(value, field);
  }
  if (isSecretField(field)) {
    return { kind: 'secret', text: secretDisplay(typeof value === 'string' ? value : '') };
  }
  if (isScalar(value)) {
    return scalarValue(value);
  }
  return collectionValue(value, field);
}

function collectionValue(value: unknown, field: RawFieldSpec): ConfigValue {
  const items = Array.isArray(value) ? listItems(value) : undefined;
  if (items) {
    return { kind: 'list', items };
  }
  if (isPlainObject(value) && Object.keys(value).length > 0 && field.children?.length && field.kind !== 'map') {
    return { kind: 'group', rows: rowsOf(value, field.children), defaults: defaultsOf(value, field.children) };
  }
  return { kind: 'yaml', text: yamlStringify(maskField(value, field)).trimEnd() };
}

function rowOf(key: string, value: unknown, field?: RawFieldSpec): ConfigRow {
  return {
    key,
    name: key,
    hint: field ? fieldHint(field) : undefined,
    value: configValue(value, field ?? untypedField(key)),
  };
}

// In the order written, each matched to its schema field when there is one.
function rowsOf(config: Record<string, unknown>, fields: RawFieldSpec[]): ConfigRow[] {
  const byName = new Map(fields.map((field) => [field.name, field]));
  return Object.entries(config)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => rowOf(key, value, byName.get(key)));
}

// Only string defaults reach the frontend (the API drops the rest), and an empty one says nothing.
const knownDefault = (field: RawFieldSpec): string | undefined =>
  field.kind === 'scalar' && field.type === 'string' && !field.deprecated && field.defaultValue
    ? field.defaultValue
    : undefined;

// The schema's fields `config` leaves out that have a default worth showing, in schema order.
function defaultsOf(config: Record<string, unknown>, fields: RawFieldSpec[]): ConfigDefault[] {
  return fields.flatMap((field) => {
    const value = Object.hasOwn(config, field.name) ? undefined : knownDefault(field);
    return value === undefined ? [] : [{ ...rowOf(field.name, value, field), advanced: Boolean(field.advanced) }];
  });
}

// Keys beside the component's own (an input's or output's `processors`).
const SIBLING_FIELDS: Record<string, RawFieldSpec> = {
  processors: { name: 'processors', type: 'processor', kind: 'array' } as RawFieldSpec,
};

function siblingRows(component: Record<string, unknown>, componentName: string): ConfigRow[] {
  return Object.entries(component).flatMap(([key, value]) =>
    key === componentName || key === 'label' || value === undefined ? [] : [rowOf(key, value, SIBLING_FIELDS[key])]
  );
}

// The component's own value: an object of fields, a list (fallback, try), or a scalar (mapping).
function ownRows(inner: unknown, componentName: string, root?: RawFieldSpec): ConfigRow[] {
  if (isPlainObject(inner)) {
    return rowsOf(inner, root?.children ?? []);
  }
  if (inner === null || inner === undefined) {
    return [];
  }
  return [rowOf(componentName, inner, root ? { ...root, name: componentName } : undefined)];
}

/** Apply the same masking to the inspector's YAML and field views. */
export function componentConfigYaml(
  component: Record<string, unknown>,
  componentName: string,
  spec?: ConnectComponentSpec
): string {
  const fields = spec?.config ? [{ ...spec.config, name: componentName }] : [];
  return yamlStringify(maskSecrets(component, fields)).trimEnd();
}

/** The read-only view of `component` (`{ label?, [componentName]: config, … }`). */
export function componentConfigView(
  component: Record<string, unknown>,
  componentName: string,
  spec?: ConnectComponentSpec
): ConfigView {
  const inner = component[componentName];
  const siblings = siblingRows(component, componentName);
  // A bare value (a mapping, a resource name, a list of outputs) reads best on its own.
  if (siblings.length === 0 && ((isScalar(inner) && inner !== null) || Array.isArray(inner))) {
    const [{ value }] = ownRows(inner, componentName, spec?.config);
    // A bare string is code (a mapping), but for a `resource:`, which names one.
    return {
      kind: 'value',
      value: value.kind === 'text' && componentName !== 'resource' ? { ...value, block: true } : value,
    };
  }
  const rows = [...ownRows(inner, componentName, spec?.config), ...siblings];
  const defaults =
    isPlainObject(inner) || inner === null || inner === undefined
      ? defaultsOf(isPlainObject(inner) ? inner : {}, spec?.config?.children ?? [])
      : [];
  return rows.length > 0 || defaults.length > 0 ? { kind: 'fields', rows, defaults } : { kind: 'empty' };
}
