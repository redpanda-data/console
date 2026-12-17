'use client';

import { useFieldControl } from '@ui-sdk/react/field';
import { Switch as SwitchPrimitive, SwitchThumb } from '@ui-sdk/react/switch';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';

import { commitAgentChange } from '../lib/commit-agent-change';
import { cn, type SharedProps } from '../lib/utils';

const switchVariants = cva(
  'peer group/switch aria-invalid:!border-destructive relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-transparent shadow-xs outline-none transition-all after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:ring-invalid data-disabled:cursor-not-allowed data-checked:not-data-disabled:bg-selected data-disabled:bg-surface-disabled data-unchecked:not-data-disabled:bg-input data-disabled:opacity-50 data-unchecked:hover:not-data-disabled:bg-input-hover motion-reduce:transition-none',
  {
    variants: {
      size: {
        sm: 'h-3.5 w-6',
        md: 'h-[1.15rem] w-8',
      },
    },
    defaultVariants: {
      size: 'md',
    },
  }
);

type SwitchProps = ComponentProps<typeof SwitchPrimitive> & SharedProps & VariantProps<typeof switchVariants>;

function Switch(allProps: SwitchProps) {
  const { className, testId, size, checked, onCheckedChange, ...props } = allProps;
  const field = useFieldControl({ id: props.id });
  // Preserve Console's explicitly controlled empty form value.
  const checkedOverride = 'checked' in allProps ? (checked ?? false) : undefined;

  return (
    <SwitchPrimitive
      checked={checkedOverride}
      className={cn(switchVariants({ size }), className)}
      data-size={size ?? 'md'}
      data-slot="switch"
      data-testid={testId}
      {...(field ? field.props(props) : props)}
      disabled={props.disabled || field?.disabled}
      onCheckedChange={(next, details) => commitAgentChange(onCheckedChange, next, details)}
    >
      <SwitchThumb
        className={cn(
          'pointer-events-none block rounded-full bg-background ring-0 transition-transform data-checked:translate-x-[calc(100%-2px)] data-unchecked:translate-x-0 data-checked:bg-selected-foreground motion-reduce:transition-none',
          size === 'sm' ? 'size-3' : 'size-4'
        )}
        data-slot="switch-thumb"
      />
    </SwitchPrimitive>
  );
}

export type { SwitchProps };
export { Switch, switchVariants };
