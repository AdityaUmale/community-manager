'use client';

import { Check } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * Buttons after the Kargul calendar design: 30px, 8px corners, 14px / 500 text, 14px gray icons.
 * The primary is the accent gradient with a top highlight; the rest are white controls with a
 * hairline border, ghosts and soft red. Nothing moves when pressed; colors change.
 */
const variants = {
  /** The one primary action of a decision: Create issue, Post reply, Save. */
  default: 'accent-surface border-transparent hover:brightness-[1.06] active:brightness-[0.97] [&_[data-icon]]:text-on-accent [&_svg]:text-on-accent',
  /** Other likely actions beside the primary: Edit, Connect. A white control with a hairline border. */
  outline: 'border-border bg-surface text-fg [&_svg]:text-fg-4 hover:bg-surface-2 active:bg-surface-3 aria-expanded:bg-surface-2',
  /** A field-like trigger: filter menus, the range picker, the sidebar toggle. */
  raised: 'border-border bg-surface text-fg [&_svg]:text-fg-4 hover:bg-surface-2 active:bg-surface-3 aria-expanded:bg-surface-2',
  secondary: 'border-transparent bg-surface-2 text-fg [&_svg]:text-fg-4 hover:bg-surface-3 active:bg-surface-3',
  /** Skip, Cancel, overflow. */
  ghost: 'border-transparent text-fg-2 hover:bg-surface-2 hover:text-fg active:bg-surface-3 aria-expanded:bg-surface-2 aria-expanded:text-fg',
  /** Deleting or disconnecting, as a soft red button. */
  destructive: 'border-transparent bg-danger-soft text-danger hover:bg-[color-mix(in_srgb,var(--danger-soft)_70%,var(--danger)_14%)] [&_[data-icon]]:text-danger [&_svg]:text-danger',
  /** A destructive action that isn't the main one on screen. */
  'danger-ghost': 'border-transparent text-danger hover:bg-danger-soft [&_[data-icon]]:text-danger [&_svg]:text-danger',
} as const;

/** 30px controls; 28px for small ones and in dense rows; 36px for the big ones. */
const sizes = {
  sm: 'h-7 gap-1.5 px-1.5 text-sm pointer-coarse:h-9',
  md: 'h-[30px] gap-1.5 px-[11px] text-sm pointer-coarse:h-10',
  lg: 'h-9 gap-2 px-3.5 text-sm pointer-coarse:h-11',
  icon: 'size-[30px] pointer-coarse:size-10',
  'icon-sm': 'size-7 pointer-coarse:size-9',
} as const;

export type ButtonVariant = keyof typeof variants;

/** What Button reads from useMutation to show a run's result in itself. */
export interface ButtonMutation {
  pending: boolean;
  succeeded: number;
  failed: number;
}

/** How long a button says "Saved" after a run succeeds. */
const DONE_MS = 1_600;

/**
 * Given `mutation`, the button shows the run's result in itself, after beUI's and Aceternity's
 * stateful buttons: a spinner while it runs, then a check and `doneLabel` for a moment, keeping its
 * width; a failed run shakes it once (the message still shows beside it, from MutationStatus).
 */
export function Button({
  className,
  variant = 'default',
  size = 'md',
  loading = false,
  mutation,
  doneLabel = 'Saved',
  type = 'button',
  disabled,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: keyof typeof sizes; loading?: boolean; mutation?: ButtonMutation; doneLabel?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [done, setDone] = useState<{ width: number } | null>(null);
  const seen = useRef({ succeeded: mutation?.succeeded ?? 0, failed: mutation?.failed ?? 0 });
  const succeeded = mutation?.succeeded ?? 0;
  const failed = mutation?.failed ?? 0;

  useEffect(() => {
    if (succeeded === seen.current.succeeded) return;
    seen.current.succeeded = succeeded;
    setDone({ width: ref.current?.offsetWidth ?? 0 });
    const timer = setTimeout(() => setDone(null), DONE_MS);
    return () => clearTimeout(timer);
  }, [succeeded]);
  useEffect(() => {
    if (failed === seen.current.failed) return;
    seen.current.failed = failed;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    ref.current?.animate([{ translate: '0 0' }, { translate: '-4px 0' }, { translate: '4px 0' }, { translate: '-2px 0' }, { translate: '2px 0' }, { translate: '0 0' }], { duration: 360, easing: 'ease-out' });
  }, [failed]);

  const busy = loading || Boolean(mutation?.pending);
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn(
        'press relative inline-flex shrink-0 items-center justify-center rounded-md border bg-clip-padding font-medium whitespace-nowrap select-none [font-feature-settings:"salt"_1] focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[var(--ring-focus)] [&_svg:not([class*="size-"])]:size-3.5',
        // Pressed, it gives a little (Emil Kowalski): the interface heard the click.
        'duration-[120ms,120ms,120ms,120ms,120ms,160ms] active:scale-[0.97] disabled:pointer-events-none disabled:shadow-none',
        // A faded cobalt reads as muddy in dark mode, so a disabled primary turns neutral instead.
        variant === 'default' ? 'disabled:not-aria-busy:bg-surface-3 disabled:not-aria-busy:bg-none disabled:not-aria-busy:text-fg-3 disabled:not-aria-busy:shadow-[0_0_0_1px_var(--border)]' : 'disabled:opacity-45',
        variants[variant],
        sizes[size],
        busy && 'text-transparent!',
        className,
      )}
      // Keep its width while it says "Saved", so nothing next to it moves.
      style={done ? { minWidth: done.width } : undefined}
      {...props}
    >
      {done ? (
        <span role="status" className="inline-flex animate-[label-in_200ms_var(--ease-out)] items-center gap-1.5">
          <Check aria-hidden /> {doneLabel}
        </span>
      ) : (
        children
      )}
      {busy && <span aria-hidden className="absolute size-3.5 animate-spin rounded-full border-2 border-fg-3 border-r-transparent" />}
    </button>
  );
}
