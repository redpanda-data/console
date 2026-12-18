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

import { BaseEdge, EdgeLabelRenderer, type EdgeProps, getSmoothStepPath, Handle, Position } from '@xyflow/react';
import type { ComponentName } from 'assets/connectors/component-logo-map';
import { ElementTooltip } from 'components/misc/element-tooltip';
import { Badge } from 'components/redpanda-ui/components/badge';
import { Button } from 'components/redpanda-ui/components/button';
import { cn } from 'components/redpanda-ui/lib/utils';
import {
  AlertCircle,
  Box,
  GitBranch,
  GitFork,
  GitMerge,
  Layers,
  type LucideIcon,
  Network,
  PlusIcon,
  Repeat,
  RotateCw,
  Rows3,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Split,
  TriangleAlert,
  Workflow,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { type CSSProperties, useEffect, useRef } from 'react';
import { pluralize, pluralizeWithNumber } from 'utils/string';

import { type CardStepMetrics, SlowestStepBadge, StepMetricsRow, stepMetricsBorder } from './step-metrics-card';
import { StopRow } from './stop-condition';
import { ConnectorLogo } from '../onboarding/connector-logo';
import type { InputEndBehavior } from '../utils/input-end-behavior';
import { FLOW_CARD_WIDTH, FLOW_SPINE_HANDLE_LEFT, type FlowInsertPayload } from '../utils/pipeline-flow-layout';
import type { NodeMetaEntry } from '../utils/pipeline-flow-meta';
import { type StopSlot, sectionLabel, showsStopRow } from '../utils/pipeline-flow-parser';
import type { StopConditionDraft } from '../utils/read-until';
import { errorCountText, type StepErrorGroup } from '../utils/step-errors';
import type { EditTarget } from '../utils/yaml';

const invisibleHandle = '!w-1.5 !h-1.5 !border-0 !bg-transparent !min-w-0 !min-h-0';
// Applied to the card body, never the RF node wrapper, whose `transform` drives positioning.
const APPEAR_ANIM = 'fade-in zoom-in-95 animate-in duration-200';

// RF drives pan/drag from native d3 listeners on ancestors; React's synthetic handlers run too late to
// cancel. Stop propagation natively, only for presses on a real control, so the card body still pans.
const CONTROL_SELECTOR = 'button, a, input, select, textarea, [role="button"]';
const PRESS_EVENTS = ['mousedown', 'pointerdown', 'touchstart'] as const;

function useStopPanOnControls() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const handlePress = (event: Event) => {
      if ((event.target as HTMLElement | null)?.closest(CONTROL_SELECTOR)) {
        event.stopPropagation();
      }
    };
    for (const name of PRESS_EVENTS) {
      el.addEventListener(name, handlePress);
    }
    return () => {
      for (const name of PRESS_EVENTS) {
        el.removeEventListener(name, handlePress);
      }
    };
  }, []);
  return ref;
}

// Role colour identities as theme-aware tokens; output has no status token, so it borrows a chart accent.
const SECTION_ACCENT: Record<string, string> = {
  input: 'var(--color-success)',
  processor: 'var(--color-informative)',
  output: 'var(--color-chart-1)',
  resource: 'var(--color-warning)',
};

export function sectionAccent(section?: string): string | undefined {
  return section ? SECTION_ACCENT[section] : undefined;
}

// A tinted title band, not a border, so it doesn't compete with selection/error rings; opaque over the card colour.
function headerTintStyle(accent?: string): React.CSSProperties | undefined {
  return accent ? { backgroundColor: `color-mix(in srgb, ${accent} 10%, var(--color-card))` } : undefined;
}

// The connector logo in a small elevated tile so it sits cleanly on the tinted header band.
const LogoTile = ({ name }: { name: string }) => (
  <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border/60 bg-background">
    <ConnectorLogo className="size-5" fallback={Box} name={name as ComponentName} />
  </span>
);

function branchChipText(data: FlowCardData): string {
  if (data.condition) {
    return `if ${data.condition}`;
  }
  if (data.isDefault) {
    return 'default';
  }
  return 'on error';
}

function branchChipTone(data: FlowCardData): 'error' | 'muted' | 'condition' {
  if (data.isErrorPath) {
    return 'error';
  }
  if (data.isDefault) {
    return 'muted';
  }
  return 'condition';
}

// Routing semantics as a chip: `if <check>`, `default`, or `on error`. Display-only; edited in the inspector.
const BranchConditionChip = ({ data, className }: { data: FlowCardData; className?: string }) => {
  if (!(data.condition || data.isDefault || data.isErrorPath)) {
    return null;
  }
  const text = branchChipText(data);
  const tone = branchChipTone(data);
  const cls = cn(
    'inline-flex max-w-full min-w-0 items-center rounded border px-1.5 py-0.5 text-2xs leading-none font-medium',
    tone === 'error' && 'border-destructive/40 bg-destructive/5 text-destructive',
    tone === 'muted' && 'border-warning/30 bg-warning/5 text-warning/80',
    tone === 'condition' && 'border-warning/40 bg-warning/10 text-warning',
    className
  );
  return (
    <ElementTooltip content={text}>
      <span className={cls}>
        <span className="truncate">{text}</span>
      </span>
    </ElementTooltip>
  );
};

