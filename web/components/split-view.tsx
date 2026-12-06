'use client';

import { ArrowLeft } from 'lucide-react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Modal, type ModalNav } from '@/components/ui/modal';
import { useKeys } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

const WIDE = '(min-width: 1024px)';

/** Whether the list and the detail fit side by side. False on the server and on phones. */
export function useWide(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(WIDE);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

/**
 * Changes the address's query without asking the server for the page again: Next.js keeps
 * useSearchParams in step with the browser's history, so a tap shows the item at once, even
 * offline. `push` adds a history entry, so the browser's Back undoes the change.
 */
export function setQuery(pathname: string, query: URLSearchParams, mode: 'push' | 'replace' = 'replace'): void {
  const url = `${pathname}${query.size ? `?${query}` : ''}${window.location.hash}`;
  if (mode === 'push') window.history.pushState(null, '', url);
  else window.history.replaceState(null, '', url);
}

/**
 * The selected item lives in the URL (?item=), so links open it and Back returns to it.
 * On wide screens the first item is selected when none is; j/k and arrows move, Esc closes.
 * On a phone the open item covers the list like a page of its own, so opening it is a history
 * entry: the phone's Back gesture closes it instead of leaving the section.
 */
export function useSelection(ids: string[], { param = 'item', autoSelect = true, unlisted = false }: { param?: string; autoSelect?: boolean; /** A linked item not in the list still opens (its detail loads itself), as one past the rows the server sent. */ unlisted?: boolean } = {}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const wide = useWide();
  const fromUrl = params.get(param);
  const selected = fromUrl && (unlisted || ids.includes(fromUrl)) ? fromUrl : autoSelect && wide ? (ids[0] ?? null) : null;
  // Whether the open item was opened here on a phone, with its own history entry.
  const pushed = useRef(false);

  const select = useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (id) next.set(param, id);
      else next.delete(param);
      if (!id && pushed.current) {
        // Closing what was opened with its own entry: go back to the list's entry.
        pushed.current = false;
        window.history.back();
        return;
      }
      const opening = Boolean(id) && !params.get(param) && !wide;
      if (opening) pushed.current = true;
      setQuery(pathname, next, opening ? 'push' : 'replace');
    },
    [params, param, pathname, wide],
  );

  // Back (or anything else) closed the item.
  useEffect(() => {
    if (!fromUrl) pushed.current = false;
  }, [fromUrl]);

  const move = (step: number) => {
    if (!ids.length) return;
    const at = selected ? ids.indexOf(selected) : -1;
    const next = ids[Math.min(ids.length - 1, Math.max(0, at + step))];
    if (next) {
      select(next);
      // In a modal, focus stays in the modal; its row gets focus back when it closes.
      if (document.querySelector('[role="dialog"]')) return;
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(next)}"]`)?.focus({ preventScroll: false }));
    }
  };

  useKeys({
    j: () => move(1),
    arrowdown: () => move(1),
    k: () => move(-1),
    arrowup: () => move(-1),
    escape: () => select(null),
  });

  // Where the open item sits in the list, for a modal's "2 of 9" and its up and down buttons.
  const nav: ModalNav | undefined = selected && ids.includes(selected) ? { index: ids.indexOf(selected), total: ids.length, move } : undefined;

  return { selected, select, wide, nav };
}

/**
 * List on the left, the open item on the right; on narrow screens the item covers the list.
 * `modal`: the list (a table) keeps the full width and the open item opens in a modal over it,
 * closed with Esc, the close button or a click outside; focus goes back to its row.
 */
