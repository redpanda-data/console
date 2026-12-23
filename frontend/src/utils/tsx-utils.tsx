/**
 * Copyright 2022 Redpanda Data, Inc.
 *
 * Use of this software is governed by the Business Source License
 * included in the file https://github.com/redpanda-data/redpanda/blob/dev/licenses/bsl.md
 *
 * As of the Change Date specified in that file, in accordance with
 * the Business Source License, use of this software will be governed
 * by the Apache License, Version 2.0
 */

import { CopyIcon, DownloadIcon, InfoIcon } from 'components/icons';
import { SkeletonText } from 'components/redpanda-ui/components/skeleton';
import { ToggleGroup, ToggleGroupItem } from 'components/redpanda-ui/components/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/redpanda-ui/components/tooltip';
import { motion } from 'motion/react';
import React, { Component, type CSSProperties, useEffect, useId, useState } from 'react';

import { animProps } from './animation-props';
import { objToKv } from './display-utils';
import { toJson } from './json-utils';
import { closeToast, showToast, updateToast } from './toast.utils';
import { prettyMilliseconds, simpleUniqueId } from './utils';
import type { TimestampDisplayFormat } from '../state/ui';

export function TimestampDisplay({
  unixEpochMillisecond: ts,
  format,
}: {
  unixEpochMillisecond: number;
  format: TimestampDisplayFormat;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (format !== 'relative') {
      return;
    }
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [format]);

  return <span>{formatTimestamp(ts, format)}</span>;
}

function formatTimestamp(ts: number, format: TimestampDisplayFormat): string {
  switch (format) {
    case 'unixTimestamp':
      return new Date(ts).toUTCString();
    case 'onlyDate':
      return new Date(ts).toLocaleDateString();
    case 'onlyTime':
      return new Date(ts).toLocaleTimeString();
    case 'unixMillis':
      return ts.toString();
    case 'relative':
      return `${prettyMilliseconds(Date.now() - ts, { compact: true })} ago`;
    case 'default':
    default:
      // format 'default' -> locale datetime
      return new Date(ts).toLocaleString();
  }
}

function withChildId(child: React.ReactNode, id: string): React.ReactElement {
  // biome-ignore lint/style/useObjectSpread: ReactNode cannot be spread safely
  const newChild = Object.assign({}, child) as { props?: Record<string, unknown> };
  newChild.props = {};
  Object.assign(newChild.props, (child as { props?: Record<string, unknown> }).props, { id });
  return newChild as React.ReactElement;
}

const style_flexColumn: CSSProperties = { display: 'flex', flexDirection: 'column' };
export const Label = (p: {
  text: string;
  textSuffix?: React.ReactNode;
  className?: string;
  style?: CSSProperties;
  children?: React.ReactNode;
  required?: boolean;
  /** Id of the labellable control inside `children`. When set, the child is rendered as-is. */
  htmlFor?: string;
}) => {
  const [generatedId] = useState(() => simpleUniqueId(p.text));
  const id = p.htmlFor ?? generatedId;

  const child: React.ReactNode = p.children ?? <React.Fragment />;

  const renderedChild = p.htmlFor === undefined ? withChildId(child, id) : child;

  const divStyle = p.style ? { ...p.style, ...style_flexColumn } : p.style;

  const labelClasses = ['labelText'];
  if (p.required) {
    labelClasses.push('required');
  }

  return (
    <div className={p.className} style={divStyle}>
      <div className={labelClasses.join(' ')}>
        <label htmlFor={id}>{p.text}</label> {p.textSuffix}
      </div>
      <div>{renderedChild}</div>
    </div>
  );
};

export const InfoText = (p: {
  tooltip: React.ReactNode;
  children?: React.ReactNode;
  tooltipOverText?: boolean;

  iconColor?: string;
  iconSize?: string;
  icon?: React.ReactNode;

  maxWidth?: string;
  align?: 'center' | 'left';
  placement?: 'top' | 'bottom' | 'left' | 'right';

  gap?: string;
  transform?: string;
}) => {
  const overlay =
    p.maxWidth || p.align ? <div style={{ maxWidth: p.maxWidth, textAlign: p.align }}>{p.tooltip}</div> : p.tooltip;

  const size = p.iconSize ?? '14px';
  const gap = p.gap ?? '4px';

  const color = p.iconColor ?? 'var(--color-subtle)';
  const placement = p.placement ?? 'top';

  const icon = (
    <span
      style={{
        color,
        display: 'inline-flex',
        boxSizing: 'content-box',
        width: size,
        height: size,
        marginLeft: gap,
        transform: p.transform,
      }}
    >
      {p.icon ?? <InfoIcon />}
    </span>
  );

  const tooltip = (
    <Tooltip>
      <TooltipTrigger render={<span style={{ display: 'inline-flex', alignItems: 'center' }} />}>
        {p.tooltipOverText === true ? p.children : null}
        {icon}
      </TooltipTrigger>
      <TooltipContent side={placement}>{overlay}</TooltipContent>
    </Tooltip>
  );

  if (p.tooltipOverText === true) {
    return tooltip;
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
      {p.children}
      {tooltip}
    </span>
  );
};