// Routing conditions reuse the `warning` accent, distinct from section accents, so routing is easy to scan.
const CONDITION_ROW_TONE: Record<'condition' | 'muted' | 'error', string> = {
  condition: 'border-warning/30 bg-warning/10 text-warning',
  muted: 'border-warning/20 bg-warning/5 text-warning/80',
  error: 'border-destructive/20 bg-destructive/10 text-destructive',
};

// A switch case's condition on its own full-width row. Display-only; inset ring when selected.
const ConditionRow = ({ data, selected }: { data: FlowCardData; selected?: boolean }) => {
  let tone: 'condition' | 'muted' | 'error' = 'condition';
  if (data.isErrorPath) {
    tone = 'error';
  } else if (data.isDefault && !data.condition) {
    tone = 'muted';
  }
  let eyebrow = 'on error';
  if (data.condition) {
    eyebrow = 'when';
  } else if (data.isDefault) {
    eyebrow = 'default';
  }
  return (
    <div
      className={cn(
        'flex w-full items-center gap-1.5 border-b px-3 py-1.5 text-left',
        CONDITION_ROW_TONE[tone],
        selected && 'ring-2 ring-primary ring-inset'
      )}
    >
      <span className="inline-flex shrink-0 opacity-80">
        <Split className="size-3.5" />
      </span>
      <span className="shrink-0 text-2xs font-semibold tracking-wide uppercase opacity-70">{eyebrow}</span>
      {data.condition ? (
        <ElementTooltip content={data.condition}>
          <span className="min-w-0 flex-1 truncate font-mono text-body-sm">{data.condition}</span>
        </ElementTooltip>
      ) : null}
    </div>
  );
};

export type FlowCardData = {
  label: string;
  section?: string;
  collapsible?: boolean;
  collapsed?: boolean;
  childCount?: number;
  labelText?: string;
  topics?: string[];
  meta?: NodeMetaEntry[];
  missingTopic?: boolean;
  missingSasl?: boolean;
  // Routing into this branch (switch/fallback). Shown as a chip on the card.
  condition?: string;
  isDefault?: boolean;
  isErrorPath?: boolean;
  // A `switch` case wrapper — rendered as a condition-forward "case" card.
  isCase?: boolean;
  // Logical parent (parser parentId) for selection/scope; nodes carry no React Flow `parentId`.
  ownerId?: string;
  editTarget?: EditTarget;
  /** Edit target for this node's switch CASE (routing condition), distinct from `editTarget`
      (the component). Drives the clickable condition chip. */
  caseEditTarget?: EditTarget;
  /** Id of the case-wrapper node this entry stands in for (processor switch), so an unsaved
      condition edit — attributed to the wrapper — marks this card. */
  caseOwnerId?: string;
  /** Highlighted because it's the node (component) selected in the inspector. */
  selected?: boolean;
  /** The CASE condition (not the component) is selected — highlight just the condition row. */
  conditionSelected?: boolean;
  /** Briefly pulse this node (e.g. after an undo/redo touched it). */
  flash?: boolean;
  /** Changes on each flash so the pulse animation replays. */
  flashToken?: number;
  /** New this render — fades and grows in place rather than sliding from the origin. */
  appeared?: boolean;
  /** Lint messages from the server that map to this node's config. */
  lintErrors?: string[];
  /** Warnings for deprecated components in this node's config, shown as the badge's tooltip. */
  deprecations?: string[];
  /** Config differs from the last-saved pipeline — flagged with an info-toned "unsaved" dot. */
  unsaved?: boolean;
  // Injected by the canvas (edit mode only).
  onToggle?: () => void;
  onAddConnector?: (section: string) => void;
  onAddTopic?: (section: string, componentName: string) => void;
  onAddSasl?: (section: string, componentName: string) => void;
  /** A fan construct's in-card add affordance ("Add case" / "Add input"): payload + label. */
  addAction?: { payload: FlowInsertPayload; label: string };
  /** Invoke the add affordance (wired by the canvas in edit mode). */
  onAddChild?: () => void;
  /** An input's stop-condition slot (`read_until`) and how the input ends. */
  stopSlot?: StopSlot;
  endBehavior?: InputEndBehavior;
  /** Set or clear the stop condition (wired by the canvas in edit mode). */
  onSetStopCondition?: (draft: StopConditionDraft | null) => boolean;
  /** Per-step metrics footer (view mode, metrics on). */
  stepMetrics?: CardStepMetrics;
  /** The step's latest error and warning log lines (view mode, metrics on). */
  loggedErrors?: StepErrorGroup;
};

// An input's stop row, on cards and broker/sequence markers that can take a stop condition. With
// metrics on, the canvas's run picker says how it ends, so only a stop condition earns the row.
const InputStopRow = ({ data, isGroup }: { data: FlowCardData; isGroup?: boolean }) =>
  showsStopRow(data, data.stepMetrics !== undefined) ? (
    <StopRow
      effective={data.endBehavior}
      isGroup={isGroup}
      name={data.label}
      onApply={data.onSetStopCondition}
      slot={data.stopSlot}
    />
  ) : null;

const HANDLE_IDS = [
  { id: 'l', position: Position.Left, type: 'target' },
  { id: 't', position: Position.Top, type: 'target' },
  { id: 'r', position: Position.Right, type: 'source' },
  { id: 'b', position: Position.Bottom, type: 'source' },
] as const;

