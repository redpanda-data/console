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

import { ElementTooltip } from 'components/misc/element-tooltip';
import { Button } from 'components/redpanda-ui/components/button';
import { Input } from 'components/redpanda-ui/components/input';
import { Label } from 'components/redpanda-ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from 'components/redpanda-ui/components/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'components/redpanda-ui/components/select';
import { Switch } from 'components/redpanda-ui/components/switch';
import { ToggleGroup, ToggleGroupItem } from 'components/redpanda-ui/components/toggle-group';
import { cn } from 'components/redpanda-ui/lib/utils';
import {
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  HashIcon,
  HistoryIcon,
  InfoIcon,
  RadioIcon,
  SkipBackIcon,
} from 'lucide-react';
import { useState } from 'react';

import { TonedIcon } from '../../../shared/toned-icon';
import { StartOffsetDateTimePicker } from '../../Tab.Messages/forms/start-offset-date-time-picker';
import { LIMIT_OPTIONS } from '../constants';
import type { ReadScopeMode } from '../types';

export const READ_SCOPE_META: Record<ReadScopeMode, { label: string; description: string; icon: typeof HistoryIcon }> =
  {
    newest: { label: 'Newest', description: 'The most recent messages', icon: HistoryIcon },
    oldest: { label: 'Oldest', description: 'From the beginning of the topic', icon: SkipBackIcon },
    offset: { label: 'Offset', description: 'Start from a specific offset', icon: HashIcon },
    timestamp: { label: 'Timestamp', description: 'Start from a point in time', icon: CalendarIcon },
  };

const SCOPE_MODES: ReadScopeMode[] = ['newest', 'oldest', 'offset', 'timestamp'];

/** Modes that support continuous (load-as-you-scroll) pagination. */
const supportsContinuous = (mode: ReadScopeMode) => mode === 'newest' || mode === 'oldest';

export type ReadScopePopoverProps = {
  topicName: string;
  mode: ReadScopeMode;
  onModeChange: (mode: ReadScopeMode) => void;
  customOffset: number;
  onCustomOffsetChange: (offset: number) => void;
  startTimestamp: number;
  onStartTimestampChange: (timestamp: number) => void;
  maxResults: number;
  onMaxResultsChange: (maxResults: number) => void;
  continuousMode: boolean;
  onContinuousModeChange: (enabled: boolean) => void;
  partitionId: number;
  onPartitionIdChange: (partitionId: number) => void;
  partitionCount: number;
  /** Live tail is a menu entry here ("or stream"); picking a start mode stops it. */
  liveTail: boolean;
  onLiveTailChange: (enabled: boolean) => void;
  onOpenDocs: () => void;
  /** Lets a caller (e.g. keyboard-nav gating) know when this popover is open. */
  onOpenChange?: (open: boolean) => void;
};

const ModeRow = ({ mode, selected, onSelect }: { mode: ReadScopeMode; selected: boolean; onSelect: () => void }) => {
  const meta = READ_SCOPE_META[mode];
  const Icon = meta.icon;
  return (
    <Button
      className={cn(
        // biome-ignore lint/nursery/noTailwindRestyledComponents: Registry unstyled variant owns this compound control's appearance.
        'flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left hover:bg-accent',
        selected &&
          // biome-ignore lint/nursery/noTailwindRestyledComponents: Registry unstyled variant owns this compound control's appearance.
          'bg-selected-wash'
      )}
      data-testid={`read-scope-mode-${mode}`}
      onClick={onSelect}
      type="button"
      variant="unstyled"
    >
      <TonedIcon className="mt-0.5 size-4 shrink-0" icon={Icon} tone="muted" />
      <span className="min-w-0 flex-1">
        <span className="block text-label font-semibold">{meta.label}</span>
        <span className="mt-0.5 block text-body-sm leading-relaxed text-muted-foreground">{meta.description}</span>
      </span>
      {selected && <TonedIcon className="mt-0.5 size-4 shrink-0" icon={CheckIcon} tone="primary" />}
    </Button>
  );
};