export function OptionGroup<T extends string>(p: {
  label: string;
  options: { [key: string]: string };
  value: T;
  onChange: (value: T) => void;
  children?: never;
  style?: CSSProperties;
}) {
  const captionId = useId();

  return (
    <div>
      <div className="labelText" id={captionId}>
        {p.label}
      </div>
      <div>
        <ToggleGroup
          aria-labelledby={captionId}
          onValueChange={([next]) => {
            // Single-select: ignore the deselect that toggling the active segment reports.
            if (next !== undefined && next !== p.value) {
              p.onChange(next as T);
            }
          }}
          value={[p.value]}
          variant="outline"
        >
          {objToKv(p.options).map((kv) => (
            <ToggleGroupItem key={kv.key} value={String(kv.value)}>
              {kv.key}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    </div>
  );
}

type StatusIndicatorProps = {
  identityKey: string;
  fillFactor: number;
  statusText: string;
  bytesConsumed?: string;
  messagesConsumed?: string;
  progressText: string;
};

export class StatusIndicator extends Component<StatusIndicatorProps, { showWaitingText: boolean }> {
  toastRef: string | null = null;
  dismissed = false;

  timerHandle: NodeJS.Timeout;
  lastUpdateTimestamp: number;

  state = { showWaitingText: false };

  constructor(p: StatusIndicatorProps) {
    super(p);

    // Periodically check if we got any new messages. If not, show a different text after some time
    this.lastUpdateTimestamp = Date.now();
    const waitMessageDelay = 3000;
    this.timerHandle = setInterval(() => {
      const age = Date.now() - this.lastUpdateTimestamp;
      if (age > waitMessageDelay) {
        this.setState({ showWaitingText: true });
      }
    }, 300);
  }

  componentDidMount() {
    this.lastUpdateTimestamp = Date.now();
    this.customRender();
  }

  lastPropsJson = '';
  lastProps = {};
  componentDidUpdate() {
    const curJson = toJson(this.props);
    if (curJson === this.lastPropsJson) {
      // changes to observables
      this.customRender();
      return;
    }

    this.lastPropsJson = curJson;

    this.lastUpdateTimestamp = Date.now();
    if (this.state.showWaitingText) {
      this.setState({ showWaitingText: false });
    }

    this.customRender();
  }

  componentWillUnmount() {
    clearInterval(this.timerHandle);
    if (this.toastRef) {
      closeToast(this.toastRef);
    }
    this.toastRef = null;
  }

  customRender() {
    if (this.dismissed) {
      return;
    }
    const indeterminate = this.props.statusText === 'Connecting';
    const percent = Math.round(this.props.fillFactor * 100);
    const showCounters = Boolean(this.props.bytesConsumed && this.props.messagesConsumed);

    // The toast description is a <p>, so this stays phrasing content (spans, no Progress).
    const content = (
      <span className="flex flex-col gap-1 text-body text-foreground">
        <span
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={indeterminate ? undefined : percent}
          className="block h-2 w-full overflow-hidden rounded-full bg-surface-subtle"
          role="progressbar"
        >
          <span
            className={
              indeterminate
                ? 'block h-full w-full animate-pulse rounded-full bg-primary'
                : 'block h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none'
            }
            style={indeterminate ? undefined : { width: `${percent}%` }}
          />
        </span>
        <span className="flex font-semibold">
          <span>
            {this.state.showWaitingText ? 'Redpanda Console is waiting for new messages...' : this.props.statusText}
          </span>
          <span className="ml-auto pl-8">{this.props.progressText}</span>
        </span>
        {showCounters ? (
          <span className="flex justify-between font-semibold">
            <span className="inline-flex items-center gap-2">
              <DownloadIcon color="var(--color-brand)" size={14} /> {this.props.bytesConsumed}
            </span>
            <span className="inline-flex items-center gap-2">
              <CopyIcon color="var(--color-brand)" size={14} /> {this.props.messagesConsumed} messages
            </span>
          </span>
        ) : null}
      </span>
    );

    if (this.toastRef === null) {
      this.toastRef = showToast({
        status: 'info',
        description: content,
        duration: null,
        // A closed progress toast stays closed for this search.
        onClose: () => {
          this.toastRef = null;
          this.dismissed = true;
        },
      });
    } else {
      updateToast(this.toastRef, { description: content });
    }
  }

  render() {
    return null;
  }
}

export class ZeroSizeWrapper extends Component<{
  width?: string;
  height?: string;
  justifyContent?: string;
  alignItems?: string;
  positionContentAbsolute?: boolean;
  transform?: string;
  wrapperStyle?: CSSProperties;
  children?: React.ReactNode;
}> {
  static readonly style: CSSProperties = {
    display: 'inline-flex',
    width: '0px',
    height: '0px',
    transform: 'translateY(-0.5px)',
    // zIndex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  };

  render() {
    const p = this.props;
    let style = ZeroSizeWrapper.style;
    if (p.width || p.height || p.justifyContent || p.alignItems || p.transform || p.wrapperStyle) {
      style = { ...style, ...p, ...p.wrapperStyle };
    }

    return (
      <span className="verticalCenter" style={style}>
        <span style={p.positionContentAbsolute ? { position: 'absolute' } : undefined}>{this.props.children}</span>
      </span>
    );
  }
}

const defaultSkeletonStyle = { margin: '2rem' };
export const DefaultSkeleton = (
  <motion.div {...animProps} key={'defaultSkeleton'} style={defaultSkeletonStyle}>
    <SkeletonText lines={8} width="full" />
  </motion.div>
);

// Single line, no wrapping; overflow shows an ellipsis.
const ellipsisSpanStyle: CSSProperties = {
  whiteSpace: 'nowrap',
  textOverflow: 'ellipsis',
  overflow: 'hidden',
  maxWidth: '100%',
  verticalAlign: 'text-bottom',
};
export const Ellipsis = (p: { children?: React.ReactNode; className?: string }) => (
  <span className={p.className} style={ellipsisSpanStyle}>
    {p.children}
  </span>
);

export const Code = (p: { children?: React.ReactNode; nowrap?: boolean }) => {
  const className = p.nowrap ? 'codeBox nowrap' : 'codeBox';
  return <span className={className}>{p.children}</span>;
};
