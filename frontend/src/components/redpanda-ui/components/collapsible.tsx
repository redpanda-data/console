'use client';

import {
  CollapsiblePanel as CollapsiblePanelPrimitive,
  Collapsible as CollapsiblePrimitive,
  CollapsibleTrigger as CollapsibleTriggerPrimitive,
} from '@ui-sdk/react/collapsible';

import type { ComponentProps } from 'react';

import { cn, type SharedProps } from '../lib/utils';

type CollapsibleProps = ComponentProps<typeof CollapsiblePrimitive> & SharedProps;

function Collapsible({ testId, ...props }: CollapsibleProps) {
  return <CollapsiblePrimitive data-slot="collapsible" data-testid={testId} {...props} />;
}

type CollapsibleTriggerProps = ComponentProps<typeof CollapsibleTriggerPrimitive>;

function CollapsibleTrigger({ className, ...props }: CollapsibleTriggerProps) {
  return (
    <CollapsibleTriggerPrimitive
      className={cn('cursor-pointer', className)}
      data-slot="collapsible-trigger"
      {...props}
    />
  );
}

type CollapsibleContentProps = ComponentProps<typeof CollapsiblePanelPrimitive> & SharedProps;

function CollapsibleContent({ testId, ...props }: CollapsibleContentProps) {
  return <CollapsiblePanelPrimitive data-slot="collapsible-content" data-testid={testId} {...props} />;
}

export {
  Collapsible,
  CollapsibleContent,
  type CollapsibleContentProps,
  type CollapsibleProps,
  CollapsibleTrigger,
  type CollapsibleTriggerProps,
};
