'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Icon } from './ui/icon';

const MEDIUM = '(min-width: 768px)';

/** Whether a table fits (768px and up); phones get a stacked list instead. False on the server. */
export function useTableFits(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(MEDIUM);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(MEDIUM).matches,
    () => false,
  );
}

export interface Column<T> {
  key: string;
  label: string;
  /** Width, alignment and when to hide, for the header and every cell (`w-28 text-right max-lg:hidden`). */
  className?: string;
  cell: (row: T) => ReactNode;
}

/**
 * Rows of items, after the Kargul calendar design's documents table and Dub's links table: a gray
 * header, rows ruled only between them, and a main column with a lead (an icon tile or an
 * avatar), the title and a gray line under it, so who and where don't need columns of their own.
 * An arrow shows on the row under the pointer. The `primary` column holds the row's button, so
 * each row is one Tab stop (then j/k or arrows, from useSelection) and a click anywhere on the
 * row opens it. Below 768px the columns don't fit, so each row becomes a stacked line drawn by
 * `stacked`.
 */
export function DataTable<T extends { id: string }>({
  label,
  testId,
  rowTestId,
  columns,
  primary,
  stacked,
  rows,
  selected,
  onSelect,
  id,
}: {
  label: string;
  testId?: string;
  rowTestId?: string;
  columns: Column<T>[];
  /** The main column: its text is the row's button; `lead` goes before it and `meta` under it. */
  primary: { label: string; cell: (row: T) => ReactNode; title?: (row: T) => string; lead?: (row: T) => ReactNode; meta?: (row: T) => ReactNode };
  stacked: (row: T) => ReactNode;
  rows: T[];
  selected: string | null;
  onSelect: (id: string) => void;
  id?: string;
}) {
  const fits = useTableFits();
  const tabbable = (row: T, i: number) => row.id === selected || (!selected && i === 0);

  if (!fits)
    return (
      <ul id={id} aria-label={label} data-testid={testId} className="reveal flex flex-col">
        {rows.map((row, i) => (
          <li key={row.id} className="border-b border-border last:border-b-0">
            <button
              type="button"
              data-row-id={row.id}
              data-testid={rowTestId}
              aria-current={row.id === selected ? 'true' : undefined}
              tabIndex={tabbable(row, i) ? 0 : -1}
              onClick={() => onSelect(row.id)}
              className={cn('flex w-full min-w-0 items-start gap-3 px-4 py-3 text-left transition-colors duration-[120ms] focus-visible:-outline-offset-2', row.id === selected ? 'bg-nav-active' : 'hover:bg-surface-2/60')}
            >
              {stacked(row)}
            </button>
          </li>
        ))}
      </ul>
    );

  return (
    <table id={id} aria-label={label} data-testid={testId} className="reveal w-full table-fixed border-separate border-spacing-0 text-sm">
      <thead>
        <tr className="bg-surface-2/70">
          <th scope="col" className="h-10 border-b border-border pr-3 pl-4 text-left font-medium text-fg-3">
            {primary.label}
          </th>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={cn('h-10 border-b border-border px-3 text-left font-medium text-fg-3', c.className)}>
              {c.label}
            </th>
          ))}
          <th scope="col" className="h-10 w-11 border-b border-border">
            <span className="sr-only">Open</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => {
          const isSelected = row.id === selected;
          const meta = primary.meta?.(row);
          return (
            <tr key={row.id} onClick={() => onSelect(row.id)} className={cn('group/row cursor-pointer transition-colors duration-[120ms]', isSelected ? 'bg-nav-active' : 'hover:bg-surface-2/60')}>
              <td className="h-[60px] border-b border-border py-2 pr-3 pl-4 group-last/row:border-b-0">
                <div className="flex min-w-0 items-center gap-3">
                  {primary.lead?.(row)}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <button
                      type="button"
                      data-row-id={row.id}
                      data-testid={rowTestId}
                      aria-current={isSelected ? 'true' : undefined}
                      tabIndex={tabbable(row, i) ? 0 : -1}
                      title={primary.title?.(row)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(row.id);
                      }}
                      className="flex w-full min-w-0 items-center gap-2.5 rounded-sm text-left font-medium text-fg"
                    >
                      {primary.cell(row)}
                    </button>
                    {meta && (
                      <div className="dot-list flex min-w-0 items-center gap-1.5 overflow-hidden text-xs font-medium whitespace-nowrap text-fg-3">{meta}</div>
                    )}
                  </div>
                </div>
              </td>
              {columns.map((c) => (
                <td key={c.key} className={cn('h-[60px] truncate border-b border-border px-3 py-2 text-fg-2 group-last/row:border-b-0', c.className)}>
                  {c.cell(row)}
                </td>
              ))}
              <td className="h-[60px] border-b border-border pr-3 group-last/row:border-b-0">
                <Icon name="arrow-right" className={cn('ml-auto transition-opacity duration-150', isSelected ? 'text-accent' : 'opacity-0 group-hover/row:opacity-100')} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
