import { ALL_CONTEXT_ID, DEFAULT_CONTEXT_ID } from './schema-context-utils';
import {
  listContextForSearch,
  schemaGuidFromSearch,
  schemaIdFromSearch,
  subjectsInContext,
  subjectsMatchingSearch,
} from './schema-list-filters';
import { describe, expect, test } from 'bun:test';

const SUBJECTS = [
  { name: 'orders-value', isSoftDeleted: false },
  { name: ':.staging:orders-value', isSoftDeleted: false },
  { name: ':.staging:cars-value', isSoftDeleted: true },
  { name: ':.prod:cars-value', isSoftDeleted: false },
];

const names = (subjects: { name: string }[]) => subjects.map((s) => s.name);

const GUID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';

describe('subjectsInContext', () => {
  test('keeps every subject for "All" or without context support', () => {
    expect(subjectsInContext(SUBJECTS, true, ALL_CONTEXT_ID)).toEqual(SUBJECTS);
    expect(subjectsInContext(SUBJECTS, false, '.staging')).toEqual(SUBJECTS);
  });

  test('keeps unprefixed subjects for the default context', () => {
    expect(names(subjectsInContext(SUBJECTS, true, DEFAULT_CONTEXT_ID))).toEqual(['orders-value']);
  });

  test('keeps subjects prefixed with a named context', () => {
    expect(names(subjectsInContext(SUBJECTS, true, '.staging'))).toEqual([
      ':.staging:orders-value',
      ':.staging:cars-value',
    ]);
  });
});

describe('listContextForSearch', () => {
  test('keeps the selected context for a name or schema ID search', () => {
    expect(listContextForSearch('', '.staging')).toBe('.staging');
    expect(listContextForSearch('orders', DEFAULT_CONTEXT_ID)).toBe(DEFAULT_CONTEXT_ID);
    expect(listContextForSearch('7', '.staging')).toBe('.staging');
  });

  test('lists all contexts for a schema GUID search', () => {
    expect(listContextForSearch(GUID, DEFAULT_CONTEXT_ID)).toBe(ALL_CONTEXT_ID);
    expect(listContextForSearch(` ${GUID.toUpperCase()} `, '.staging')).toBe(ALL_CONTEXT_ID);
  });

  test('finds a GUID match in another context than the selected one', () => {
    const listContext = listContextForSearch(GUID, DEFAULT_CONTEXT_ID);
    const listed = subjectsInContext(SUBJECTS, true, listContext);
    expect(names(subjectsMatchingSearch(listed, GUID, [{ subject: ':.prod:cars-value' }]))).toEqual([
      ':.prod:cars-value',
    ]);
  });
});

describe('subjectsMatchingSearch', () => {
  test('keeps every subject without a query', () => {
    expect(subjectsMatchingSearch(SUBJECTS, '', undefined)).toEqual(SUBJECTS);
  });

  test('matches names by case-insensitive regex', () => {
    expect(names(subjectsMatchingSearch(SUBJECTS, '^:\\.PROD', undefined))).toEqual([':.prod:cars-value']);
  });

  test('matches an emoji as one character in a subject name regex', () => {
    const subjects = [
      { name: 'events-🦊', isSoftDeleted: false },
      { name: 'events-ab', isSoftDeleted: false },
    ];

    expect(names(subjectsMatchingSearch(subjects, '^events-.$', undefined))).toEqual(['events-🦊']);
  });

  test('falls back to a substring match when the query is not a valid regex', () => {
    expect(names(subjectsMatchingSearch([{ name: 'a(b', isSoftDeleted: false }], 'a(', undefined))).toEqual(['a(b']);
  });

  test('matches a numeric query against the subjects using that schema ID', () => {
    const usages = [{ subject: ':.prod:cars-value' }];

    expect(names(subjectsMatchingSearch(SUBJECTS, ' 42 ', usages))).toEqual([':.prod:cars-value']);
    expect(subjectsMatchingSearch(SUBJECTS, '42', undefined)).toEqual([]);
  });

  test('matches a GUID query against the subjects using that schema', () => {
    const usages = [{ subject: 'orders-value' }, { subject: ':.staging:orders-value' }];

    expect(names(subjectsMatchingSearch(SUBJECTS, ` ${GUID.toUpperCase()} `, usages))).toEqual([
      'orders-value',
      ':.staging:orders-value',
    ]);
    expect(subjectsMatchingSearch(SUBJECTS, GUID, undefined)).toEqual([]);
  });

  test('matches a GUID query against subject names too', () => {
    const listed = [...SUBJECTS, { name: `events-${GUID}-value`, isSoftDeleted: false }];

    expect(names(subjectsMatchingSearch(listed, ` ${GUID} `, undefined))).toEqual([`events-${GUID}-value`]);
    expect(names(subjectsMatchingSearch(listed, GUID, [{ subject: 'orders-value' }]))).toEqual([
      'orders-value',
      `events-${GUID}-value`,
    ]);
  });
});

describe('schemaIdFromSearch', () => {
  test('reads a number as a schema ID', () => {
    expect(schemaIdFromSearch('42')).toBe(42);
    expect(schemaIdFromSearch(' 7 ')).toBe(7);
  });

  test('reads no schema ID from other queries', () => {
    expect(schemaIdFromSearch('')).toBeNull();
    expect(schemaIdFromSearch('   ')).toBeNull();
    expect(schemaIdFromSearch('orders-value')).toBeNull();
    expect(schemaIdFromSearch(GUID)).toBeNull();
  });
});

describe('schemaGuidFromSearch', () => {
  test('reads a GUID in lowercase', () => {
    expect(schemaGuidFromSearch(GUID)).toBe(GUID);
    expect(schemaGuidFromSearch(` ${GUID.toUpperCase()} `)).toBe(GUID);
  });

  test('reads no GUID from other queries', () => {
    expect(schemaGuidFromSearch('')).toBeNull();
    expect(schemaGuidFromSearch('42')).toBeNull();
    expect(schemaGuidFromSearch('orders-value')).toBeNull();
    expect(schemaGuidFromSearch(GUID.slice(0, -1))).toBeNull();
    expect(schemaGuidFromSearch(GUID.replaceAll('-', ''))).toBeNull();
    expect(schemaGuidFromSearch(`${GUID}-value`)).toBeNull();
  });
});
