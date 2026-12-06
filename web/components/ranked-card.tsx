'use client';

import { useState, type ReactNode } from 'react';
import { Tabs } from './tabs';
import { BarList, type BarRow } from './ui/bar-list';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Modal } from './ui/modal';

/** Rows the card shows; the rest are a "View all" away. */
const CARD_ROWS = 6;

/**
 * A ranked list in a card of fixed height, after Dub's analytics cards (analytics-card.tsx,
 * redrawn): the title and small tabs in the header, the column names under it, six rows, and when
 * there are more, a fade over the last ones with "View all" in the middle, which opens the whole
 * list with a search and every row's share. Two of them side by side always match.
 */
export function RankedCard<T extends string>({
  title,
  tabs,
  tab,
  onTab,
  head,
  unit,
  note,
  rows,
  total,
  color,
  empty,
}: {
  title: string;
  tabs?: { id: T; label: string }[];
  tab?: T;
  onTab?: (id: T) => void;
  /** The column names: what the rows are, and what the figure counts. */
  head: string;
  unit: string;
  /** In place of `head` for a while ("Grouping 12 new questions…"). */
  note?: ReactNode;
  rows: BarRow[];
  /** What each row's share is of; none for a list without shares (increases). */
  total?: number;
  color: string;
  empty: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const found = q ? rows.filter((r) => r.label.toLowerCase().includes(q)) : rows;

  return (
    <>
      <section aria-label={title} className="card reveal relative flex h-[360px] min-w-0 flex-col overflow-hidden max-sm:h-[400px]">
        <header className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border py-2.5 pr-2.5 pl-4">
          <h3 className="min-w-0 truncate text-sm font-semibold text-fg">{title}</h3>
          {tabs && tab && onTab && <Tabs className="shrink-0 mask-none!" label={`${title}: show`} value={tab} tabs={tabs} onChange={(id) => onTab(id as T)} />}
        </header>
        <div className="flex items-center justify-between gap-3 px-6 pt-3 pb-1 text-xs font-medium text-fg-4">
          <span className="min-w-0 truncate">{note ?? head}</span>
          <span aria-hidden>{unit}</span>
        </div>
        <div className="min-h-0 flex-1 px-2 pb-2">{rows.length ? <BarList label={title} rows={rows.slice(0, CARD_ROWS)} total={total} color={color} /> : empty}</div>
        {rows.length > CARD_ROWS && (
          <div className="absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-surface from-35% to-transparent pt-16 pb-4">
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              View all {rows.length}
            </Button>
          </div>
        )}
      </section>
      <Modal open={open} onClose={() => setOpen(false)} label={title} width="md">
        <div className="flex flex-col gap-2 p-4">
          <Input type="search" aria-label={`Search ${title.toLowerCase()}`} placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          <div aria-hidden className="flex items-center justify-between px-4 pt-2 text-xs font-medium text-fg-4">
            <span>{head}</span>
            <span>{unit}</span>
          </div>
          <div className="max-h-[55vh] overflow-y-auto">
            {found.length ? <BarList label={title} rows={found} total={total} color={color} showShare /> : <p className="px-4 py-8 text-center text-sm text-fg-3">Nothing matches “{query.trim()}”.</p>}
          </div>
        </div>
      </Modal>
    </>
  );
}
