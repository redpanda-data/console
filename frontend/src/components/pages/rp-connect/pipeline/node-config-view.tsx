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
import { ChevronRight } from 'lucide-react';
import { useId, useMemo } from 'react';
import { stringify as yamlStringify } from 'yaml';

import { type ConfigViewMode, useCanvasViewPrefs } from './canvas-view-prefs';
import { ChildItemsList, type InspectorChildItem } from './node-config-form';
import type { ConnectComponentSpec, ConnectComponentType } from '../types/schema';
import {
  type ConfigDefault,
  type ConfigRow,
  type ConfigValue,
  type ConfigView,
  componentConfigView,
  secretDisplay,
} from '../utils/config-view';
import { resourceKindForFieldName } from '../utils/yaml';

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
          <ConfigRows defaults={value.defaults} rows={value.rows} />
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

/** The resource a node uses, or the nodes using it, as inspector rows. */
export type ResourceLinks = { uses?: { item: InspectorChildItem; label: string }; usedBy: InspectorChildItem[] };

type ConfigLink = { label: string; onSelect: () => void };

// The value naming the resource the node uses, as a way to it.
const ResourceLinkValue = ({ link }: { link: ConfigLink }) => (
  <ElementTooltip content="Select this resource">
    <button
      className="inline-flex max-w-full items-center gap-0.5 rounded-sm font-mono text-body-sm text-action-primary link-inline outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      onClick={link.onSelect}
      type="button"
    >
      <span className="min-w-0 break-all">{link.label}</span>
      <ChevronRight aria-hidden className="size-3.5 shrink-0" />
    </button>
  </ElementTooltip>
);

// A field holding the label of the resource the node uses.
const linksTo = (value: ConfigValue, link: ConfigLink | undefined, name = 'resource'): link is ConfigLink =>
  link !== undefined &&
  value.kind === 'text' &&
  value.text === link.label &&
  (name === 'resource' || resourceKindForFieldName(name) !== undefined);

// A default reads muted, so what was set stands out.
const ConfigRowView = ({ row, muted, link }: { row: ConfigRow; muted?: boolean; link?: ConfigLink }) => {
  const value = (
    <dd className={cn('min-w-0', muted && 'text-muted-foreground')}>
      {linksTo(row.value, link, row.name) ? <ResourceLinkValue link={link} /> : <ValueBody value={row.value} />}
    </dd>
  );
  return isWide(row.value) ? (
    <div className="col-span-2 flex min-w-0 flex-col gap-1">
      <ConfigName row={row} />
      {value}
    </div>
  ) : (
    <div className="contents">
      <ConfigName row={row} />
      {value}
    </div>
  );
};

const CONFIG_GRID = 'grid grid-cols-[fit-content(45%)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5';
// Spans a CONFIG_GRID, so its sections share one pair of columns.
const CONFIG_SUBGRID = 'col-span-2 grid grid-cols-subgrid items-baseline gap-y-1.5';

// The defaults shown in a group: advanced ones only on request.
function useShownDefaults(defaults: ConfigDefault[]): ConfigDefault[] {
  const advanced = useCanvasViewPrefs((s) => s.advancedDefaults);
  return advanced ? defaults : defaults.filter((field) => !field.advanced);
}

function ConfigRows({
  rows,
  defaults = [],
  subgrid,
  link,
}: {
  rows: ConfigRow[];
  defaults?: ConfigDefault[];
  subgrid?: boolean;
  link?: ConfigLink;
}) {
  const shown = useShownDefaults(defaults);
  return (
    <dl className={subgrid ? CONFIG_SUBGRID : CONFIG_GRID}>
      {rows.map((row) => (
        <ConfigRowView key={row.key} link={link} row={row} />
      ))}
      {shown.map((row) => (
        <ConfigRowView key={row.key} muted row={row} />
      ))}
    </dl>
  );
}

const DefaultRows = ({ rows, id }: { rows: ConfigDefault[]; id?: string }) => (
  <dl className={CONFIG_SUBGRID} id={id}>
    {rows.map((row) => (
      <ConfigRowView key={row.key} muted row={row} />
    ))}
  </dl>
);