const ReadScopeTrigger = ({ liveTail, mode, summary }: { liveTail: boolean; mode: ReadScopeMode; summary: string }) => {
  const meta = READ_SCOPE_META[mode];
  const Icon = liveTail ? RadioIcon : meta.icon;
  return (
    <ElementTooltip content="Read scope — where to start reading">
      <PopoverTrigger
        render={
          <Button className="h-10" data-testid="read-scope-button" variant="outline">
            <TonedIcon className="size-4" icon={Icon} tone={liveTail ? 'live' : 'muted'} />
            <span className="text-label font-semibold">{liveTail ? 'Live tail' : meta.label}</span>
            <span className="text-body-sm text-muted-foreground tabular-nums">{summary}</span>
            <TonedIcon className="size-3.5" icon={ChevronDownIcon} tone="muted" />
          </Button>
        }
      />
    </ElementTooltip>
  );
};

export const ReadScopePopover = ({
  topicName,
  mode,
  onModeChange,
  customOffset,
  onCustomOffsetChange,
  startTimestamp,
  onStartTimestampChange,
  maxResults,
  onMaxResultsChange,
  continuousMode,
  onContinuousModeChange,
  partitionId,
  onPartitionIdChange,
  partitionCount,
  liveTail,
  onLiveTailChange,
  onOpenDocs,
  onOpenChange,
}: ReadScopePopoverProps) => {
  const [open, setOpenState] = useState(false);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const continuousAvailable = supportsContinuous(mode) && !liveTail;
  const summary = readScopeSummary(liveTail, continuousMode && continuousAvailable, maxResults);

  const limitValues = readScopeLimitValues(maxResults);

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <ReadScopeTrigger liveTail={liveTail} mode={mode} summary={summary} />
      <PopoverContent align="start" className="w-[600px]">
        <div className="flex items-stretch">
          <div className="min-w-0 flex-1 pr-2">
            <div className="flex min-h-6 items-center justify-between gap-2 px-3 pt-1 pb-2">
              <span className="text-body-sm font-semibold tracking-wider text-muted-foreground uppercase">
                Start from
              </span>
              <ElementTooltip content="How reading works — open explainer">
                <Button
                  aria-label="How reading works — open explainer"
                  data-testid="read-scope-docs-button"
                  onClick={() => {
                    setOpen(false);
                    onOpenDocs();
                  }}
                  size="icon-xs"
                  variant="ghost"
                >
                  <InfoIcon />
                </Button>
              </ElementTooltip>
            </div>
            {SCOPE_MODES.map((m) => (
              <ModeRow
                key={m}
                mode={m}
                onSelect={() => selectReadScope(m, liveTail, onLiveTailChange, onModeChange)}
                selected={!liveTail && mode === m}
              />
            ))}
            <div className="my-1.5 flex items-center gap-2 px-2">
              <div className="h-px flex-1 bg-border" />
              <span className="text-caption font-semibold tracking-wider text-muted-foreground uppercase">
                or stream
              </span>
              <div className="h-px flex-1 bg-border" />
            </div>
            <Button
              className={cn(
                // biome-ignore lint/nursery/noTailwindRestyledComponents: Registry unstyled variant owns this compound control's appearance.
                'flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left hover:bg-accent',
                liveTail &&
                  // biome-ignore lint/nursery/noTailwindRestyledComponents: Registry unstyled variant owns this compound control's appearance.
                  'bg-success-wash hover:bg-success-wash'
              )}
              data-testid="read-scope-mode-live"
              onClick={() => {
                onLiveTailChange(!liveTail);
                setOpen(false);
              }}
              type="button"
              variant="unstyled"
            >
              <TonedIcon className="mt-0.5 size-4 shrink-0" icon={RadioIcon} tone="live" />
              <span className="min-w-0 flex-1">
                <span className="block text-label font-semibold">Live tail</span>
                <span className="mt-0.5 block text-body-sm leading-relaxed text-muted-foreground">
                  Stream new messages as they arrive
                </span>
              </span>
              {liveTail && <TonedIcon className="mt-0.5 size-4 shrink-0" icon={CheckIcon} tone="primary" />}
            </Button>
          </div>

          <div className="flex w-[290px] shrink-0 flex-col gap-3 border-l pl-4">
            {mode === 'offset' && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="read-scope-offset">Start offset</Label>
                <Input
                  id="read-scope-offset"
                  inputMode="numeric"
                  onChange={(e) => {
                    const parsed = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(parsed) && parsed >= 0) {
                      onCustomOffsetChange(parsed);
                    }
                  }}
                  placeholder="e.g. 48210"
                  testId="read-scope-offset-input"
                  value={customOffset >= 0 ? String(customOffset) : ''}
                />
                <span className="text-body-sm text-muted-foreground">First message at or after this offset</span>
              </div>
            )}
            {mode === 'timestamp' && (
              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1.5 text-label">Start timestamp</legend>
                <StartOffsetDateTimePicker
                  inline
                  onChange={onStartTimestampChange}
                  topicName={topicName}
                  value={startTimestamp}
                />
                <span className="text-body-sm text-muted-foreground">First message at or after this time</span>
              </fieldset>
            )}

            {/* Continuous pagination only exists for the newest/oldest scopes */}
            {continuousAvailable && (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-label font-semibold">Load continuously</div>
                  <div className="mt-0.5 text-body-sm leading-relaxed text-muted-foreground">
                    On: pages load as you scroll. Turn off to sort the table.
                  </div>
                </div>
                <Switch
                  checked={continuousMode}
                  onCheckedChange={onContinuousModeChange}
                  testId="read-scope-continuous-switch"
                />
              </div>
            )}

            <div className="mt-auto flex flex-col gap-1.5 border-t pt-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-label font-semibold">
                    {continuousMode && continuousAvailable ? 'Page size' : 'Max results'}
                  </div>
                  <div className="mt-0.5 text-body-sm text-muted-foreground">
                    {continuousMode && continuousAvailable ? 'Rows fetched per scroll' : 'Rows fetched in one request'}
                  </div>
                </div>
                <ToggleGroup
                  disabled={liveTail}
                  onValueChange={(value: string[]) => {
                    if (value.length > 0) {
                      onMaxResultsChange(Number(value[0]));
                    }
                  }}
                  size="sm"
                  title={liveTail ? 'Stop live tail to change this' : undefined}
                  value={[String(maxResults)]}
                >
                  {limitValues.map((limit) => (
                    <ToggleGroupItem key={limit} testId={`read-scope-limit-${limit}`} value={String(limit)}>
                      {limit}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>

              <div className="mt-2 flex items-center justify-between gap-3">
                <div className="text-label font-semibold">Partition</div>
                <Select onValueChange={(value) => onPartitionIdChange(Number(value))} value={String(partitionId)}>
                  <SelectTrigger className="w-40" testId="read-scope-partition-select">
                    <SelectValue>
                      {(value: unknown) => (Number(value) === -1 ? 'All partitions' : `Partition ${String(value)}`)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="-1">All partitions</SelectItem>
                    {Array.from({ length: partitionCount }, (_, id) => id).map((id) => (
                      <SelectItem key={id} value={String(id)}>
                        Partition {id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};

function readScopeSummary(live: boolean, continuous: boolean, maxResults: number): string {
  if (live) {
    return '· streaming';
  }
  return continuous ? `· ${maxResults}/page · continuous` : `· ${maxResults}`;
}

function readScopeLimitValues(maxResults: number): number[] {
  return LIMIT_OPTIONS.includes(maxResults) ? LIMIT_OPTIONS : [...LIMIT_OPTIONS, maxResults].sort((a, b) => a - b);
}
function selectReadScope(
  mode: ReadScopePopoverProps['mode'],
  live: boolean,
  onLiveChange: ReadScopePopoverProps['onLiveTailChange'],
  onModeChange: ReadScopePopoverProps['onModeChange']
) {
  if (live) {
    onLiveChange(false);
  }
  onModeChange(mode);
}
