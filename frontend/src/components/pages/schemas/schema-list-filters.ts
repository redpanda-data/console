import { compileSearchPattern } from 'utils/search-pattern';

import { ALL_CONTEXT_ID, CONTEXT_PREFIX_RE, DEFAULT_CONTEXT_ID } from './schema-context-utils';
import type { SchemaRegistrySubject } from '../../../state/rest-interfaces';

export function subjectsInContext<T extends SchemaRegistrySubject>(
  subjects: T[],
  contextsSupported: boolean,
  selectedContext: string
) {
  if (!contextsSupported || selectedContext === ALL_CONTEXT_ID) {
    return subjects;
  }
  if (selectedContext === DEFAULT_CONTEXT_ID) {
    return subjects.filter((s) => !CONTEXT_PREFIX_RE.test(s.name));
  }
  const prefix = `:${selectedContext}:`;
  return subjects.filter((s) => s.name.startsWith(prefix));
}

function subjectsMatchingName<T extends SchemaRegistrySubject>(subjects: T[], searchQuery: string) {
  try {
    const quickSearchRegExp = compileSearchPattern(searchQuery);
    return subjects.filter((subject) => Boolean(subject.name.match(quickSearchRegExp)));
  } catch {
    const searchLower = searchQuery.toLowerCase();
    return subjects.filter((subject) => subject.name.toLowerCase().includes(searchLower));
  }
}

const SCHEMA_GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function schemaIdFromSearch(searchQuery: string) {
  const trimmed = searchQuery.trim();
  const asNumber = Number(trimmed);
  return trimmed.length > 0 && !Number.isNaN(asNumber) ? asNumber : null;
}

export function schemaGuidFromSearch(searchQuery: string) {
  const trimmed = searchQuery.trim();
  return SCHEMA_GUID_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** GUIDs identify the same schema across contexts, so search all contexts for GUIDs. */
export function listContextForSearch(searchQuery: string, selectedContext: string) {
  return schemaGuidFromSearch(searchQuery) === null ? selectedContext : ALL_CONTEXT_ID;
}

/** Search schema usages by ID or GUID, and match subject names for non-numeric queries. */
export function subjectsMatchingSearch<T extends SchemaRegistrySubject>(
  subjects: T[],
  searchQuery: string,
  schemaUsages: { subject: string }[] | undefined
) {
  if (!searchQuery) {
    return subjects;
  }
  const isGuid = schemaGuidFromSearch(searchQuery) !== null;
  if (schemaIdFromSearch(searchQuery) === null && !isGuid) {
    return subjectsMatchingName(subjects, searchQuery);
  }
  const matchingSubjectNames = new Set(schemaUsages?.map((s) => s.subject) ?? []);
  const matchingByName = new Set(isGuid ? subjectsMatchingName(subjects, searchQuery.trim()) : []);
  return subjects.filter((subject) => matchingSubjectNames.has(subject.name) || matchingByName.has(subject));
}