const NodeHandles = () => (
  <>
    {HANDLE_IDS.map((h) => {
      const horizontal = h.id === 'l' || h.id === 'r';
      // l/r handles keep RF's default centering so a same-rank spine reads straight; t/b pin to a
      // fixed left offset so stacked cards of differing widths connect on a straight line.
      const style = horizontal ? undefined : { left: FLOW_SPINE_HANDLE_LEFT, transform: 'none' };
      return (
        <Handle className={invisibleHandle} id={h.id} key={h.id} position={h.position} style={style} type={h.type} />
      );
    })}
  </>
);

// Topics as scannable chips, capped so a long list doesn't blow out the card.
const TOPIC_CHIP_LIMIT = 4;
const TopicChips = ({ topics }: { topics?: string[] }) => {
  if (!topics?.length) {
    return null;
  }
  const shown = topics.slice(0, TOPIC_CHIP_LIMIT);
  const extra = topics.length - shown.length;
  return (
    <div className="flex items-baseline gap-1.5 text-body-sm">
      <span className="shrink-0 text-muted-foreground">{pluralize(topics.length, 'topic')}</span>
      <span className="flex min-w-0 flex-wrap gap-1">
        {shown.map((topic) => (
          <Badge className="max-w-full" key={topic} size="sm" title={topic} tone="default" variant="subtle">
            <span className="truncate font-mono">{topic}</span>
          </Badge>
        ))}
        {extra > 0 ? <span className="self-center text-2xs text-muted-foreground">+{extra}</span> : null}
      </span>
    </div>
  );
};

function cardHasMeta(data: FlowCardData): boolean {
  return Boolean(data.meta?.length || data.topics?.length || data.missingTopic || data.missingSasl);
}