// What the node runs with but doesn't set, below what it sets.
function ConfigDefaults({ defaults }: { defaults: ConfigDefault[] }) {
  const open = useCanvasViewPrefs((s) => s.advancedDefaults);
  const setOpen = useCanvasViewPrefs((s) => s.setAdvancedDefaults);
  const panelId = useId();
  const advanced = defaults.filter((field) => field.advanced);
  const basic = defaults.filter((field) => !field.advanced);
  if (defaults.length === 0) {
    return <p className="col-span-2 text-2xs text-muted-foreground">Fields not listed use their defaults.</p>;
  }
  return (
    <div className={cn(CONFIG_SUBGRID, 'gap-y-2 border-t border-border pt-3')} data-testid="config-defaults">
      <h4 className="col-span-2 text-2xs font-medium text-muted-foreground">Defaults</h4>
      {basic.length > 0 ? <DefaultRows rows={basic} /> : null}
      {advanced.length > 0 ? (
        <button
          aria-controls={panelId}
          aria-expanded={open}
          className="col-span-2 flex items-center gap-1 justify-self-start rounded text-body-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() => setOpen(!open)}
          type="button"
        >
          <span className={cn('flex transition-transform', open && 'rotate-90')}>
            <ChevronRight className="size-3.5" />
          </span>
          Advanced
          <span className="text-muted-foreground/70">· {advanced.length}</span>
        </button>
      ) : null}
      {open && advanced.length > 0 ? <DefaultRows id={panelId} rows={advanced} /> : null}
    </div>
  );
}

const NOTHING_SET = 'Nothing set: it runs with its defaults.';

function ConfigFields({ view, hasChildList, link }: { view: ConfigView; hasChildList: boolean; link?: ConfigLink }) {
  if (view.kind === 'value') {
    return linksTo(view.value, link) ? (
      <p className="text-body-sm text-muted-foreground">
        Runs the resource <ResourceLinkValue link={link} />
      </p>
    ) : (
      <ValueBody value={view.value} />
    );
  }
  // A listed child stands in for the count of it.
  const rows = view.kind === 'fields' ? view.rows.filter((row) => !(hasChildList && row.value.kind === 'nested')) : [];
  const defaults = view.kind === 'fields' ? view.defaults : [];
  if (rows.length === 0 && defaults.length === 0) {
    return hasChildList ? null : <p className="text-body-sm text-muted-foreground">{NOTHING_SET}</p>;
  }
  return (
    <div className={cn(CONFIG_GRID, 'gap-y-3')}>
      {rows.length > 0 ? (
        <ConfigRows link={link} rows={rows} subgrid />
      ) : (
        <p className="col-span-2 text-body-sm text-muted-foreground">Nothing set: it runs with these defaults.</p>
      )}
      <ConfigDefaults defaults={defaults} />
    </div>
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
  resourceLinks,
}: {
  component: Record<string, unknown>;
  componentName: string;
  spec?: ConnectComponentSpec;
  kind: ConnectComponentType;
  childItems?: InspectorChildItem[];
  onSelectChild?: (item: InspectorChildItem) => void;
  resourceLinks?: ResourceLinks;
}) {
  const mode = useCanvasViewPrefs((s) => s.configView);
  const setMode = useCanvasViewPrefs((s) => s.setConfigView);
  const view = useMemo(() => componentConfigView(component, componentName, spec), [component, componentName, spec]);
  const childList = childItems?.length && onSelectChild ? { items: childItems, onSelect: onSelectChild } : undefined;
  const uses = resourceLinks?.uses;
  const link = uses && onSelectChild ? { label: uses.label, onSelect: () => onSelectChild(uses.item) } : undefined;
  const usedBy = onSelectChild && resourceLinks?.usedBy.length ? resourceLinks.usedBy : undefined;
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
        <ConfigFields hasChildList={Boolean(childList)} link={link} view={view} />
      )}
      {childList ? <ChildItemsList {...childList} label={childListLabel(childList.items, kind)} /> : null}
      {usedBy && onSelectChild ? <ChildItemsList items={usedBy} label="Used by" onSelect={onSelectChild} /> : null}
    </section>
  );
}
