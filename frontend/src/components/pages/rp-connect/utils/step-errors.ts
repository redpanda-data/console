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

import type { StepBinding } from './step-metrics';

// Connect logs to `__redpanda.connect.logs` with the same `path` and `label` its metrics carry, so a
// log line finds its canvas node the way a metric series does.

/** One Connect log line, as the logs topic carries it. */
export type StepLogRecord = {
  /** Epoch ms. */
  time: number;
  level?: string;
  message?: string;
  path?: string;
  label?: string;
};

export type StepLogLevel = 'error' | 'warn';

/** A step's log lines that say the same thing, folded together. */
export type StepLogMessage = {
  level: StepLogLevel;
  /** The latest line's text. */
  text: string;
  count: number;
  lastTime: number;
};

/** A step's recent error and warning lines. */
export type StepErrorGroup = {
  /** Groups lines by node, or by path when no node matches. */
  key: string;
  /** The canvas node the lines came from; undefined for a path no node draws, or none. */
  nodeId?: string;
  beforeUpdate?: boolean;
  path?: string;
  label?: string;
  errors: number;
  warnings: number;
  lastTime: number;
  /** Most recent first. */
  messages: StepLogMessage[];
};

/** The node a log line came from. */
export type LogNodeOf = (path: string | undefined, label: string | undefined) => string | undefined;

function levelOf(level: string | undefined): StepLogLevel | undefined {
  const upper = level?.toUpperCase();
  if (upper === 'ERROR' || upper === 'FATAL') {
    return 'error';
  }
  return upper === 'WARN' || upper === 'WARNING' ? 'warn' : undefined;
}

export function isErrorRecord(record: StepLogRecord): boolean {
  return levelOf(record.level) === 'error' && Boolean(record.message?.trim());
}

// Lines that differ only in numbers or ids ("offset 12", "offset 13") say the same thing.
const VARYING = /\b(?:[0-9a-f]{8}-[0-9a-f-]{27,}|0x[0-9a-f]+|\d+(?:\.\d+)?)\b/gi;
const messageKey = (level: StepLogLevel, text: string): string => `${level}\u0000${text.replace(VARYING, '#')}`;

// A component path's parent: `root.pipeline.processors.2.catch.0` → `root.pipeline.processors.2.catch`.
const parentPath = (path: string): string | undefined => {
  const cut = path.lastIndexOf('.');
  return cut > 0 ? path.slice(0, cut) : undefined;
};

// Of the nodes bound to one path, the one a line names: its label's, and a resource's own card over
// the components that run it.
function pick(candidates: readonly StepBinding[], label: string | undefined): StepBinding | undefined {
  const pool = label ? candidates.filter((b) => b.label === label) : candidates;
  // All resources of a kind share a path. Without a unique label, no single node owns the line.
  if (!label && pool.some((b) => b.label !== pool[0]?.label)) {
    return;
  }
  return pool.find((b) => !b.resourceNodeId) ?? pool[0];
}

/** Finds a log line's node: the one at its path, else the nearest drawn step holding that path. */
export function logNodeIndex(bindings: ReadonlyMap<string, StepBinding>): LogNodeOf {
  const byPath = new Map<string, StepBinding[]>();
  for (const binding of bindings.values()) {
    byPath.set(binding.path, [...(byPath.get(binding.path) ?? []), binding]);
  }
  return (path, label) => {
    for (let at = path; at; at = parentPath(at)) {
      const candidates = byPath.get(at);
      if (candidates) {
        // An ancestor holds the line whatever its label, so only the line's own path matches on it.
        return pick(candidates, at === path ? label : undefined)?.nodeId;
      }
    }
  };
}

type GroupDraft = Omit<StepErrorGroup, 'messages'> & { byKey: Map<string, StepLogMessage> };

