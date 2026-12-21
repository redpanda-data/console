import { Separator as SeparatorPrimitive } from '@base-ui/react/separator';
import type { VariantProps } from 'class-variance-authority';
import type React from 'react';
import { cn, type SharedProps } from '../lib/utils';
import { separatorVariants } from './separator/variants';

const orientationClasses = {
  horizontal: 'h-px w-full',
  vertical: 'w-px self-stretch',
} as const;

const HEIGHT_UTILITY = /^!?(?:min-|max-)?h-|^!?size-/;
const WHITESPACE = /\s+/;
const VARIANT_PREFIX = /^.*:/;

const setsOwnHeight = (className: SeparatorProps['className']) =>
  typeof className === 'string' &&
  className.split(WHITESPACE).some((token) => HEIGHT_UTILITY.test(token.replace(VARIANT_PREFIX, '')));

export type SeparatorVariant = VariantProps<typeof separatorVariants>['variant'];

type SeparatorProps = React.ComponentProps<typeof SeparatorPrimitive> &
  SharedProps & {
    variant?: SeparatorVariant | undefined;
    /** `true` (default): decorative (`role="none"` + `aria-hidden`). `false`: native `role="separator"`. */
    decorative?: boolean | undefined;
  };

function Separator({
  className,
  orientation = 'horizontal',
  decorative = true,
  variant,
  testId,
  ...props
}: SeparatorProps) {
  const a11yProps = decorative ? { 'aria-hidden': true, role: 'none' as const } : {};
  return (
    <SeparatorPrimitive
      className={cn(
        separatorVariants({ variant }),
        orientationClasses[orientation],
        orientation === 'vertical' && setsOwnHeight(className) && 'self-center',
        className
      )}
      data-orientation={orientation}
      data-slot="separator"
      data-testid={testId}
      orientation={orientation}
      {...a11yProps}
      {...props}
    />
  );
}

export { Separator };