export function SplitView({
  list,
  detail,
  onClose,
  label,
  layout = 'split',
  selectedId = null,
  nav,
  actions,
}: {
  list: ReactNode;
  detail: ReactNode | null;
  onClose: () => void;
  label: string;
  layout?: 'split' | 'modal';
  selectedId?: string | null;
  /** In the modal layout: the open item's place in the list, from useSelection. */
  nav?: ModalNav;
  /** In the modal layout: buttons or links for the modal's top bar. */
  actions?: ReactNode;
}) {
  const wide = useWide();
  const panel = useRef<HTMLDivElement>(null);

  // On a phone the open item covers the page; start it at the top.
  useEffect(() => {
    if (detail && !wide) panel.current?.scrollTo({ top: 0 });
  }, [detail, wide]);

  if (layout === 'modal') return <ModalDetail list={list} detail={detail} onClose={onClose} label={label} selectedId={selectedId} nav={nav} actions={actions} />;

  return (
    <div className="grid min-h-0 gap-4 lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
      <div className="min-w-0">{list}</div>
      {detail && (
        <section
          ref={panel}
          aria-label={label}
          className={cn(
            'min-w-0',
            wide ? 'card sticky top-[80px] flex max-h-[calc(100dvh-104px)] flex-col overflow-y-auto' : 'fixed inset-0 z-40 overflow-y-auto bg-bg',
          )}
        >
          {!wide && (
            <div className="sticky top-0 z-10 flex h-[62px] items-center bg-bg/95 px-4 shadow-[inset_0_-1px_0_var(--border)] backdrop-blur">
              <Button variant="outline" onClick={onClose} className="-ml-1">
                <ArrowLeft className="size-3.5" aria-hidden /> Back
              </Button>
            </div>
          )}
          <div className={cn('flex flex-1 flex-col [&>*]:flex-1', !wide && 'p-4')}>{detail}</div>
        </section>
      )}
    </div>
  );
}

/** The list keeps the page; the open item is a modal over it (a sheet from the bottom on a phone). */
function ModalDetail({ list, detail, onClose, label, selectedId, nav, actions }: { list: ReactNode; detail: ReactNode | null; onClose: () => void; label: string; selectedId: string | null; nav?: ModalNav; actions?: ReactNode }) {
  const last = useRef<string | null>(null);
  if (selectedId) last.current = selectedId;
  return (
    <>
      {list}
      <Modal
        open={Boolean(detail)}
        onClose={onClose}
        label={label}
        nav={nav}
        actions={actions}
        onClosed={() => {
          const id = last.current;
          if (id) document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        }}
      >
        {detail}
      </Modal>
    </>
  );
}

/** Divided: one-line rows with rules between them. Cards: taller rows, each its own rounded box. */
type ListVariant = 'divided' | 'cards';

/** One row in a split-view list: a button that opens the item, with roving focus. */
export function ListRow({
  id,
  selected,
  tabbable,
  onSelect,
  children,
  testId,
  variant = 'divided',
}: {
  id: string;
  selected: boolean;
  tabbable?: boolean;
  onSelect: () => void;
  children: ReactNode;
  testId?: string;
  variant?: ListVariant;
}) {
  return (
    <div role="listitem">
    <button
      type="button"
      data-row-id={id}
      data-testid={testId}
      aria-current={selected ? 'true' : undefined}
      tabIndex={(tabbable ?? selected) ? 0 : -1}
      onClick={onSelect}
      className={cn(
        'flex w-full min-w-0 items-start gap-3 text-left transition-colors duration-150 focus-visible:-outline-offset-2',
        variant === 'cards' ? 'rounded-lg border px-3 py-3' : 'px-3 py-2.5',
        variant === 'cards' && (selected ? 'border-accent/30 bg-accent-soft' : 'border-transparent hover:bg-surface-2'),
        variant === 'divided' && (selected ? 'bg-accent-soft' : 'hover:bg-surface-2'),
      )}
    >
      {children}
    </button>
    </div>
  );
}

/** The bordered box a split-view list sits in. Rows use roving focus: one Tab stop, then j/k or arrows. */
export function ListBox({ children, label, testId, variant = 'divided' }: { children: ReactNode; label: string; testId?: string; variant?: ListVariant }) {
  return (
    <div
      role="list"
      aria-label={label}
      data-testid={testId}
      className={cn('card overflow-hidden', variant === 'cards' ? 'flex flex-col gap-1 p-2' : 'divide-y divide-border')}
    >
      {children}
    </div>
  );
}
