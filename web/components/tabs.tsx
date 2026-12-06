'use client';

import type { LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

/**
 * A row of views with counts (Inbox kinds, Feedback views, Answers filters, how to add docs), as a
 * segmented control: the Kargul calendar design's gray track with the picked view raised in white
 * and quiet counts, and Dub's toggle group, where the white piece slides to the view you pick.
 * One Tab stop; the arrow keys move between views. On narrow screens the row scrolls, with a fade
 * at the cut edge.
 */
export function Tabs({
  label,
  value,
  tabs,
  onChange,
  className,
}: {
  label: string;
  value: string;
  tabs: { id: string; label: string; count?: number | null; icon?: LucideIcon }[];
  onChange: (id: string) => void;
  className?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  // Where the white piece sits; null until measured, when the picked tab draws its own.
  const [piece, setPiece] = useState<{ left: number; width: number } | null>(null);
  // It only slides once it has been placed, so it doesn't fly in on load.
  const [placed, setPlaced] = useState(false);
  // Moved with the arrow keys, it jumps: keyboard actions are repeated too often to wait on motion.
  const [byKeyboard, setByKeyboard] = useState(false);

  useLayoutEffect(() => {
    const box = track.current;
    if (!box) return;
    function measure() {
      const tab = box?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`);
      setPiece(tab ? { left: tab.offsetLeft, width: tab.offsetWidth } : null);
    }
    measure();
    // Counts arrive after the first paint and change a tab's width.
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    for (const tab of box.querySelectorAll('[data-tab]')) observer.observe(tab);
    return () => observer.disconnect();
  }, [value, tabs]);
  useEffect(() => {
    if (piece && !placed) requestAnimationFrame(() => setPlaced(true));
  }, [piece, placed]);

  // On a narrow screen the row scrolls; keep the picked tab in sight, as when a link opens a later one.
  useEffect(() => {
    const box = row.current;
    const tab = box?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`);
    if (!box || !tab) return;
    if (tab.offsetLeft < box.scrollLeft || tab.offsetLeft + tab.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = tab.offsetLeft - 16;
  }, [value]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setByKeyboard(true);
    // React clears currentTarget after the handler, so keep the element for the next frame.
    const group = e.currentTarget;
    const at = tabs.findIndex((t) => t.id === value);
    const next = tabs[(at + step + tabs.length) % tabs.length];
    onChange(next.id);
    requestAnimationFrame(() => group.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next.id)}"]`)?.focus());
  }

  return (
    <div ref={row} className={cn('max-w-full overflow-x-auto [scrollbar-width:none] [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)] sm:mask-none', className)}>
      <div
        ref={track}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        onPointerDown={() => setByKeyboard(false)}
        className="relative isolate flex h-8 w-max items-center gap-0.5 rounded-[10px] bg-surface-2 p-[3px] shadow-[inset_0_0_0_1px_var(--border)] pointer-coarse:h-10"
      >
        {piece && (
          <span
            aria-hidden
            className={cn('absolute inset-y-[3px] left-0 -z-10 rounded-[7px] bg-surface shadow-control', placed && !byKeyboard && 'transition-[translate,width] duration-[250ms] ease-[var(--spring-segmented)] motion-reduce:transition-none')}
            style={{ width: piece.width, translate: `${piece.left}px 0` }}
          />
        )}
        {tabs.map((t) => {
          const selected = value === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              data-tab={t.id}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(t.id)}
              className={cn(
                'flex h-full shrink-0 items-center gap-1.5 rounded-[7px] px-2.5 text-sm font-medium whitespace-nowrap outline-none transition-colors duration-150 [font-feature-settings:"salt"_1] focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)]',
                selected ? 'text-fg' : 'text-fg-3 hover:text-fg',
                selected && !piece && 'bg-surface shadow-control',
              )}
            >
              {t.icon && <t.icon className={cn('size-3.5 shrink-0', selected ? 'text-fg-2' : 'text-fg-4')} aria-hidden />}
              {t.label}
              {t.count !== undefined && t.count !== null && <span className={cn('text-xs tabular-nums', selected ? 'text-fg-3' : 'text-fg-4')}>{t.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
