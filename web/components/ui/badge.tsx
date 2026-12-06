import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** Color means status, and the badge always carries the word too. */
const variants = {
  default: 'bg-accent-soft text-accent',
  secondary: 'border border-border bg-surface-2 text-fg-2',
  outline: 'border border-border bg-surface text-fg-2',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  destructive: 'bg-danger-soft text-danger',
} as const;

export type BadgeVariant = keyof typeof variants;

export function Badge({ className, variant = 'secondary', dot = false, children, ...props }: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant; dot?: boolean }) {
  return (
    <span className={cn('inline-flex h-5 shrink-0 items-center gap-1.5 rounded-[5px] px-1.5 text-xs font-medium whitespace-nowrap', variants[variant], className)} {...props}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}
