/**
 * Copyright 2025 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { isObject } from 'utils/type-guards';
import 'components/legacy-layout.css';
import {
  DragDropContext,
  Draggable,
  type DraggableProvided,
  Droppable,
  type DropResult,
  type ResponderProvided,
} from '@hello-pangea/dnd';
import { arrayMoveMutable } from 'array-move';
import { CloseIcon, MenuIcon, SettingsIcon } from 'components/icons';
import { Button } from 'components/redpanda-ui/components/button';
import { Checkbox } from 'components/redpanda-ui/components/checkbox';
import { Input } from 'components/redpanda-ui/components/input';
import { Label as CheckboxLabel } from 'components/redpanda-ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from 'components/redpanda-ui/components/popover';
import React from 'react';
import { reportActionError } from 'utils/toast.utils';

import { PatternHelpDrawer } from './preview-settings/pattern-help-drawer';
import { usePreviewDisplayMode } from '../../../../hooks/use-preview-display-mode';
import { usePreviewMultiResultMode } from '../../../../hooks/use-preview-multi-result-mode';
import { usePreviewTagsCaseSensitive } from '../../../../hooks/use-preview-tags-case-sensitive';
import type { TopicMessage } from '../../../../state/rest-interfaces';
import type { PreviewTagV2 } from '../../../../state/ui';
import { useTopicSettingsStore } from '../../../../stores/topic-settings-store';
import { arrayDistinct } from '../../../../utils/array-utils';
import { IsDev } from '../../../../utils/env';
import { isNonEmptyString } from '../../../../utils/string-utils';
import { Label, OptionGroup, toSafeString } from '../../../../utils/tsx-utils';
import { isPresent } from '../../../../utils/type-guards';
import { type CollectedProperty, collectElements2, getAllMessageKeys, randomId } from '../../../../utils/utils';
import { SingleSelect } from '../../../misc/select';

function getFreeId(tags: PreviewTagV2[]): string {
  const usedIds = new Set(tags.map((tag) => tag.id));
  let i = 1;
  while (usedIds.has(String(i))) {
    i += 1;
  }
  return String(i);
}

// add ids to elements that don't have any
function assignFreeIds(tags: PreviewTagV2[]) {
  const filteredTags = tags.filter((t) => t.id);
  for (const tag of filteredTags) {
    tag.id = getFreeId(tags);
  }
}

export const PreviewSettings = ({ messages, topicName }: { messages: TopicMessage[]; topicName: string }) => {
  const [caseSensitive, setCaseSensitive] = usePreviewTagsCaseSensitive(topicName);
  const [multiResultMode, setMultiResultMode] = usePreviewMultiResultMode(topicName);
  const [displayMode, setDisplayMode] = usePreviewDisplayMode(topicName);
  const { setPreviewTags: setStoredPreviewTags, perTopicSettings } = useTopicSettingsStore();
  const currentKeys = arrayDistinct(getAllMessageKeys(messages).map((p) => p.propertyName));
  // Access perTopicSettings to trigger re-render when it changes
  const tags = perTopicSettings.find((t) => t.topicName === topicName)?.previewTags ?? [];

  assignFreeIds(tags);

  const onDragEnd = (result: DropResult, _provided: ResponderProvided) => {
    if (!result.destination) {
      return;
    }
    const newTags = [...tags];
    arrayMoveMutable(newTags, result.source.index, result.destination.index);
    setStoredPreviewTags(topicName, newTags);
  };

  const content = (
    <>
      <div>
        <span>
          When viewing large messages we're often only interested in a few specific fields. Add <PatternHelpDrawer /> to
          this list to show found values as previews.
        </span>
      </div>

      <div className="previewTagsList">
        <DragDropContext onDragEnd={onDragEnd}>
          <Droppable droppableId="droppable">
            {(droppableProvided, _droppableSnapshot) => (
              <div className="flex flex-col" ref={droppableProvided.innerRef}>
                {tags.map((tag, index) => (
                  <Draggable draggableId={tag.id} index={index} key={tag.id}>
                    {(draggableProvided, _draggableSnapshot) => (
                      <div ref={draggableProvided.innerRef} {...draggableProvided.draggableProps}>
                        <PreviewTagSettings
                          allCurrentKeys={currentKeys}
                          draggableProvided={draggableProvided}
                          index={index}
                          onRemove={() => {
                            const newTags = tags.filter((t) => t.id !== tag.id);
                            setStoredPreviewTags(topicName, newTags);
                          }}
                          tag={tag}
                          topicName={topicName}
                        />
                      </div>
                    )}
                  </Draggable>
                ))}
                {droppableProvided.placeholder}
                <Button
                  onClick={() => {
                    const newTag: PreviewTagV2 = {
                      id: getFreeId(tags),
                      isActive: true,
                      pattern: '',
                      searchInMessageHeaders: false,
                      searchInMessageKey: false,
                      searchInMessageValue: true,
                    };
                    const newTags = [...tags, newTag];
                    setStoredPreviewTags(topicName, newTags);
                  }}
                  variant="outline"
                >
                  Add entry...
                </Button>
              </div>
            )}
          </Droppable>
        </DragDropContext>
      </div>

      <div className="mt-[1em]">
        <h3 className="console-preview-checkbox">Settings</h3>
        <div className="previewTagsSettings">
          <OptionGroup<'caseSensitive' | 'ignoreCase'>
            label="Matching"
            onChange={(e) => {
              setCaseSensitive(e).catch(reportActionError);
            }}
            options={{ 'Ignore Case': 'ignoreCase', 'Case Sensitive': 'caseSensitive' }}
            value={caseSensitive}
          />
          <OptionGroup<'showOnlyFirst' | 'showAll'>
            label="Multiple Results"
            onChange={(e) => {
              setMultiResultMode(e).catch(reportActionError);
            }}
            options={{ 'First result': 'showOnlyFirst', 'Show All': 'showAll' }}
            value={multiResultMode}
          />

          <OptionGroup<'single' | 'wrap' | 'rows'>
            label="Wrapping"
            onChange={(e) => {
              setDisplayMode(e).catch(reportActionError);
            }}
            options={{ 'Single Line': 'single', Wrap: 'wrap', Rows: 'rows' }}
            value={displayMode}
          />
        </div>
      </div>
    </>
  );

  return <div>{content}</div>;
};

/*
todo:
- mark patterns red when they are invalid
- better auto-complete: get suggestions from current pattern (except for last segment)
-
 */
