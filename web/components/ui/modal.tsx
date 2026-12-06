'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Icon } from './icon';
import { Tooltip } from './tooltip';

/** Moving through the list the modal was opened from: where this item sits, and a step either way. */
export interface ModalNav {
  index: number;
  total: number;
  move: (step: 1 | -1) => void;
}

/** How far a phone's sheet is pulled down before letting go closes it. */
const DRAG_CLOSE_PX = 96;
/** A flick faster than this (px per ms) closes it however short it was. */
const FLICK_VELOCITY = 0.11;

/**
 * A dialog after the Kargul calendar design (12px corners, a warm scrim, a sheet from the bottom on
 * a phone) and Dub's modal (a blurred backdrop, a handle to pull the phone sheet down). The top
 * bar names what's open and, when it came from a list, says which one ("2 of 9") with up and
 * down buttons to the neighbours, so the list can be worked through without closing it (j / k
 * too). It sits a little below the top rather than in the middle, so moving to a longer or shorter
 * item doesn't make it jump. It fades out as well as in.
 * `onEscape`, when given, closes it instead of the dialog's own Esc (a list that also binds Esc).
 */
export function Modal({
  open,
  onClose,
  label,
  nav,
  actions,
  width = 'md',
  onEscape,
  onClosed,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** What's open, in the top bar and for screen readers: "Feedback item", "Question". */
  label: string;
  nav?: ModalNav;
  /** Small buttons or links for the top bar, before the close button ("Open as a page"). */
  actions?: ReactNode;
  width?: 'sm' | 'md' | 'lg';
  onEscape?: () => void;
  /** After it closed, where focus goes back to (the row that opened it). */
  onClosed?: () => void;
  children: ReactNode;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number; at: number; pointer: number } | null>(null);

  // Phones: pulling the top bar down moves the sheet with the finger. Far enough, or a quick flick,
  // closes it (Emil Kowalski's momentum rule); pulling up meets more and more friction instead of a wall.
  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (drag.current) return; // a second finger doesn't take over the drag
    if (e.pointerType === 'mouse' || window.matchMedia('(min-width: 640px)').matches) return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    drag.current = { y: e.clientY, dy: 0, at: performance.now(), pointer: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!drag.current || e.pointerId !== drag.current.pointer || !sheet.current) return;
    const dy = e.clientY - drag.current.y;
    drag.current.dy = dy;
    const shown = dy >= 0 ? dy : -Math.pow(-dy, 0.6);
    sheet.current.style.transition = 'none';
    sheet.current.style.translate = `0 ${shown}px`;
  }
  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || e.pointerId !== current.pointer) return;
    drag.current = null;
    const el = sheet.current;
    if (!el) return;
    const velocity = current.dy / Math.max(1, performance.now() - current.at);
    el.style.transition = 'translate 240ms var(--ease-drawer)';
    el.style.translate = '';
    if (current.dy > DRAG_CLOSE_PX || (current.dy > 8 && velocity > FLICK_VELOCITY)) onClose();
  }

  // The page's shortcuts stand down inside a dialog, so j and k are handled here.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!nav || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const step = e.key === 'j' ? 1 : e.key === 'k' ? -1 : 0;
    if (!step) return;
    const el = e.target as HTMLElement;
    if (el.isContentEditable || el.closest('input, textarea, select, [role="menu"]')) return;
    e.preventDefault();
    nav.move(step);
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] data-[state=closed]:animate-[fade-out_150ms_var(--ease-out)] data-[state=open]:animate-[fade-in_200ms_var(--ease-out)]" />
        <Dialog.Content
          ref={sheet}
          aria-describedby={undefined}
          onKeyDown={onKeyDown}
          onEscapeKeyDown={(e) => {
            if (!onEscape) return;
            e.preventDefault();
            onEscape();
          }}
          onCloseAutoFocus={(e) => {
            if (!onClosed) return;
            e.preventDefault();
            onClosed();
          }}
          className={cn(
            'fixed z-50 flex flex-col overflow-hidden bg-surface shadow-[0_24px_48px_-12px_rgb(0_0_0/0.18),0_0_0_1px_var(--border)] outline-none',
            // Phones: a sheet from the bottom.
            'inset-x-0 bottom-0 max-h-[92dvh] rounded-t-2xl pb-[env(safe-area-inset-bottom)] data-[state=closed]:animate-[sheet-down_200ms_var(--ease-out)] data-[state=open]:animate-[sheet-up_300ms_var(--ease-drawer)]',
            // Larger screens: centered across, held near the top.
            'sm:inset-auto sm:top-[max(2rem,9dvh)] sm:left-1/2 sm:max-h-[min(84dvh,880px)] sm:w-[calc(100%-2rem)] sm:-translate-x-1/2 sm:rounded-xl sm:pb-0 sm:data-[state=closed]:animate-[modal-out_150ms_var(--ease-out)] sm:data-[state=open]:animate-[modal-in_200ms_var(--ease-out)]',
            width === 'sm' && 'sm:max-w-[440px]',
            width === 'md' && 'sm:max-w-[640px]',
            width === 'lg' && 'sm:max-w-[760px]',
          )}
        >
          <div onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} className="shrink-0 touch-none border-b border-border sm:touch-auto">
            <div aria-hidden className="flex justify-center pt-2 sm:hidden">
              <span className="h-1 w-10 rounded-full bg-border-strong" />
            </div>
            <div className="flex h-12 items-center gap-2 pr-2 pl-5 max-sm:h-11">
              <Dialog.Title className="min-w-0 truncate text-sm font-medium text-fg-3">{label}</Dialog.Title>
              {nav && nav.total > 1 && (
                <span className="shrink-0 text-xs font-medium text-fg-4 tabular-nums" aria-live="polite">
                  {nav.index + 1} of {nav.total}
                </span>
              )}
              <span className="ml-auto flex shrink-0 items-center gap-0.5">
                {nav && nav.total > 1 && (
                  <>
                    <Tooltip label="Previous" shortcut="K" side="bottom">
                      <Button variant="ghost" size="icon-sm" aria-label="Previous" disabled={nav.index <= 0} onClick={() => nav.move(-1)}>
                        <Icon name="arrow-left" className="rotate-90" />
                      </Button>
                    </Tooltip>
                    <Tooltip label="Next" shortcut="J" side="bottom">
                      <Button variant="ghost" size="icon-sm" aria-label="Next" disabled={nav.index >= nav.total - 1} onClick={() => nav.move(1)}>
                        <Icon name="arrow-left" className="-rotate-90" />
                      </Button>
                    </Tooltip>
                  </>
                )}
                {actions}
                {(nav || actions) && <span aria-hidden className="mx-1.5 h-4 w-px bg-border" />}
                <Tooltip label="Close" shortcut="Esc" side="bottom">
                  <Dialog.Close asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Close">
                      <X className="size-4" />
                    </Button>
                  </Dialog.Close>
                </Tooltip>
              </span>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A modal's key and value rows, as in the calendar design's request details. */
export function DetailList({ rows, className }: { rows: [string, ReactNode][]; className?: string }) {
  return (
    <dl className={cn('grid gap-3', className)}>
      {rows.map(([term, value]) => (
        <div key={term} className="flex items-start justify-between gap-4">
          <dt className="shrink-0 text-sm text-fg-3">{term}</dt>
          <dd className="min-w-0 text-right text-sm break-words text-fg">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The gray strip at a modal's foot, for the decision: a note on the left, the buttons on the right. */
export function ModalFooter({ note, children }: { note?: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-surface-2 px-5 py-3">
      {note && <span className="min-w-0 flex-1 text-xs font-medium text-fg-3">{note}</span>}
      <span className={cn('flex flex-wrap items-center gap-2', !note && 'ml-auto')}>{children}</span>
    </div>
  );
}
