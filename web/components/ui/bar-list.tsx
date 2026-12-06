import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface BarRow {
  key: string;
  href: string;
  /** What sits in the 20px slot before the label: a platform's logo, the kind of item. */
  icon?: ReactNode;
  /** Plain text, so the full list can be searched. */
  label: string;
  /** A short tag after the label ("New", "+16", "Waiting for you"). */
  meta?: ReactNode;
  value: number;
  /** The figure as shown, when it isn't the plain number ("+16"). */
  display?: string;
}

/**
 * A ranked list after Dub's analytics lists (bar-list.tsx, redrawn): each 40px row is a link over
 * a light bar, its icon, its label and its figure. The bars are measured against the top row, so
 * the ranking reads at a glance; hovering slides the figure left and shows the row's true share of
 * `total`, and the full list (`showShare`) shows it on every row.
 * The tint is the series color of the chart above, so questions read blue and reports orange.
 */
export function BarList({ label, rows, total, color, showShare = false }: { label: string; rows: BarRow[]; total?: number; color: string; showShare?: boolean }) {
  // Without a total (a list of increases, say), there's no share to show.
  const shares = total !== undefined;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul aria-label={label} className="flex flex-col" style={{ '--bar': color } as CSSProperties}>
      {rows.map((r, i) => {
        const share = total ? Math.min(100, (r.value / total) * 100) : 0;
        const shareText = `${share < 1 && share > 0 ? '<1' : Math.round(share)}%`;
        const figure = r.display ?? r.value.toLocaleString('en-US');
        return (
          <li key={r.key}>
            <Link
              href={r.href}
              aria-label={`${r.label}: ${figure}${shares ? `, ${shareText}` : ''}`}
              className="group block rounded-lg px-2 py-1 outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)]"
            >
              <span className="relative flex h-8 items-center justify-between">
                <span
                  aria-hidden
                  className="bar-grow absolute inset-y-0 left-0 rounded-md bg-[color-mix(in_oklab,var(--bar)_10%,transparent)] transition-colors duration-150 group-hover:bg-[color-mix(in_oklab,var(--bar)_18%,transparent)]"
                  style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, animationDelay: `${Math.min(i, 8) * 25}ms` }}
                />
                {/* On hover the label makes room for the share at once; the figure and the share slide. */}
                <span className={cn('relative flex min-w-0 flex-1 items-center gap-2.5 px-2', shares && !showShare && 'pointer-fine:group-hover:pr-12')}>
                  <span aria-hidden className="grid size-5 shrink-0 place-items-center text-fg-3">
                    {r.icon}
                  </span>
                  <span className="truncate text-sm text-fg">{r.label}</span>
                  {r.meta && <span className="flex shrink-0 items-center max-sm:hidden">{r.meta}</span>}
                </span>
                {showShare || !shares ? (
                  <span aria-hidden className="relative flex shrink-0 items-center">
                    <span className="px-2 text-sm font-medium text-fg-2 tabular-nums">{figure}</span>
                    {shares && <span className="w-12 pr-2 text-right text-sm text-fg-4 tabular-nums">{shareText}</span>}
                  </span>
                ) : (
                  <span aria-hidden className="relative flex shrink-0 items-center">
                    <span className="px-2 text-sm font-medium text-fg-2 tabular-nums transition-transform duration-200 ease-[var(--ease-out)] pointer-fine:group-hover:-translate-x-12">{figure}</span>
                    <span className="absolute right-0 w-12 translate-x-3 pr-2 text-right text-sm text-fg-4 tabular-nums opacity-0 transition-[opacity,translate] duration-200 ease-[var(--ease-out)] pointer-fine:group-hover:translate-x-0 pointer-fine:group-hover:opacity-100">
                      {shareText}
                    </span>
                  </span>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
