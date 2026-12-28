import { cva } from 'class-variance-authority';

/** Each variant owns its fill and keeps a 1px border; each size fills to its cap. */
export const cardVariants = cva('flex min-w-0 flex-col rounded-lg border border-solid text-card-foreground', {
  variants: {
    size: {
      sm: 'w-full max-w-sm gap-2 px-6 py-4',
      md: 'w-full max-w-md gap-4 px-8 py-6',
      lg: 'w-full max-w-lg gap-4 px-10 py-8',
      xl: 'w-full max-w-xl gap-6 px-12 py-10',
      full: 'w-full gap-4 px-8 py-6',
    },
    variant: {
      default: 'border-border bg-card shadow-elevated',

      muted: 'border-transparent bg-surface-muted',
      ghost: 'border-transparent bg-transparent text-inherit',
    },
    padding: {
      none: 'p-0',
    },
  },
  defaultVariants: {
    size: 'full',
    variant: 'default',
  },
});