const PreviewTagSettings = ({
  tag,
  onRemove,
  allCurrentKeys,
  draggableProvided,
  topicName,
}: {
  tag: PreviewTagV2;
  index: number;
  onRemove: () => void;
  allCurrentKeys: string[];
  draggableProvided: DraggableProvided;
  topicName: string;
}) => {
  const { getPreviewTags: getStoredTags, setPreviewTags: setStoredTags } = useTopicSettingsStore();

  const updateTag = (updates: Partial<PreviewTagV2>) => {
    const allTags = getStoredTags(topicName);
    const newTags = allTags.map((t) => (t.id === tag.id ? { ...t, ...updates } : t));
    setStoredTags(topicName, newTags);
  };

  return (
    <div className="mb-1.5 flex place-items-center gap-1 rounded-sm p-1">
      {/* Move Handle */}
      <span className="moveHandle" {...draggableProvided.dragHandleProps}>
        <MenuIcon />
      </span>

      {/* Enabled */}
      <Checkbox
        aria-label={`Enable pattern ${tag.pattern || tag.id}`}
        checked={tag.isActive}
        onCheckedChange={(checked) => updateTag({ isActive: checked === true })}
      />

      {/* Settings */}
      <Popover>
        <PopoverTrigger
          render={
            <span className="inlineButton">
              <SettingsIcon />
            </span>
          }
        />
        {/* PopoverContent is a fixed w-72, so the width is set here to fit the content. */}
        <PopoverContent align="start" className="w-auto" side="bottom">
          <div className="flex flex-col gap-1">
            <Label className="mb-[.5em]" text="Display Name">
              <Input
                autoComplete={randomId()}
                onChange={(e) => updateTag({ customName: e.target.value })}
                placeholder="Enter a display name..."
                size="sm"
                spellCheck={false}
                value={tag.customName}
              />
            </Label>

            {/* The Registry Checkbox does not wire a child label. */}
            <span className="flex items-center gap-2">
              <Checkbox
                checked={tag.searchInMessageKey}
                id={`search-key-${tag.id}`}
                onCheckedChange={(checked) => updateTag({ searchInMessageKey: checked === true })}
              />
              <CheckboxLabel className="cursor-pointer" htmlFor={`search-key-${tag.id}`}>
                Search in message key
              </CheckboxLabel>
            </span>
            <span className="flex items-center gap-2">
              <Checkbox
                checked={tag.searchInMessageValue}
                id={`search-value-${tag.id}`}
                onCheckedChange={(checked) => updateTag({ searchInMessageValue: checked === true })}
              />
              <CheckboxLabel className="cursor-pointer" htmlFor={`search-value-${tag.id}`}>
                Search in message value
              </CheckboxLabel>
            </span>
          </div>
        </PopoverContent>
      </Popover>

      <div className="w-full">
        <SingleSelect<string>
          creatable
          onChange={(value) => updateTag({ pattern: value })}
          onCreate={(value) => value}
          options={allCurrentKeys.map((t) => ({ label: t, value: t }))}
          placeholder="Pattern..."
          value={tag.pattern}
        />
      </div>

      {/* Remove */}
      <Button className="inlineButton" onClick={onRemove} type="button" variant="unstyled">
        <CloseIcon />
      </Button>
    </div>
  );
};

/*
todo:
- support regex patterns as path elements
    - `data./pattern/.email`
    - in order to match `/pattern/` our 'parseJsonPath' must support escaping forward slashes: "\/"

*/
type TagMatch = {
  prop: CollectedProperty;
  tag: PreviewTagV2;
  fullPath: string;
};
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

export function getPreviewTags(targetObject: unknown, tags: PreviewTagV2[], caseSensitive: boolean): React.ReactNode[] {
  if (!isObject(targetObject)) {
    return [];
  }
  const results = tags.flatMap((t) => findTagMatches(targetObject, t, caseSensitive));
  results.sort(compareTagMatches(tags));

  // found some properties, create JSX for them
  return results.map((r) => {
    const tag = r.tag;
    const displayName = isNonEmptyString(tag.customName) && tag.customName.length > 0 ? tag.customName : r.fullPath;
    return (
      <span className="previewTag" key={`${tag.id}-${r.fullPath}`}>
        <span className="previewTagPath">{displayName}</span>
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
type PathStep =
  | {
      next: number;
      segment?: string;
    }
  | {
      error: string;
    };
// Collect symbols until we find a dot, single-quote, or double-quote
function splitPathSegments(str: string): string[] | string {
  const result: string[] = [];

  let pos = 0;
  while (pos < str.length) {
    const step = readPathStep(str, pos);
    if ('error' in step) {
      return step.error;
    }
    if (isNonEmptyString(step.segment)) {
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
    const parsed = parseJsonPath(test.input);
    const result = typeof parsed === 'string' ? null : parsed;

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

    if (!hasError && isPresent(result) && expected) {
      if (result.length !== expected.length) {
        hasError = true; // wrong length
      }

      if (!hasError && result.some((value, index) => value !== expected[index])) {
        hasError = true; // wrong array entry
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
