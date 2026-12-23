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

import { PatternHelpDrawer } from './preview-settings/pattern-help-drawer';
import { usePreviewDisplayMode } from '../../../../hooks/use-preview-display-mode';
import { usePreviewMultiResultMode } from '../../../../hooks/use-preview-multi-result-mode';
import { usePreviewTagsCaseSensitive } from '../../../../hooks/use-preview-tags-case-sensitive';
import type { TopicMessage } from '../../../../state/rest-interfaces';
import type { PreviewTagV2 } from '../../../../state/ui';
import { useTopicSettingsStore } from '../../../../stores/topic-settings-store';
import { Label, OptionGroup } from '../../../../utils/tsx-utils';
import { getAllMessageKeys, randomId } from '../../../../utils/utils';
import { SingleSelect } from '../../../misc/select';

function getFreeId(tags: PreviewTagV2[]): string {
  let i = 1;
  while (tags.any((t) => t.id === String(i))) {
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

  const currentKeys = getAllMessageKeys(messages)
    .map((p) => p.propertyName)
    .distinct();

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
              <div ref={droppableProvided.innerRef} style={{ display: 'flex', flexDirection: 'column' }}>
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

      <div style={{ marginTop: '1em' }}>
        <h3 style={{ marginBottom: '0.5em' }}>Settings</h3>
        <div className="previewTagsSettings">
          <OptionGroup<'caseSensitive' | 'ignoreCase'>
            label="Matching"
            onChange={(e) => setCaseSensitive(e)}
            options={{ 'Ignore Case': 'ignoreCase', 'Case Sensitive': 'caseSensitive' }}
            value={caseSensitive}
          />
          <OptionGroup<'showOnlyFirst' | 'showAll'>
            label="Multiple Results"
            onChange={(e) => setMultiResultMode(e)}
            options={{ 'First result': 'showOnlyFirst', 'Show All': 'showAll' }}
            value={multiResultMode}
          />

          <OptionGroup<'single' | 'wrap' | 'rows'>
            label="Wrapping"
            onChange={(e) => setDisplayMode(e)}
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
            <Label style={{ marginBottom: '.5em' }} text="Display Name">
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
          options={allCurrentKeys.map((t) => ({ label: t, value: t }))}
          placeholder="Pattern..."
          value={tag.pattern}
        />
      </div>

      {/* Remove */}
      <button className="inlineButton" onClick={onRemove} type="button">
        <CloseIcon />
      </button>
    </div>
  );
};

/*
todo:
- support regex patterns as path elements
    - `data./pattern/.email`
    - in order to match `/pattern/` our 'parseJsonPath' must support escaping forward slashes: "\/"

*/
