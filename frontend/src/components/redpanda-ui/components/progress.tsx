'use client';

import {
  ProgressIndicator as ProgressIndicatorPrimitive,
  ProgressLabel as ProgressLabelPrimitive,
  Progress as ProgressRoot,
  ProgressTrack as ProgressTrackPrimitive,
  ProgressValue as ProgressValuePrimitive,
} from '@ui-sdk/react/progress';
import { motion, type Transition } from 'motion/react';
import React from 'react';

import { cn, type SharedProps } from '../lib/utils';

const MotionProgressIndicator = motion.create(ProgressIndicatorPrimitive);

const INDETERMINATE_TRANSITION: Transition = {
  duration: 1.5,
  ease: 'easeInOut',
  repeat: Number.POSITIVE_INFINITY,
};

interface ProgressContextValue {
  value: number | null;
}

const ProgressContext = React.createContext<ProgressContextValue>({
  value: 0,
});

type ProgressProps = Omit<React.ComponentProps<typeof ProgressRoot>, 'children'> &
  SharedProps & { children?: React.ReactNode };

function Progress({ className, children, value, testId, ...props }: ProgressProps) {
  const contextValue = React.useMemo<ProgressContextValue>(() => ({ value: value ?? null }), [value]);
  const hasChildren = children !== undefined && children !== null;

  return (
    <ProgressContext.Provider value={contextValue}>
      <ProgressRoot
        className={cn(
          hasChildren
            ? 'flex flex-wrap items-center gap-3'
            : 'relative h-2 w-full overflow-hidden rounded-full bg-surface-subtle',
          className
        )}
        data-slot="progress"
        data-testid={testId}
        value={value}
        {...props}
      >
        {hasChildren ? (
          <>
            {children}
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </>
        ) : (
          <ProgressIndicator />
        )}
      </ProgressRoot>
    </ProgressContext.Provider>
  );
}

type ProgressTrackProps = React.ComponentProps<typeof ProgressTrackPrimitive> & SharedProps;

function ProgressTrack({ className, testId, ...props }: ProgressTrackProps) {
  return (
    <ProgressTrackPrimitive
      className={cn('relative h-2 w-full overflow-hidden rounded-full bg-surface-subtle', className)}
      data-slot="progress-track"
      data-testid={testId}
      {...props}
    />
  );
}

type ProgressIndicatorProps = React.ComponentProps<typeof ProgressIndicatorPrimitive> & SharedProps;

function ProgressIndicator({ className, testId, ...props }: ProgressIndicatorProps) {
  const { value } = React.useContext(ProgressContext);

  if (value === null) {
    return (
      <MotionProgressIndicator
        animate={{ x: ['-100%', '200%'] }}
        className={cn('h-full w-1/2 rounded-full bg-primary', className)}
        data-slot="progress-indicator"
        data-testid={testId}
        transition={INDETERMINATE_TRANSITION}
        {...(props as React.ComponentProps<typeof MotionProgressIndicator>)}
      />
    );
  }

  return (
    <ProgressIndicatorPrimitive
      className={cn('h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none', className)}
      data-slot="progress-indicator"
      data-testid={testId}
      {...props}
    />
  );
}

type ProgressLabelProps = React.ComponentProps<typeof ProgressLabelPrimitive> & SharedProps;

function ProgressLabel({ className, testId, ...props }: ProgressLabelProps) {
  return (
    <ProgressLabelPrimitive
      className={cn('text-label', className)}
      data-slot="progress-label"
      data-testid={testId}
      {...props}
    />
  );
}

type ProgressValueProps = React.ComponentProps<typeof ProgressValuePrimitive> & SharedProps;

function ProgressValue({ className, testId, ...props }: ProgressValueProps) {
  return (
    <ProgressValuePrimitive
      className={cn('ml-auto text-body text-subtle tabular-nums', className)}
      data-slot="progress-value"
      data-testid={testId}
      {...props}
    />
  );
}

export {
  Progress,
  ProgressIndicator,
  type ProgressIndicatorProps,
  ProgressLabel,
  type ProgressLabelProps,
  type ProgressProps,
  ProgressTrack,
  type ProgressTrackProps,
  ProgressValue,
  type ProgressValueProps,
};