function newGroup(key: string, nodeId: string | undefined, record: StepLogRecord): GroupDraft {
  return {
    key,
    ...(nodeId ? { nodeId } : {}),
    ...(record.path ? { path: record.path } : {}),
    ...(record.label ? { label: record.label } : {}),
    errors: 0,
    warnings: 0,
    lastTime: record.time,
    byKey: new Map(),
  };
}

function foldMessage(byKey: GroupDraft['byKey'], level: StepLogLevel, text: string, time: number): void {
  const key = messageKey(level, text);
  const seen = byKey.get(key);
  if (!seen) {
    byKey.set(key, { level, text, count: 1, lastTime: time });
    return;
  }
  seen.count += 1;
  if (time >= seen.lastTime) {
    seen.lastTime = time;
    seen.text = text;
  }
}

function addLine(group: GroupDraft, level: StepLogLevel, text: string, time: number): void {
  if (level === 'error') {
    group.errors += 1;
  } else {
    group.warnings += 1;
  }
  group.lastTime = Math.max(group.lastTime, time);
  foldMessage(group.byKey, level, text, time);
}

// An earlier config could have a different component at exactly the same path.
function groupForRecord(groups: Map<string, GroupDraft>, record: StepLogRecord, nodeOf: LogNodeOf, sinceMs?: number) {
  const beforeUpdate = sinceMs !== undefined && record.time < sinceMs;
  const nodeId = beforeUpdate ? undefined : nodeOf(record.path, record.label);
  const labelKey = record.label ? `\u0000${record.label}` : '';
  const key = nodeId ?? `${beforeUpdate ? 'previous' : 'path'}:${record.path ?? ''}${labelKey}`;
  const group = groups.get(key) ?? newGroup(key, nodeId, record);
  if (beforeUpdate) {
    group.beforeUpdate = true;
  }
  groups.set(key, group);
  return group;
}

// Adds an error or warning line to its step's group; other levels are left out.
function addRecord(groups: Map<string, GroupDraft>, record: StepLogRecord, nodeOf: LogNodeOf, sinceMs?: number): void {
  const level = levelOf(record.level);
  const text = record.message?.trim();
  if (!(level && text)) {
    return;
  }
  addLine(groupForRecord(groups, record, nodeOf, sinceMs), level, text, record.time);
}

// Steps with errors first, each in pipeline order so a poll doesn't reshuffle them, then lines no
// node draws, by path.
function byConcern(order: readonly string[]) {
  const rank = new Map(order.map((id, i) => [id, i]));
  const rankOf = (g: StepErrorGroup) => (g.nodeId ? (rank.get(g.nodeId) ?? order.length) : order.length + 1);
  return (a: StepErrorGroup, b: StepErrorGroup): number =>
    Number(b.errors > 0) - Number(a.errors > 0) || rankOf(a) - rankOf(b) || (a.path ?? '').localeCompare(b.path ?? '');
}

/** The error and warning lines among `records`, by the step they came from; `order` is the canvas's node ids. */
export function groupStepErrors(
  records: readonly StepLogRecord[],
  nodeOf: LogNodeOf,
  order: readonly string[] = [],
  sinceMs?: number
): StepErrorGroup[] {
  const groups = new Map<string, GroupDraft>();
  for (const record of records) {
    addRecord(groups, record, nodeOf, sinceMs);
  }
  return [...groups.values()]
    .map(({ byKey, ...group }) => ({ ...group, messages: [...byKey.values()].sort((a, b) => b.lastTime - a.lastTime) }))
    .sort(byConcern(order));
}

/** A group's lines in a few words: `12 errors`, `3 warnings`, `2 errors, 1 warning`. */
export function errorCountText(group: Pick<StepErrorGroup, 'errors' | 'warnings'>): string {
  const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  return [
    group.errors > 0 ? plural(group.errors, 'error') : undefined,
    group.warnings > 0 ? plural(group.warnings, 'warning') : undefined,
  ]
    .filter(Boolean)
    .join(', ');
}
