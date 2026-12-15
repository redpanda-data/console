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

import { ElementTooltip } from 'components/misc/element-tooltip';
import { ToggleGroup, ToggleGroupItem } from 'components/redpanda-ui/components/toggle-group';
import { cn } from 'components/redpanda-ui/lib/utils';
import { YamlEditor } from 'components/ui/yaml/yaml-editor';
import { useMemo } from 'react';
import { stringify as yamlStringify } from 'yaml';

import { type ConfigViewMode, useCanvasViewPrefs } from './canvas-view-prefs';
import { ChildItemsList, type InspectorChildItem } from './node-config-form';
import type { ConnectComponentSpec, ConnectComponentType } from '../types/schema';
import {
  type ConfigRow,
  type ConfigValue,
  type ConfigView,
  componentConfigView,
  secretDisplay,
} from '../utils/config-view';

const CODE_BLOCK =
  'max-h-48 overflow-auto rounded-md border border-border bg-surface-subtle px-2 py-1.5 font-mono text-2xs leading-relaxed break-words whitespace-pre-wrap';

// Monaco's line at the editor's 12px font, plus its top padding and a little room below.
const YAML_LINE_PX = 18;
const YAML_PAD_PX = 16;
const YAML_MAX_PX = 480;

// Values that need the panel's full width: code, YAML, and groups of fields.
const isWide = (value: ConfigValue): boolean =>
  value.kind === 'group' || value.kind === 'yaml' || (value.kind === 'text' && value.block);

const ConfigName = ({ row }: { row: ConfigRow }) => {
  const name = (
    <dt
      className={cn(
        'min-w-0 truncate text-body-sm text-muted-foreground',
        row.hint && 'cursor-help underline decoration-muted-foreground/40 decoration-dotted underline-offset-2'
      )}
    >
      {row.name}
    </dt>
  );
  return row.hint ? (
    <ElementTooltip content={<span className="block max-w-xs">{row.hint}</span>}>{name}</ElementTooltip>
  ) : (
    name
  );
};

// Keys that stay unique when a list repeats a value.
function itemKeys(items: string[]): string[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const n = (seen.get(item) ?? 0) + 1;
    seen.set(item, n);
    return `${item}#${n}`;
  });
}

const ListItems = ({ items }: { items: string[] }) => {
  if (items.length === 1) {
    return <span className="font-mono text-body-sm break-all">{items[0]}</span>;
  }
  const keys = itemKeys(items);
  return (
    <ul className="flex flex-wrap gap-1">
      {items.map((item, i) => (
        <li
          className="max-w-full rounded border border-border bg-surface-subtle px-1.5 font-mono text-2xs leading-5 break-all"
          key={keys[i]}
        >
          {item}
        </li>
      ))}
    </ul>
  );
};

function ValueBody({ value }: { value: ConfigValue }) {
  switch (value.kind) {
    case 'text':
      if (value.block) {
        return <pre className={CODE_BLOCK}>{value.text}</pre>;
      }
      return value.text === '' ? (
        <span className="text-body-sm text-muted-foreground">empty</span>
      ) : (
        <span className="font-mono text-body-sm break-all">{value.text}</span>
      );
    case 'secret':
      return <span className="font-mono text-body-sm break-all">{secretDisplay(value.text)}</span>;
    case 'list':
      return <ListItems items={value.items} />;
    case 'group':
      return (
        <div className="border-l border-border pl-3">
          <ConfigRows rows={value.rows} />
        </div>
      );
    case 'yaml':
      return <pre className={CODE_BLOCK}>{value.text}</pre>;
    default:
      return (
        <span className="text-body-sm">
          {value.count} {value.noun}
        </span>
      );
  }
}

const ConfigRowView = ({ row }: { row: ConfigRow }) =>
  isWide(row.value) ? (
    <div className="col-span-2 flex min-w-0 flex-col gap-1">
      <ConfigName row={row} />
      <dd className="min-w-0">
        <ValueBody value={row.value} />
      </dd>
    </div>
  ) : (
    <div className="contents">
      <ConfigName row={row} />
      <dd className="min-w-0">
        <ValueBody value={row.value} />
      </dd>
    </div>
  );

function ConfigRows({ rows }: { rows: ConfigRow[] }) {
  return (
    <dl className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5">
      {rows.map((row) => (
        <ConfigRowView key={row.key} row={row} />
      ))}
    </dl>
  );
}

function ConfigFields({ view, hasChildList }: { view: ConfigView; hasChildList: boolean }) {
  if (view.kind === 'value') {
    return <ValueBody value={view.value} />;
  }
  // A listed child stands in for the count of it.
  const rows = view.kind === 'fields' ? view.rows.filter((row) => !(hasChildList && row.value.kind === 'nested')) : [];
  if (rows.length === 0) {
    return hasChildList ? null : (
      <p className="text-body-sm text-muted-foreground">Nothing set: it runs with its defaults.</p>
    );
  }
  return (
    <>
      <ConfigRows rows={rows} />
      <p className="text-2xs text-muted-foreground">Fields not listed use their defaults.</p>
    </>
  );
}

// Sized to its lines, so the inspector scrolls as one.
function ConfigYaml({ component }: { component: Record<string, unknown> }) {
  const text = yamlStringify(component).trimEnd();
  const lines = text.split('\n').length;
  return (
    <div
      className="overflow-hidden rounded-md border border-border"
      data-testid="node-config-yaml"
      style={{ height: Math.min(lines * YAML_LINE_PX + YAML_PAD_PX, YAML_MAX_PX) }}
    >
      <YamlEditor
        options={{ readOnly: true, domReadOnly: true, minimap: { enabled: false }, renderLineHighlight: 'none' }}
        transparentBackground
        value={text}
      />
    </div>
  );
}

const childListLabel = (items: InspectorChildItem[], kind: ConnectComponentType): string => {
  if (items.some((item) => item.condition || item.isDefault)) {
    return 'Cases';
  }
  return kind === 'output' ? 'Outputs' : 'Steps';
};

/** A node's configuration in the read-only inspector: the fields set, or its YAML. */
export function ReadOnlyConfig({
  component,
  componentName,
  spec,
  kind,
  childItems,
  onSelectChild,
}: {
  component: Record<string, unknown>;
  componentName: string;
  spec?: ConnectComponentSpec;
  kind: ConnectComponentType;
  childItems?: InspectorChildItem[];
  onSelectChild?: (item: InspectorChildItem) => void;
}) {
  const mode = useCanvasViewPrefs((s) => s.configView);
  const setMode = useCanvasViewPrefs((s) => s.setConfigView);
  const view = useMemo(() => componentConfigView(component, componentName, spec), [component, componentName, spec]);
  const childList = childItems?.length && onSelectChild ? { items: childItems, onSelect: onSelectChild } : undefined;
  return (
    <section aria-label="Configuration" className="flex flex-col gap-3 px-4 py-3" data-testid="node-config-view">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">Configuration</h3>
        <ToggleGroup
          aria-label="Show configuration as"
          onValueChange={([next]) => {
            if (next) {
              setMode(next as ConfigViewMode);
            }
          }}
          size="sm"
          value={[mode]}
          variant="outline"
        >
          <ToggleGroupItem value="fields">Fields</ToggleGroupItem>
          <ToggleGroupItem value="yaml">YAML</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {mode === 'yaml' ? (
        <ConfigYaml component={component} />
      ) : (
        <ConfigFields hasChildList={Boolean(childList)} view={view} />
      )}
      {childList ? <ChildItemsList {...childList} label={childListLabel(childList.items, kind)} /> : null}
    </section>
  );
}
