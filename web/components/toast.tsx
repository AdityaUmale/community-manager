'use client';

import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { isTyping } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

export interface ToastInput {
  message: string;
  ok?: boolean;
  /** Work still running, such as "Filing…": stays until the next toast replaces it. */
  pending?: boolean;
  /** A link to what the action made, such as the new issue. */
  link?: { label: string; href: string };
  /** One follow-up, such as Undo or Retry. */
  action?: { label: string; run: () => void | Promise<void> };
}

/** How long a toast takes to leave. */
const TOAST_OUT_MS = 200;
/** Toasts shown at once; a fourth sends the oldest away. */
const MAX_TOASTS = 3;

type Shown = ToastInput & { id: number; leaving: boolean };

const ToastContext = createContext<(toast: ToastInput) => void>(() => {});

/** Shows the outcome of an action at the bottom of the screen (the top on phones), where it's seen wherever the button was. */
export function useToast() {
  return useContext(ToastContext);
}

/**
 * Toasts as a small stack, after BoardUI's toast store: several outcomes in a row each get their
 * own toast (up to three, the newest nearest the edge) instead of replacing each other. A pending
 * one ("Filing…") gives way to whatever comes next. How they move is `.toast-motion` in globals.css.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Shown[]>([]);
  const next = useRef(0);
  const removing = useRef(new Set<number>());

  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
  }, []);

  const show = useCallback(
    (toast: ToastInput) => {
      next.current += 1;
      const id = next.current;
      setToasts((all) => {
        const settled = all.map((t) => (t.pending && !t.leaving ? { ...t, leaving: true } : t));
        const live = settled.filter((t) => !t.leaving);
        const overflow = new Set(live.slice(0, Math.max(0, live.length - (MAX_TOASTS - 1))).map((t) => t.id));
        return [...settled.map((t) => (overflow.has(t.id) ? { ...t, leaving: true } : t)), { ...toast, id, leaving: false }];
      });
      // Long enough to read and press Undo; errors stay a little longer; pending work stays until it settles.
      // While the tab is hidden the clock waits, so a toast isn't gone before anyone could see it.
      function expire() {
        if (document.hidden) setTimeout(expire, 1_000);
        else dismiss(id);
      }
      if (!toast.pending) setTimeout(expire, toast.ok === false ? 12_000 : 8_000);
    },
    [dismiss],
  );

  // A toast on its way out stays mounted while it plays its exit, then goes.
  useEffect(() => {
    for (const t of toasts) {
      if (!t.leaving || removing.current.has(t.id)) continue;
      removing.current.add(t.id);
      setTimeout(() => {
        removing.current.delete(t.id);
        setToasts((all) => all.filter((x) => x.id !== t.id));
      }, TOAST_OUT_MS);
    }
  }, [toasts]);

  // ⌘Z runs the newest toast's Undo while it's showing. In a field, ⌘Z stays the field's own undo.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'z' || isTyping(e)) return;
      const newest = toasts.findLast((t) => !t.leaving);
      if (newest?.action?.label !== 'Undo') return;
      e.preventDefault();
      const run = newest.action.run;
      dismiss(newest.id);
      void run();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toasts, dismiss]);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {/* On phones the bottom of the screen holds a card's action bar, so toasts sit under the top bar instead, the newest on top. */}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-14 z-50 flex flex-col-reverse items-center gap-2 px-4 lg:top-auto lg:bottom-4 lg:flex-col">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.ok === false ? 'alert' : 'status'}
            data-testid="toast"
            data-leaving={toast.leaving || undefined}
            className={cn(
              'pointer-events-auto flex max-w-xl flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface py-2 pr-2 pl-3 text-sm text-fg shadow-pop',
              'toast-motion',
              toast.leaving && 'pointer-events-none',
            )}
          >
            {toast.pending ? (
              <span aria-hidden className="size-3 shrink-0 animate-spin rounded-full border-2 border-accent border-r-transparent" />
            ) : (
              <span aria-hidden className={cn('size-2 shrink-0 rounded-full', toast.ok === false ? 'bg-danger' : 'bg-success')} />
            )}
            <span className={cn(toast.ok === false && 'text-danger')}>{toast.message}</span>
            {toast.link && (
              <a className="font-medium text-accent hover:underline" href={toast.link.href} target="_blank" rel="noreferrer">
                {toast.link.label}
              </a>
            )}
            {toast.action && (
              <button
                type="button"
                className="press rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-accent-soft"
                onClick={() => {
                  const run = toast.action?.run;
                  dismiss(toast.id);
                  void run?.();
                }}
              >
                {toast.action.label}
              </button>
            )}
            <button type="button" aria-label="Close" className="press ml-auto grid size-6 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg" onClick={() => dismiss(toast.id)}>
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
