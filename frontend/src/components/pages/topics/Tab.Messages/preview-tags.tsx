import React from 'react';

import type { PreviewTagV2 } from '../../../../state/ui';
import { toSafeString } from '../../../../utils/display-utils';
import { IsDev } from '../../../../utils/env';
import { type CollectedProperty, collectElements2 } from '../../../../utils/utils';

type TagMatch = { prop: CollectedProperty; tag: PreviewTagV2; fullPath: string };

function findTagMatches(targetObject: Record<string, unknown>, tag: PreviewTagV2, caseSensitive: boolean): TagMatch[] {
  if (tag.pattern.length === 0) {
    return [];
  }

  const searchPath = parseJsonPath(tag.pattern.trim());
  if (searchPath === null || typeof searchPath === 'string') {
    return []; // todo: show error to user
  }

  const foundProperties = collectElements2(targetObject, searchPath, (pathElement, propertyName) => {
    // We'll never get called for '*' or '**' patterns
    // So we can be sure that the pattern is not just '*'
    const segmentRegex = caseSensitive ? wildcardToRegex(pathElement) : new RegExp(wildcardToRegex(pathElement), 'i');
    return segmentRegex.test(propertyName);
  });

  return foundProperties.map((p) => ({ tag, prop: p, fullPath: p.path.join('.') }));
}

// order results by the tag they were created from, and then their path
function compareTagMatches(tags: PreviewTagV2[]) {
  return (a: TagMatch, b: TagMatch) => {
    if (a.tag !== b.tag) {
      const indexA = tags.indexOf(a.tag);
      const indexB = tags.indexOf(b.tag);
      return indexA - indexB;
    }

    // first sort by path length
    const pathLengthDiff = a.prop.path.length - b.prop.path.length;
    if (pathLengthDiff !== 0) {
      return pathLengthDiff;
    }

    // then alphabetically
    return a.fullPath.localeCompare(
      b.fullPath,
      undefined, // no locales
      {
        numeric: true,
        ignorePunctuation: false,
        sensitivity: 'base',
      }
    );
  };
}

export function getPreviewTags(
  targetObject: Record<string, unknown>,
  tags: PreviewTagV2[],
  caseSensitive: boolean
): React.ReactNode[] {
  const results = tags.flatMap((t) => findTagMatches(targetObject, t, caseSensitive));
  results.sort(compareTagMatches(tags));

  // found some properties, create JSX for them. A `**` pattern can reach one path twice, so only
  // a repeat of the same tag and path gets a counter; the other chips keep their keys.
  const seen = new Map<string, number>();
  return results.map((r) => {
    const tag = r.tag;
    const displayName = tag.customName && tag.customName.length > 0 ? tag.customName : r.fullPath;
    const id = `${tag.id}-${r.fullPath}`;
    const repeat = seen.get(id) ?? 0;
    seen.set(id, repeat + 1);
    return (
      <span className="previewTag" key={repeat === 0 ? id : `${id}-${repeat}`}>
        <span className="path">{displayName}</span>
        <span>{toSafeString(r.prop.value)}</span>
      </span>
    );
  });
}

const splitChars = ["'", '"', '.'];
// Splits a given path into its path segments.
// Path segments are seperated by the dot-character.
// This function also supports quotes, so that the dot can still be used (the path segment just needs to be wrapped in quotes then).
// Returns:
// - String array when the path was parsed correctly
// - Single string as error reason why the path couldn't be parsed
function parseJsonPath(str: string): string[] | string {
  const segments = splitPathSegments(str);
  if (typeof segments === 'string') {
    return segments;
  }

  // '**' is supported anywhere in a path but must be a whole segment: `a.b.**.c` is valid,
  // `a.b**` and `a.**b` are not.

  for (const segment of segments) {
    if (segment !== '**' && segment.includes('**')) {
      return "path segment '**' must not have anything before or after it (except for dots of course)";
    }
  }

  return segments;
}

type PathStep = { next: number; segment?: string } | { error: string };

// Collect symbols until we find a dot, single-quote, or double-quote
function splitPathSegments(str: string): string[] | string {
  const result: string[] = [];

  let pos = 0;
  while (pos < str.length) {
    const step = readPathStep(str, pos);
    if ('error' in step) {
      return step.error;
    }
    if (step.segment) {
      result.push(step.segment);
    }
    pos = step.next;
  }

  return result;
}

function readPathStep(str: string, pos: number): PathStep {
  switch (str[pos]) {
    case "'":
    case '"':
      return readQuotedSegment(str, pos);
    case '.':
      return skipDot(str, pos);
    default:
      return readPlainSegment(str, pos);
  }
}