const MetaRows = ({ data }: { data: FlowCardData }) => {
  if (!cardHasMeta(data)) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2">
      <TopicChips topics={data.topics} />
      {data.meta?.map((entry) => (
        <div className="flex items-baseline gap-1.5 text-body-sm" key={`${entry.label}-${entry.value}`}>
          <span className="shrink-0 text-muted-foreground">{entry.label}</span>
          <ElementTooltip content={entry.value}>
            <span className="min-w-0 truncate font-mono text-foreground">{entry.value}</span>
          </ElementTooltip>
        </div>
      ))}
      {data.missingTopic || data.missingSasl ? (
        <div className="flex flex-wrap gap-1">
          {data.missingTopic ? (
            <MissingChip
              addLabel="Topic"
              missingLabel="No topic"
              onAdd={data.onAddTopic ? () => data.onAddTopic?.(data.section ?? '', data.label) : undefined}
            />
          ) : null}
          {data.missingSasl ? (
            <MissingChip
              addLabel="User"
              missingLabel="No user"
              onAdd={data.onAddSasl ? () => data.onAddSasl?.(data.section ?? '', data.label) : undefined}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

const MissingChip = ({
  addLabel,
  missingLabel,
  onAdd,
}: {
  addLabel: string;
  missingLabel: string;
  onAdd?: () => void;
}) =>
  onAdd ? (
    <Button
      className="nodrag nopan"
      icon={<PlusIcon className="size-3" />}
      onClick={(e) => {
        // Adding the missing piece shouldn't also select the node.
        e.stopPropagation();
        onAdd();
      }}
      size="xs"
      variant="primary"
    >
      {addLabel}
    </Button>
  ) : (
    <Badge size="sm" tone="default" variant="subtle">
      {missingLabel}
    </Badge>
  );

const PlaceholderCard = ({ data }: { data: FlowCardData }) => {
  const section = data.section ?? 'connector';
  const onAdd = data.onAddConnector;
  // Read-only (no handler): plain text, not a disabled button that reads as broken permissions.
  if (!onAdd) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border bg-card px-3 py-4 text-muted-foreground shadow-sm">
        <span className="text-body">No {section} configured</span>
      </div>
    );
  }
  return (
    <button
      className="nodrag nopan group flex h-full w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border bg-card px-3 py-4 text-muted-foreground shadow-sm transition-colors hover:border-primary hover:text-primary hover:shadow-md"
      onClick={() => onAdd(data.section ?? '')}
      type="button"
    >
      <span className="flex size-8 items-center justify-center rounded-full border border-current/40 bg-background/70 transition-colors group-hover:border-primary group-hover:bg-primary/10">
        <PlusIcon className="size-4" />
      </span>
      <span className="text-body font-medium">Add {section}</span>
    </button>
  );
};

// The selection ring on the node the inspector is editing.
const SELECTED_RING = 'ring-2 ring-primary ring-offset-1 ring-offset-background';
// An error ring for nodes with lint problems (takes precedence over selection).
const ERROR_RING = 'ring-2 ring-destructive ring-offset-1 ring-offset-background';

function cardRing(data: FlowCardData): string {
  return data.lintErrors?.length ? ERROR_RING : data.selected ? SELECTED_RING : '';
}

// A brief double-pulse ring after an undo/redo touched a node — the `brand` token, distinct from
// selection (primary) and errors (destructive). Keyed by `token` so re-flashing replays it.
// The motion layer only animates opacity; the ring it fades is the native span inside.
const FlashPulse = ({ token }: { token?: number }) => (
  <motion.span
    animate={{ opacity: [0, 1, 0.3, 1, 0] }}
    aria-hidden
    className="pointer-events-none absolute inset-0 z-20"
    initial={{ opacity: 0 }}
    key={token}
    transition={{ duration: 1.2, ease: 'easeOut', times: [0, 0.15, 0.5, 0.7, 1] }}
  >
    <span className="absolute inset-0 rounded-lg ring-2 ring-brand" />
  </motion.span>
);

// Lint-problem count on a node; the messages are its tooltip, one per line.
const LintBadge = ({ errors }: { errors?: string[] }) =>
  errors && errors.length > 0 ? (
    <ElementTooltip content={<span className="whitespace-pre-line">{errors.join('\n')}</span>}>
      <span className="inline-flex shrink-0 items-center gap-1 rounded border border-destructive/40 bg-destructive/5 px-1.5 py-0.5 text-2xs font-medium text-destructive">
        <AlertCircle className="size-3" />
        {errors.length}
      </span>
    </ElementTooltip>
  ) : null;

// A warning-toned badge on a node that uses a deprecated component; the warnings are its tooltip.
const DeprecatedBadge = ({ messages }: { messages?: string[] }) =>
  messages?.length ? (
    <ElementTooltip content={<span className="whitespace-pre-line">{messages.join('\n')}</span>}>
      <span className="inline-flex shrink-0 items-center gap-1 rounded border border-warning/50 bg-warning-wash px-1.5 py-0.5 text-2xs font-medium text-warning">
        <TriangleAlert className="size-3" />
        Deprecated
      </span>
    </ElementTooltip>
  ) : null;

// The step's latest error (or, without one, warning) log lines: a count, with the newest as its tooltip.
const LoggedErrorsBadge = ({ group }: { group?: StepErrorGroup }) => {
  if (!group) {
    return null;
  }
  const isError = group.errors > 0;
  const latest = group.messages.find((m) => m.level === (isError ? 'error' : 'warn'));
  return (
    <ElementTooltip
      content={
        <span className="flex max-w-xs flex-col gap-1">
          <span className="font-medium">{errorCountText(group)} in the latest logs</span>
          {latest ? <span className="line-clamp-4 font-mono wrap-break-word">{latest.text}</span> : null}
        </span>
      }
    >
      <span
        className={cn(
          'inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium',
          isError
            ? 'border-destructive/40 bg-destructive/5 text-destructive'
            : 'border-warning/50 bg-warning-wash text-warning'
        )}
        data-testid="card-logged-errors"
      >
        <ScrollText className="size-3" />
        <span aria-hidden>{isError ? group.errors : group.warnings}</span>
        <span className="sr-only">{errorCountText(group)} logged</span>
      </span>
    </ElementTooltip>
  );
};

// An info-toned dot marking a node whose config differs from the last-saved pipeline.
const UnsavedDot = ({ show }: { show?: boolean }) =>
  show ? (
    <ElementTooltip content="Unsaved changes on this node">
      <span className="size-2 shrink-0 rounded-full bg-informative">
        <span className="sr-only">Unsaved changes</span>
      </span>
    </ElementTooltip>
  ) : null;

// The component's `label:` — shown on every node (leaf, container) when set.
const LabelBadge = ({ label, className }: { label?: string; className?: string }) =>
  label ? (
    <Badge
      className={cn('max-w-full min-w-0 shrink-0', className)}
      size="sm"
      title={label}
      tone="informative"
      variant="subtle"
    >
      <span className="truncate">{label}</span>
    </Badge>
  ) : null;

// The marks beside a card's kind, or beside its name when the kind row is left out.
const CardMarks = ({ data }: { data: FlowCardData }) => (
  <>
    {/* Non-case condition info stays an inline chip; a switch case's condition uses the row above. */}
    {data.caseEditTarget ? null : <BranchConditionChip data={data} />}
    <LintBadge errors={data.lintErrors} />
    <DeprecatedBadge messages={data.deprecations} />
    <LoggedErrorsBadge group={data.loggedErrors} />
    <UnsavedDot show={data.unsaved} />
    <SlowestStepBadge show={data.stepMetrics?.slowest} />
  </>
);

// A leaf component card. The whole card is the click target; editing happens in the inspector rail.
// With metrics on, the header is plain so latency heat is the card's only colour, and a processor
// leaves out its kind (every step is one); FLOW_KIND_ROW_SAVING in the layout must match.
const ComponentCard = ({ data }: { data: FlowCardData }) => {
  const kindLabel = sectionLabel(data.section);
  const accent = SECTION_ACCENT[data.section ?? ''];
  const metricsOn = data.stepMetrics !== undefined;
  const showKind = !(metricsOn && data.section === 'processor');
  return (
    <div
      className={cn(
        'cursor-pointer overflow-hidden rounded-lg border border-border bg-card shadow-sm transition-shadow hover:shadow-md',
        stepMetricsBorder(data.stepMetrics),
        cardRing(data)
      )}
    >
      {/* Routing condition at the TOP — the editable condition is the first, most obvious click target. */}
      {data.caseEditTarget ? <ConditionRow data={data} selected={data.conditionSelected} /> : null}
      <div className="border-b border-border/60" style={metricsOn ? undefined : headerTintStyle(accent)}>
        {showKind ? (
          <div className="flex items-center gap-1.5 px-3 pt-2 pb-1">
            <span
              className="shrink-0 text-body-sm font-medium tracking-wide uppercase"
              style={accent ? { color: accent } : undefined}
            >
              {kindLabel}
            </span>
            <CardMarks data={data} />
          </div>
        ) : null}
        <div className={cn('flex w-full items-center gap-2 px-3 pb-2.5 text-left', !showKind && 'pt-2.5')}>
          <LogoTile name={data.label} />
          <ElementTooltip content={data.label}>
            <span className="min-w-0 flex-1 truncate text-body font-semibold">{data.label}</span>
          </ElementTooltip>
          {showKind ? null : <CardMarks data={data} />}
        </div>
      </div>
      {data.labelText ? (
        // When no meta rows follow, the label badge is the last row — bottom inset so it isn't flush.
        <div className={cn('px-3 pt-2', cardHasMeta(data) ? '' : 'pb-3')}>
          <LabelBadge label={data.labelText} />
        </div>
      ) : null}
      <MetaRows data={data} />
      <InputStopRow data={data} />
      <StepMetricsRow metrics={data.stepMetrics} />
    </div>
  );
};

const FlowCardNode = ({ data }: { data: FlowCardData }) => {
  const isPlaceholder = data.label === 'none';
  const ref = useStopPanOnControls();
  const card = isPlaceholder ? <PlaceholderCard data={data} /> : <ComponentCard data={data} />;

  return (
    <div className={cn('group relative', data.appeared && APPEAR_ANIM)} ref={ref} style={{ width: FLOW_CARD_WIDTH }}>
      <NodeHandles />
      {card}
      {data.flash ? <FlashPulse token={data.flashToken} /> : null}
    </div>
  );
};

type FlowInsertData = {
  label?: string;
  payload?: FlowInsertPayload;
  /** A "ghost branch" add (e.g. Add case) reached by a dashed connector — styled as a pill. */
  ghost?: boolean;
  // Injected by the canvas (edit mode only). Absent in read-only mode → not rendered.
  onInsert?: (payload: FlowInsertPayload) => void;
};

// An "add" affordance. As a ghost branch it's a dashed pill reached by a faint connector; inline
// it's a plain "+". Edit mode only; the l/r handles let the ghost connector edge attach.
const FlowInsertNode = ({ data }: { data: FlowInsertData }) => {
  if (!(data.onInsert && data.payload)) {
    return null;
  }
  const payload = data.payload;
  const handlePin = { top: 12, transform: 'none' } as const;
  return (
    <>
      <Handle className={invisibleHandle} id="l" position={Position.Left} style={handlePin} type="target" />
      <Handle className={invisibleHandle} id="r" position={Position.Right} style={handlePin} type="source" />
      <button
        aria-label={data.label ?? 'Add'}
        className={cn(
          'nodrag nopan flex h-full w-full cursor-pointer items-center gap-1.5 px-2 text-body-sm font-medium text-primary transition-colors',
          data.ghost
            ? 'justify-center rounded-full border border-dashed border-primary/40 bg-background hover:border-primary hover:bg-primary/10'
            : 'rounded-md hover:bg-primary/10'
        )}
        onClick={() => data.onInsert?.(payload)}
        type="button"
      >
        <PlusIcon className="size-3" />
        {data.label}
      </button>
    </>
  );
};

type LinkTone = 'primary' | 'muted' | 'error';
// Edge LABELS also support the warning-toned routing-condition tone (the line itself stays primary).
type LinkLabelTone = LinkTone | 'condition';
type FlowLinkData = {
  label?: string;
  /** Selection context: unrelated edges fade, connected ones render full strength. */
  dimmed?: boolean;
};

const HIGHLIGHT_STROKE = 'var(--color-primary)';

const LINK_STROKE: Record<LinkTone, string> = {
  primary: 'var(--color-primary)',
  muted: 'var(--color-border)',
  error: 'var(--color-destructive)',
};

// Tone-matched labels — solid pill, tinted border, text in the edge's colour — read clearly over region fills.
const LINK_LABEL_STYLE: Record<LinkLabelTone, string> = {
  primary: 'border-primary/40 text-primary',
  error: 'border-destructive/40 text-destructive',
  muted: 'border-border text-foreground',
  // Routing conditions read as the warning accent, matching the legend and the cards' condition chips.
  condition: 'border-warning/40 text-warning',
};
// Edge labels render into RF's shared layer below the nodes; lift the pill above the cards.
const LINK_LABEL_Z = 1000;
const LinkLabel = ({
  d,
  tone,
  x,
  y,
  onClick,
}: {
  d: FlowLinkData;
  tone: LinkLabelTone;
  x: number;
  y: number;
  onClick?: () => void;
}) => {
  const className = cn(
    // Condition labels are Bloblang code: mono, not uppercased, matching the card's condition chips.
    'nodrag nopan absolute max-w-[200px] truncate rounded border bg-background px-1.5 py-0.5 font-mono text-2xs font-medium shadow-sm',
    LINK_LABEL_STYLE[tone],
    // A condition label is clickable to edit its case — make that obvious.
    onClick && 'pointer-events-auto cursor-pointer transition-colors hover:bg-muted'
  );
  const style = {
    transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
    opacity: d.dimmed ? 0.25 : 1,
    zIndex: LINK_LABEL_Z,
  } as const;
  return (
    <EdgeLabelRenderer>
      {onClick ? (
        <ElementTooltip content={d.label}>
          <button className={className} onClick={onClick} style={style} type="button">
            {d.label}
          </button>
        </ElementTooltip>
      ) : (
        <ElementTooltip content={d.label}>
          <div className={className} style={style}>
            {d.label}
          </div>
        </ElementTooltip>
      )}
    </EdgeLabelRenderer>
  );
};

// Control-flow processors have no logo or config meta; each gets a glyph + one-line descriptor
// (count of cases/steps, or routing role) so it reads as a router, not an empty card.
type ControlFlowPresentation = { Icon: LucideIcon; descriptor: string };

function plural(n: number, noun: string): string {
  return pluralizeWithNumber(n, noun, noun.endsWith('h') ? 'es' : 's');
}

// Per-construct glyph + descriptor recipe: `noun` is counted (e.g. "3 cases"), `prefix` precedes
// the count, `zero` is the fallback with no count (or no `noun`).
type ControlFlowSpec = { icon: LucideIcon; noun?: string; prefix?: string; zero: string };
const CONTROL_FLOW_SPECS: Record<string, ControlFlowSpec> = {
  switch: { icon: Split, noun: 'case', zero: 'router' },
  branch: { icon: GitBranch, noun: 'step', prefix: 'enrich · ', zero: 'enrich' },
  try: { icon: ShieldCheck, noun: 'step', zero: 'guarded' },
  catch: { icon: ShieldAlert, zero: 'on error' },
  for_each: { icon: Repeat, noun: 'step', prefix: 'per item · ', zero: 'per item' },
  while: { icon: RotateCw, noun: 'step', prefix: 'loop · ', zero: 'loop' },
  retry: { icon: RotateCw, noun: 'step', prefix: 'retry · ', zero: 'retry' },
  group_by: { icon: Layers, noun: 'step', zero: 'grouped' },
  parallel: { icon: Rows3, noun: 'branch', zero: 'parallel' },
  workflow: { icon: Workflow, noun: 'branch', zero: 'workflow' },
  fallback: { icon: Shuffle, noun: 'tier', zero: 'fallback' },
};

function controlFlowPresentation(data: FlowCardData): ControlFlowPresentation {
  const count = data.childCount ?? 0;
  // A broker/sequence counts its sinks or sources, per section.
  if (data.label === 'broker' || data.label === 'sequence') {
    const noun = data.section === 'output' ? 'output' : 'input';
    return { Icon: Network, descriptor: count ? plural(count, noun) : 'broker' };
  }
  const spec = CONTROL_FLOW_SPECS[data.label];
  if (!spec) {
    return { Icon: GitFork, descriptor: count ? plural(count, 'step') : 'routes' };
  }
  if (!(spec.noun && count)) {
    return { Icon: spec.icon, descriptor: spec.zero };
  }
  return { Icon: spec.icon, descriptor: `${spec.prefix ?? ''}${plural(count, spec.noun)}` };
}

// Filled accent tile — distinct from the white `LogoTile` so a router marker never reads as a data card.
const ControlFlowIconTile = ({ Icon, accent }: { Icon: LucideIcon; accent: string }) => (
  <span
    className="flex size-7 shrink-0 items-center justify-center rounded-md border"
    style={{
      borderColor: `color-mix(in srgb, ${accent} 40%, transparent)`,
      backgroundColor: `color-mix(in srgb, ${accent} 14%, var(--color-card))`,
      color: accent,
    }}
  >
    <Icon className="size-4" />
  </span>
);

// A control-flow processor as a compact card. It never wraps children — in the Dagre graph its
// branches fan out as labelled edges and reconverge at a merge node. This card is the fan-out marker.
const FlowSplitNode = ({ data }: { data: FlowCardData }) => {
  const ref = useStopPanOnControls();
  const isError = Boolean(data.isErrorPath);
  const accent = isError ? 'var(--color-destructive)' : (SECTION_ACCENT[data.section ?? ''] ?? 'var(--color-primary)');
  const { Icon, descriptor } = controlFlowPresentation(data);
  return (
    <div className={cn('group relative', data.appeared && APPEAR_ANIM)} ref={ref} style={{ width: FLOW_CARD_WIDTH }}>
      <NodeHandles />
      {data.flash ? <FlashPulse token={data.flashToken} /> : null}
      <div
        className={cn(
          'flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm transition-shadow hover:shadow-md',
          stepMetricsBorder(data.stepMetrics),
          cardRing(data)
        )}
      >
        {/* Routing condition at the TOP, as on leaf cards. */}
        {data.caseEditTarget ? <ConditionRow data={data} selected={data.conditionSelected} /> : null}
        {/* With metrics on, only an error path keeps its tint, as leaf cards leave theirs out. */}
        <div
          className="flex cursor-pointer items-center gap-2.5 px-3 py-2"
          style={data.stepMetrics && !isError ? undefined : headerTintStyle(accent)}
        >
          <ControlFlowIconTile accent={accent} Icon={Icon} />
          <span className="flex min-w-0 flex-1 flex-col">
            <ElementTooltip content={descriptor}>
              <span
                className="truncate text-caption leading-none font-medium tracking-wide uppercase"
                style={{ color: accent }}
              >
                {descriptor}
              </span>
            </ElementTooltip>
            <ElementTooltip content={data.label}>
              <span className="min-w-0 truncate text-body leading-tight font-semibold">{data.label}</span>
            </ElementTooltip>
          </span>
          {data.labelText ? <LabelBadge className="max-w-[32%]" label={data.labelText} /> : null}
          <LintBadge errors={data.lintErrors} />
          <DeprecatedBadge messages={data.deprecations} />
          <LoggedErrorsBadge group={data.loggedErrors} />
          <UnsavedDot show={data.unsaved} />
        </div>
        <InputStopRow data={data} isGroup />
        <StepMetricsRow metrics={data.stepMetrics} />
        {/* "Add case / Add input" footer row. Edit mode only. */}
        {data.addAction && data.onAddChild ? (
          <button
            className="nodrag nopan flex w-full cursor-pointer items-center justify-center gap-1.5 border-t border-dashed border-border/70 px-3 py-1.5 text-body-sm font-medium text-primary transition-colors hover:bg-primary/5"
            onClick={(e) => {
              e.stopPropagation();
              data.onAddChild?.();
            }}
            type="button"
          >
            <PlusIcon className="size-3.5" />
            {data.addAction.label}
          </button>
        ) : null}
      </div>
    </div>
  );
};

const JOIN_HINT = 'Join — branches reconverge here';

// The join point where a fan's branches reconverge; a filled primary-tint disc so it reads as a deliberate "join".
const FlowMergeNode = () => {
  const handle = { top: 16, transform: 'none' } as const;
  return (
    <div className="relative flex h-8 items-center justify-center" style={{ width: 48 }}>
      <Handle className={invisibleHandle} id="l" position={Position.Left} style={handle} type="target" />
      <Handle className={invisibleHandle} id="r" position={Position.Right} style={handle} type="source" />
      <Handle
        className={invisibleHandle}
        id="t"
        position={Position.Top}
        style={{ left: 24, transform: 'none' }}
        type="target"
      />
      {/* A switch's bypass comes up from below its cases. */}
      <Handle
        className={invisibleHandle}
        id="b"
        position={Position.Bottom}
        style={{ left: 24, transform: 'none' }}
        type="target"
      />
      <ElementTooltip content={JOIN_HINT}>
        <span
          aria-label={JOIN_HINT}
          className="flex size-8 items-center justify-center rounded-full border-2 text-primary shadow-sm"
          role="img"
          style={{
            borderColor: 'var(--color-primary)',
            backgroundColor: 'color-mix(in srgb, var(--color-primary) 12%, var(--color-background))',
          }}
        >
          <GitMerge className="size-4" />
        </span>
      </ElementTooltip>
    </div>
  );
};

// A "+" button at an edge's midpoint (edit mode) for inserting a step there.
const EdgeInsertButton = ({
  x,
  y,
  onInsert,
  zIndex,
}: {
  x: number;
  y: number;
  onInsert: () => void;
  zIndex?: number;
}) => (
  <EdgeLabelRenderer>
    <button
      aria-label="Insert a step"
      className="nodrag nopan pointer-events-auto absolute flex size-6 cursor-pointer items-center justify-center rounded-full border border-primary bg-background text-primary shadow-sm transition-colors hover:bg-primary hover:text-primary-foreground"
      onClick={onInsert}
      style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`, zIndex }}
      type="button"
    >
      <PlusIcon className="size-3.5" />
    </button>
  </EdgeLabelRenderer>
);

type FlowGraphEdgeData = {
  tone?: LinkTone;
  dashed?: boolean;
  label?: string;
  points?: { x: number; y: number }[];
  insertIndex?: number;
  dimmed?: boolean;
  emphasized?: boolean;
  faint?: boolean;
  onInsert?: () => void;
  /** Click the (condition) label to select+edit its case. */
  onLabelClick?: () => void;
  /** Where along the edge (0–1) the label sits; defaults to the midpoint. */
  labelT?: number;
  /** A faint, decorative "ghost" edge — drawn lighter. */
  ghost?: boolean;
  /** Stroke width from the messages per second it carries (metrics on). */
  rateWidth?: number;
  /** Messages pass along it (metrics on), so it moves. */
  flowing?: boolean;
};

type FlowPoint = { x: number; y: number };

const lerpPoint = (a: FlowPoint, b: FlowPoint, f: number): FlowPoint => ({
  x: a.x + (b.x - a.x) * f,
  y: a.y + (b.y - a.y) * f,
});

// The point at fraction `t` (0–1) of the polyline's arc length — so an edge label / "+" sits ON
// the line (a raw middle waypoint can sit well off a curved edge). t=0.5 = midpoint.
function polylinePointAt(points: { x: number; y: number }[], t = 0.5): { x: number; y: number } {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  const segLen = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  const total = segLen.reduce((a, b) => a + b, 0);
  let dist = total * Math.min(Math.max(t, 0), 1);
  for (let i = 0; i < segLen.length; i += 1) {
    if (dist <= segLen[i]) {
      return lerpPoint(points[i], points[i + 1], segLen[i] === 0 ? 0 : dist / segLen[i]);
    }
    dist -= segLen[i];
  }
  return points.at(-1) as { x: number; y: number };
}

// Smooth a polyline through Dagre's node-avoiding waypoints (quadratic segments via midpoints).
function smoothGraphPath(points: { x: number; y: number }[]): string {
  if (points.length < 2) {
    return '';
  }
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const mid = { x: (points[i].x + points[i + 1].x) / 2, y: (points[i].y + points[i + 1].y) / 2 };
    d += ` Q ${points[i].x} ${points[i].y} ${mid.x} ${mid.y}`;
  }
  const last = points.at(-1) as { x: number; y: number };
  return `${d} L ${last.x} ${last.y}`;
}

// An emphasized edge takes the highlight stroke — except error edges, which keep their own tone.
function edgeStroke(d: FlowGraphEdgeData | undefined, tone: LinkTone): string {
  if (d?.emphasized && tone !== 'error') {
    return HIGHLIGHT_STROKE;
  }
  if (d?.faint) {
    return 'var(--color-muted-foreground)';
  }
  return LINK_STROKE[tone];
}

// Opacity tiers: dimmed (unrelated to selection) < ghost (decorative) < faint (context line) < full strength.
function edgeOpacity(d: FlowGraphEdgeData | undefined): number {
  return d?.dimmed ? 0.25 : d?.ghost ? 0.4 : d?.faint ? 0.6 : 1;
}

type EdgeEndpoints = Pick<
  EdgeProps,
  'sourceX' | 'sourceY' | 'sourcePosition' | 'targetX' | 'targetY' | 'targetPosition'
>;
// `label` is where a condition label sits (often near its target); `insert` is the on-edge "+" (midpoint).
type EdgeGeometry = { path: string; label: FlowPoint; insert: FlowPoint };

// Routed through Dagre's waypoints when it has them, else a smooth-step path between the handles.
function graphEdgeGeometry(endpoints: EdgeEndpoints, d: FlowGraphEdgeData | undefined): EdgeGeometry {
  const dagrePts = d?.points;
  if (dagrePts && dagrePts.length >= 2) {
    // Cap Dagre's routed waypoints with the real handle endpoints for a clean attach.
    const pts = [
      { x: endpoints.sourceX, y: endpoints.sourceY },
      ...dagrePts.slice(1, -1),
      { x: endpoints.targetX, y: endpoints.targetY },
    ];
    return {
      path: smoothGraphPath(pts),
      label: polylinePointAt(pts, d?.labelT ?? 0.5),
      insert: polylinePointAt(pts, 0.5),
    };
  }
  const [path, x, y] = getSmoothStepPath({ ...endpoints, borderRadius: 10 });
  return { path, label: { x, y }, insert: { x, y } };
}

// Edge motion: light dots drift along a solid edge, a dashed one's dashes march. Slow on purpose.
const FLOW_DOT_GAP = 32;
const FLOW_DOT_SPEED = 28;
// One dash period, the distance React Flow's `dashdraw` keyframes move a dash.
const FLOW_DASH = '6 4';
const FLOW_DASH_SPEED = '0.6s';

// The dots: the edge's path again, dotted by round caps on zero-length dashes, its offset animated.
const FlowParticles = ({ path, width }: { path: string; width: number }) => (
  <path
    aria-hidden
    d={path}
    fill="none"
    pointerEvents="none"
    stroke="var(--color-background)"
    strokeDasharray={`0 ${FLOW_DOT_GAP}`}
    strokeLinecap="round"
    strokeOpacity={0.75}
    strokeWidth={Math.max(1.5, width * 0.55)}
  >
    <animate
      attributeName="stroke-dashoffset"
      dur={`${FLOW_DOT_GAP / FLOW_DOT_SPEED}s`}
      from={FLOW_DOT_GAP}
      repeatCount="indefinite"
      to={0}
    />
  </path>
);

function edgeDash(
  d: FlowGraphEdgeData | undefined,
  moving: boolean
): Pick<CSSProperties, 'strokeDasharray' | 'animation'> {
  if (!d?.dashed) {
    return {};
  }
  return moving
    ? { strokeDasharray: FLOW_DASH, animation: `dashdraw ${FLOW_DASH_SPEED} linear infinite` }
    : { strokeDasharray: '6 5' };
}

// Every edge in the Dagre DAG, routed through Dagre's waypoints so lines avoid nodes. No
// arrowheads — the left-to-right layout already reads as direction.
function FlowGraphEdge({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, data }: EdgeProps) {
  const d = data as FlowGraphEdgeData | undefined;
  const { path, label, insert } = graphEdgeGeometry(
    { sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition },
    d
  );
  const reducedMotion = useReducedMotion();
  const tone: LinkTone = d?.tone ?? 'muted';
  const width = (d?.rateWidth ?? 3) + (d?.emphasized ? 1 : 0);
  const moving = Boolean(d?.flowing && !d.dimmed && !reducedMotion);
  return (
    <>
      <BaseEdge
        path={path}
        style={{
          stroke: edgeStroke(d, tone),
          strokeWidth: width,
          opacity: edgeOpacity(d),
          ...edgeDash(d, moving),
        }}
      />
      {moving && !d?.dashed ? <FlowParticles path={path} width={width} /> : null}
      {d?.label ? (
        <LinkLabel
          d={{ label: d.label, dimmed: d.dimmed }}
          onClick={d.onLabelClick}
          // A labelled primary edge's label IS a routing condition (flow edges are unlabelled), so
          // render it in the warning tone like the condition chips, not primary-blue. Line stays primary.
          tone={tone === 'primary' ? 'condition' : tone}
          x={label.x}
          // When an on-edge "+" shares this midpoint, lift the label clear so the two don't overprint.
          y={d?.onInsert ? label.y - 18 : label.y}
        />
      ) : null}
      {d?.onInsert ? <EdgeInsertButton onInsert={d.onInsert} x={insert.x} y={insert.y} zIndex={1001} /> : null}
    </>
  );
}

export const flowNodeTypes = {
  flowCard: FlowCardNode,
  flowInsert: FlowInsertNode,
  flowSplit: FlowSplitNode,
  flowMerge: FlowMergeNode,
};

export const flowEdgeTypes = {
  flowGraphEdge: FlowGraphEdge,
};
