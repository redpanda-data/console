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
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from 'components/redpanda-ui/components/dialog';
import { Input } from 'components/redpanda-ui/components/input';
import { Kbd } from 'components/redpanda-ui/components/kbd';
import { Label } from 'components/redpanda-ui/components/label';
import { InlineCode } from 'components/redpanda-ui/components/typography';
import { useState } from 'react';

import type { FilterEntry } from '../../../../../state/ui';
import { createFilterEntry } from '../../../../../types/topic-settings';
import { FilterEditor } from '../../Tab.Messages/editor';

const EXAMPLES: {
  code: string;
  note: string;
}[] = [
  { code: 'value != null', note: 'skips records without value' },
  { code: "if (key == 'example') return true", note: "only messages whose key equals 'example' (after decoding)" },
  { code: 'value.version === 0', note: 'matches records whose value version is 0' },
  { code: 'offset % 2 === 0', note: 'keeps only even offsets' },
];

export type JsFilterDialogProps = {
  /** Filter being edited, or null to create a new one. */
  filter: FilterEntry | null;
  /** Code seeded from the filter bar (`js:` input), for new filters. */
  seedCode?: string;
  /** Name seeded from the filter bar when the typed `js:` text read as a label rather than code (e.g. `js:dach-region`). */
  seedName?: string;
  onClose: () => void;
  onSave: (filter: FilterEntry) => void;
};

export const JsFilterDialog = ({ filter, seedCode, seedName, onClose, onSave }: JsFilterDialogProps) => {
  const [draft, setDraft] = useState<FilterEntry>(
    () =>
      filter ??
      createFilterEntry({
        code: seedCode ?? 'return true',
        transpiledCode: seedCode ?? 'return true',
        name: seedName ?? '',
      })
  );

  const apply = () => {
    onSave({ ...draft, isActive: true });
    onClose();
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            apply();
          }
        }}
        size="xl"
      >
        <DialogHeader>
          <DialogTitle>JavaScript filtering</DialogTitle>
        </DialogHeader>
        <DialogBody spacing="lg">
          <div className="text-sm text-muted-foreground">
            <InlineCode>return true</InlineCode> allows messages, <InlineCode>return false</InlineCode> discards them.
            Available params: <InlineCode>offset</InlineCode>, <InlineCode>partitionID</InlineCode>,{' '}
            <InlineCode>key</InlineCode>, <InlineCode>value</InlineCode>, <InlineCode>headers</InlineCode>,{' '}
            <InlineCode>keySchemaID</InlineCode>, <InlineCode>valueSchemaID</InlineCode>,{' '}
            <InlineCode>keySchemaGUID</InlineCode>, <InlineCode>valueSchemaGUID</InlineCode>. Multiple active filters
            are combined with <InlineCode>and</InlineCode>.
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="js-filter-name">
              Filter name <span className="font-normal text-muted-foreground">— optional</span>
            </Label>
            <Input
              id="js-filter-name"
              onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="e.g. Invoices missing zip"
              testId="js-filter-name"
              value={draft.name}
            />
          </div>

          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="mb-1.5 text-label">Filter code</legend>
            <div className="overflow-hidden rounded-md border">
              <FilterEditor
                onValueChange={(code, transpiled) =>
                  setDraft((prev) => ({ ...prev, code, transpiledCode: transpiled }))
                }
                value={draft.code}
              />
            </div>
          </fieldset>

          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="mb-1.5 text-label">Examples</legend>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLES.map((example) => (
                <ElementTooltip content={example.note} key={example.code}>
                  <Button
                    // biome-ignore lint/nursery/noTailwindRestyledComponents: Registry unstyled variant owns this compound control's appearance.
                    className="rounded-md border bg-background px-2.5 py-1 font-mono text-xs whitespace-nowrap hover:bg-muted"
                    onClick={() => setDraft((prev) => ({ ...prev, code: example.code, transpiledCode: example.code }))}
                    type="button"
                    variant="unstyled"
                  >
                    {example.code}
                  </Button>
                </ElementTooltip>
              ))}
            </div>
          </fieldset>
        </DialogBody>
        <DialogFooter>
          <span className="mr-auto text-xs text-muted-foreground">
            <Kbd>⌘⏎</Kbd> apply
          </span>
          <Button onClick={onClose} testId="js-filter-cancel" variant="outline">
            Cancel
          </Button>
          <Button onClick={apply} testId="js-filter-apply">
            Apply filter
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
