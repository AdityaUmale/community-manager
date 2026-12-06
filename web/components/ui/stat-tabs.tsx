'use client';

import Link from 'next/link';
import type { KeyboardEvent, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { RollingNumber } from './number-flow';

type Tone = 'accent' | 'warning' | 'success' | 'neutral';

const DOT: Record<Tone, string> = {
  accent: 'bg-accent',
  warning: 'bg-warning',
  success: 'bg-success',
  neutral: 'bg-fg-4',
};

export interface StatTab {
  id: string;
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: Tone;
  /** Nothing to show: the tab stays, faded, and can't be picked. */
  disabled?: boolean;
}

/**
 * Numbers that are also the tabs, after Dub's analytics tabs: one strip split into cells, each a
 * colored square and its label, a large figure and a note; the open one has a bar along its foot.
 * Sits at the top of the card whose content it switches. One Tab stop; arrows move.
 */
export function StatTabs({ label, tabs, value, onChange, controls }: { label: string; tabs: StatTab[]; value: string; onChange: (id: string) => void; controls?: string }) {
  const enabled = tabs.filter((t) => !t.disabled);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step || !enabled.length) return;
    e.preventDefault();
    const group = e.currentTarget;
    const at = enabled.findIndex((t) => t.id === value);
    const next = enabled[(at + step + enabled.length) % enabled.length];
    onChange(next.id);
    requestAnimationFrame(() => group.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next.id)}"]`)?.focus());
  }

  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn('grid grid-cols-2 gap-px border-b border-border bg-border', tabs.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-4')}>
      {tabs.map((t, i) => {
        const selected = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            data-tab={t.id}
            aria-selected={selected}
            aria-controls={controls}
            tabIndex={selected ? 0 : -1}
            disabled={t.disabled}
            onClick={() => onChange(t.id)}
            className={cn(
              CELL,
              // Two to a row on phones; an odd last one spans the row.
              i === tabs.length - 1 && tabs.length % 2 === 1 && 'max-md:col-span-2',
              selected ? 'bg-surface' : 'hover:bg-surface-2/60',
              t.disabled && 'cursor-default hover:bg-surface [&>*:not(:last-child)]:opacity-45',
            )}
          >
            <StatBody stat={t} />
            <span aria-hidden className={cn('absolute inset-x-0 bottom-0 h-0.5 bg-accent transition-transform duration-150', !selected && 'translate-y-[3px]')} />
          </button>
        );
      })}
    </div>
  );
}

const CELL = 'relative flex min-w-0 flex-col gap-1 overflow-hidden bg-surface px-4 py-3 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)] focus-visible:ring-inset sm:px-6 sm:py-5';

function StatBody({ stat }: { stat: Pick<StatTab, 'label' | 'value' | 'note' | 'tone'> }) {
  return (
    <>
      <span className="flex items-center gap-2.5 text-sm font-medium text-fg-3">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-[2px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.1)]', DOT[stat.tone ?? 'neutral'])} />
        <span className="truncate">{stat.label}</span>
      </span>
      <span className="flex h-10 items-center text-2xl leading-none font-medium tracking-[-0.03em] text-fg tabular-nums sm:h-12 sm:text-3xl">{typeof stat.value === 'number' ? <RollingNumber value={stat.value} /> : stat.value}</span>
      {stat.note && <span className="truncate text-xs font-medium text-fg-3">{stat.note}</span>}
    </>
  );
}

export interface StatLink extends Omit<StatTab, 'disabled'> {
  href: string;
  /** Read after the figure by screen readers ("waiting"). */
  srLabel?: string;
  /** Nothing there: the cell fades back but still links. */
  dim?: boolean;
}

/**
 * The same strip as StatTabs, as links: one card split into cells that go somewhere. Two to a row
 * on phones (an odd last one spans the row), all in one row from 1024px.
 */
export function StatLinks({ label, stats }: { label: string; stats: StatLink[] }) {
  return (
    <ul aria-label={label} className="card reveal grid grid-cols-2 gap-px overflow-hidden bg-border lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {stats.map((s, i) => (
        <li key={s.id} className={cn('flex min-w-0', i === stats.length - 1 && stats.length % 2 === 1 && 'max-lg:col-span-2')}>
          <Link href={s.href} aria-label={`${s.label}: ${s.value}${s.srLabel ? ` ${s.srLabel}` : ''}`} className={cn(CELL, 'press w-full hover:bg-surface-2/60', s.dim && '[&>*]:opacity-55')}>
            <StatBody stat={s} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
