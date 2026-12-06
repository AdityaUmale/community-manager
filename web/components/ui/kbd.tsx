import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const tones = {
  default: 'bg-surface-2 text-fg-3 shadow-control',
  /** Inside a primary button. */
  'on-accent': 'border border-on-accent/25 bg-on-accent/15 text-on-accent',
} as const;

/**
 * A keyboard hint shown next to the action it triggers. Hints are hidden from screen readers
 * (the button's name is its action) and on touch screens, where there's no keyboard to press;
 * the shortcuts list passes `hint={false}` because there the keys are the content.
 */
export function Kbd({ children, className, tone = 'default', hint = true }: { children: ReactNode; className?: string; tone?: keyof typeof tones; hint?: boolean }) {
  return (
    <kbd
      aria-hidden={hint || undefined}
      className={cn('h-5 min-w-5 items-center justify-center rounded-[5px] px-1 font-sans text-xs font-medium', hint ? 'inline-flex pointer-coarse:hidden' : 'inline-flex', tones[tone], className)}
    >
      {children}
    </kbd>
  );
}
