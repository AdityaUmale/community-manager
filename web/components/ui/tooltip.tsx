'use client';

import { cloneElement, useEffect, useId, useRef, useState, type FocusEvent, type PointerEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

type Side = 'top' | 'bottom' | 'right';

/** The first tooltip waits a moment; one opened soon after another opens at once (as in statsnap). */
const OPEN_DELAY_MS = 400;
const WARM_MS = 300;
let warmUntil = 0;

type TriggerProps = {
  'aria-describedby'?: string;
  onPointerEnter?: (e: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (e: PointerEvent<HTMLElement>) => void;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onBlur?: (e: FocusEvent<HTMLElement>) => void;
};

/**
 * A short label for an icon-only control, shown on hover and keyboard focus. It's drawn in a
 * portal at a fixed position, so a scrolling sidebar or a card's rounded clip can't cut it off.
 * The control keeps its own aria-label; the tooltip only describes it, and never shows on touch.
 */
export function Tooltip({ label, side = 'top', shortcut, children }: { label: string; side?: Side; shortcut?: string; children: ReactElement<TriggerProps> }) {
  const id = useId();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [instant, setInstant] = useState(false);

  useEffect(() => () => clearTimeout(timer.current), []);

  function place(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    if (side === 'right') setAt({ x: r.right + 8, y: r.top + r.height / 2 });
    else if (side === 'bottom') setAt({ x: r.left + r.width / 2, y: r.bottom + 6 });
    else setAt({ x: r.left + r.width / 2, y: r.top - 6 });
  }

  function show(el: HTMLElement, now: boolean) {
    clearTimeout(timer.current);
    // Right after another tooltip, it shows at once and without fading in, so moving along a toolbar feels instant.
    const warm = Date.now() < warmUntil;
    setInstant(warm);
    if (now || warm) place(el);
    else timer.current = setTimeout(() => place(el), OPEN_DELAY_MS);
  }

  function hide() {
    clearTimeout(timer.current);
    if (at) warmUntil = Date.now() + WARM_MS;
    setAt(null);
  }

  const props = children.props;
  const trigger = cloneElement(children, {
    'aria-describedby': at ? id : props['aria-describedby'],
    onPointerEnter: (e) => {
      props.onPointerEnter?.(e);
      if (e.pointerType === 'mouse') show(e.currentTarget, false);
    },
    onPointerLeave: (e) => {
      props.onPointerLeave?.(e);
      hide();
    },
    onFocus: (e) => {
      props.onFocus?.(e);
      if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget, true);
    },
    onBlur: (e) => {
      props.onBlur?.(e);
      hide();
    },
  });

  return (
    <>
      {trigger}
      {at &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            style={{ left: at.x, top: at.y }}
            className={cn(
              'pointer-events-none fixed z-[60] flex items-center gap-1.5 rounded-md bg-tooltip px-2 py-1 text-xs font-medium whitespace-nowrap text-on-tooltip shadow-pop',
              !instant && 'animate-[fade-in_125ms_var(--ease-out)]',
              side === 'top' && '-translate-x-1/2 -translate-y-full',
              side === 'bottom' && '-translate-x-1/2',
              side === 'right' && '-translate-y-1/2',
            )}
          >
            {label}
            {shortcut && <kbd className="rounded-[4px] bg-white/15 px-1 py-px font-sans text-[11px] leading-none">{shortcut}</kbd>}
          </span>,
          document.body,
        )}
    </>
  );
}
