import { ALL_CONTEXT_ID, CONTEXT_PREFIX_RE, DEFAULT_CONTEXT_ID } from './schema-context-utils';
import type { SchemaRegistrySubject } from '../../../state/rest-interfaces';

// Subjects in the selected context. "All", or a registry without context
// support, keeps every subject.
export function subjectsInContext<T extends SchemaRegistrySubject>(
  subjects: T[],
  contextsSupported: boolean,
  selectedContext: string
): T[] {
  if (!contextsSupported || selectedContext === ALL_CONTEXT_ID) {
    return subjects;
  }
  if (selectedContext === DEFAULT_CONTEXT_ID) {
    return subjects.filter((s) => !CONTEXT_PREFIX_RE.test(s.name));
  }
  const prefix = `:${selectedContext}:`;
  return subjects.filter((s) => s.name.startsWith(prefix));
}

// Find by regex or string matching
function subjectsMatchingName<T extends SchemaRegistrySubject>(subjects: T[], searchQuery: string): T[] {
  try {
    const quickSearchRegExp = new RegExp(searchQuery, 'i');
    return subjects.filter((subject) => Boolean(subject.name.match(quickSearchRegExp)));
  } catch {
    const searchLower = searchQuery.toLowerCase();
    return subjects.filter((subject) => subject.name.toLowerCase().includes(searchLower));
  }
}

const SCHEMA_GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The schema ID that a search query stands for, or null.
export function schemaIdFromSearch(searchQuery: string): number | null {
  const trimmed = searchQuery.trim();
  const asNumber = Number(trimmed);
  return trimmed.length > 0 && !Number.isNaN(asNumber) ? asNumber : null;
}

// The schema GUID that a search query stands for, in lowercase, or null.
export function schemaGuidFromSearch(searchQuery: string): string | null {
  const trimmed = searchQuery.trim();
  return SCHEMA_GUID_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

// The context to list subjects from. A schema GUID is the same in every
// context, so a GUID search lists all contexts.
export function listContextForSearch(searchQuery: string, selectedContext: string): string {
  return schemaGuidFromSearch(searchQuery) === null ? selectedContext : ALL_CONTEXT_ID;
}

// The search box matches a number as a schema ID and a GUID as a schema GUID
// (the subjects that use that schema). A GUID and anything else also match
// subject names.
export function subjectsMatchingSearch<T extends SchemaRegistrySubject>(
  subjects: T[],
  searchQuery: string,
  schemaUsages: { subject: string }[] | undefined
): T[] {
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