// A quote is opened
// Find the closing quote and collect everything in-between
function readQuotedSegment(str: string, pos: number): PathStep {
  const start = pos + 1; // start just after the quote
  const end = str.indexOf(str[pos], start); // and collect until the closing quote

  if (end === -1) {
    return { error: `missing closing quote, quote was opened at index ${start - 1}` };
  }

  // continue after the end of our string and the closing quote
  return { next: end + 1, segment: str.slice(start, end) };
}

// A dot, skip over it
function skipDot(str: string, pos: number): PathStep {
  if (pos === 0) {
    return { error: 'pattern cannot start with a dot' };
  }
  const next = pos + 1;
  if (next >= str.length) {
    return { error: 'pattern can not end with a dot' };
  }
  if (str[next] === '.') {
    return { error: 'pattern cannot contain more than one dot in a row' };
  }
  return { next };
}

// We're at a simple character, just collect everything until the next dot or quote
function readPlainSegment(str: string, pos: number): PathStep {
  const end = indexOfMany(str, splitChars, pos); // collect until dot or quote

  const segment = end >= 0 ? str.slice(pos, end) : str.slice(pos, str.length);

  return { next: end === -1 ? str.length : end, segment }; // continue after the end
}

function indexOfMany(str: string, matches: string[], position: number): number {
  const indices: number[] = matches.map((_) => -1);
  // for every string we want to find, record the index of its first occurance
  for (let i = 0; i < matches.length; i++) {
    indices[i] = str.indexOf(matches[i], position);
  }

  // find the first match (smallest value in our results)
  // but skip over -1, because that means the string didn't contain that match
  let smallest = -1;
  for (const i of indices) {
    if (smallest === -1 || i < smallest) {
      smallest = i;
    }
  }

  return smallest;
}

if (IsDev) {
  const tests = [
    // simple case
    { input: 'abc', output: ['abc'] },

    // single quotes, double quotes
    { input: '"xx"."yy"', output: ['xx', 'yy'] },
    { input: "'xx'.'yy'", output: ['xx', 'yy'] },
    { input: '".".\'.\'', output: ['.', '.'] },

    // keys with split-characters inside them
    { input: '"\'a.\'b".asdf', output: ["'a.'b", 'asdf'] },
    { input: '"x.y.z".firstName', output: ['x.y.z', 'firstName'] },
    { input: 'a.".b"', output: ['a', '.b'] },
    { input: "a.'.b'", output: ['a', '.b'] },
    { input: 'a.\'""".b"\'', output: ['a', '""".b"'] },
    { input: 'a.\'""".b\'', output: ['a', '""".b'] },

    // empty
    { input: '', output: [] },
    { input: "''", output: [] },
    { input: '""', output: [] },

    // invalid inputs
    // missing closing quotes
    { input: '"', output: null },
    { input: '."', output: null },
    { input: '".', output: null },
    { input: "'", output: null },
    { input: ".'", output: null },
    { input: "'.", output: null },

    // dots at the wrong location
    { input: '.', output: null },
    { input: "'a'.", output: null },
    { input: '.a', output: null },
    { input: ".'a'", output: null },
    { input: 'a..b', output: null },
  ];

  for (const test of tests) {
    const expected = test.output;
    let result = parseJsonPath(test.input);

    if (typeof result === 'string') {
      result = null as unknown as string[]; // string means error message
    }

    if (result === null && expected === null) {
      continue;
    }

    let hasError = false;
    if (result === null && expected !== null) {
      hasError = true; // didn't match when it should have
    }
    if (result !== null && expected === null) {
      hasError = true; // matched something we don't want
    }

    if (!hasError && result && expected) {
      if (result.length !== expected.length) {
        hasError = true; // wrong length
      }

      for (let i = 0; i < result.length && !hasError; i++) {
        if (result[i] !== expected[i]) {
          hasError = true; // wrong array entry
        }
      }
    }

    if (hasError) {
      throw new Error(
        `Error in parseJsonPath test:\nTest: ${JSON.stringify(test)}\nActual Result: ${JSON.stringify(result)}`
      );
    }
  }
}

function wildcardToRegex(pattern: string): RegExp {
  const components = pattern.split('*'); // split by '*' symbol
  const escapedComponents = components.map(regexEscape); // ensure the components don't contain regex special characters
  const joined = escapedComponents.join('.*'); // join components, adding back the wildcard
  return new RegExp(`^${joined}$`);
}

function regexEscape(regexPattern: string): string {
  return regexPattern.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
}
