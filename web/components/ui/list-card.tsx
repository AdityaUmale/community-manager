import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn, initialOf } from '@/lib/utils';
import { Icon, type IconName } from './icon';

/**
 * A card of rows, after the Kargul calendar design's dashboard cards (Upcoming, Notifications): a
 * header with the title, a line under it and actions on the right, then rows inset 6px that tint
 * on hover.
 */
export function ListCard({ id, title, description, actions, children, className }: { id?: string; title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={typeof title === 'string' ? title : undefined} className={cn('card reveal flex min-w-0 flex-col overflow-hidden', className)}>
      <header className="flex min-h-[52px] items-center gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h3 className="text-sm leading-none font-semibold text-fg md:truncate">{title}</h3>
          {description && <p className="text-xs leading-[1.35] text-fg-3 md:truncate">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** The rows of a ListCard. */
export function ListRows({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="grid gap-0.5 p-1.5">
      {children}
    </ul>
  );
}

type Tone = 'accent' | 'warning' | 'danger' | 'success' | 'neutral';

const TILE: Record<Tone, string> = {
  accent: 'bg-accent-soft text-accent',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  success: 'bg-success-soft text-success',
  neutral: 'bg-surface-2 text-fg-3',
};

/** A row's leading tile: an icon on a tint of its tone. */
export function LeadIcon({ name, tone = 'neutral' }: { name: IconName; tone?: Tone }) {
  return (
    <span aria-hidden className={cn('grid size-9 shrink-0 place-items-center rounded-[10px]', TILE[tone])}>
      <Icon name={name} className="text-current" />
    </span>
  );
}

/**
 * A row's leading number, like the calendar design's date chips: a small label over the figure
 * ("ASKED / 3", "PEOPLE / 12").
 */
export function LeadCount({ value, label, tone = 'neutral' }: { value: ReactNode; label: string; tone?: Tone }) {
  return (
    <span className={cn('flex w-11 shrink-0 flex-col items-center gap-1 rounded-md py-1.5', TILE[tone])}>
      <span className="text-[10px] leading-none font-medium tracking-wide uppercase">{label}</span>
      <span className="text-sm leading-none font-semibold tabular-nums">{value}</span>
    </span>
  );
}

/** A small gray chip at a row's end: a count, a place, a word. */
export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('max-w-40 shrink-0 truncate rounded-md bg-surface-2 px-1.5 py-1 text-xs font-medium text-fg-3', className)}>{children}</span>;
}

/**
 * One row: the lead, the title with a line under it, and what's at the end. A link or a button
 * when it goes somewhere; the arrow at the end shows on hover.
 */
export function ListRow({
  href,
  onClick,
  lead,
  title,
  subtitle,
  trailing,
  selected = false,
  rowId,
  testId,
  tabbable,
  wrap = false,
}: {
  href?: string;
  onClick?: () => void;
  lead?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  selected?: boolean;
  /** For keyboard moves between rows (j/k), as the split-view lists. */
  rowId?: string;
  testId?: string;
  tabbable?: boolean;
  /** Titles wrap to two lines, and the lead and end sit at the top (the Inbox, where titles are long). */
  wrap?: boolean;
}) {
  const className = cn(
    'group flex min-h-14 w-full min-w-0 gap-3 rounded-lg px-2.5 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[var(--ring-focus)]',
    wrap ? 'items-start py-2.5' : 'items-center py-2',
    selected ? 'bg-nav-active' : 'hover:bg-surface-2',
  );
  const body = (
    <>
      {lead}
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className={cn('text-sm font-medium text-fg', wrap ? 'line-clamp-2 leading-[1.35] break-words' : 'truncate')}>{title}</span>
        {subtitle && <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-medium text-fg-3">{subtitle}</span>}
      </span>
      {trailing && <span className="flex shrink-0 items-center gap-1.5">{trailing}</span>}
      {(href || onClick) && <Icon name="arrow-right" className="opacity-0 transition-opacity duration-150 group-hover:opacity-100 max-md:hidden" />}
    </>
  );
  const shared = { 'data-row-id': rowId, 'data-testid': testId, 'aria-current': selected ? ('true' as const) : undefined, tabIndex: tabbable === undefined ? undefined : tabbable ? 0 : -1 };
  return (
    <li className="min-w-0">
      {href ? (
        <Link href={href} className={className} {...shared}>
          {body}
        </Link>
      ) : onClick ? (
        <button type="button" onClick={onClick} className={className} {...shared}>
          {body}
        </button>
      ) : (
        <div className={className}>{body}</div>
      )}
    </li>
  );
}

/** A person's first letter in a gray circle, for who asked or reported something. */
export function Initial({ name, size = 'md' }: { name: string | null | undefined; size?: 'sm' | 'md' }) {
  return (
    <span aria-hidden className={cn('grid shrink-0 place-items-center rounded-full bg-surface-2 font-semibold text-fg-2', size === 'md' ? 'size-8 text-xs' : 'size-5 text-[10px]')}>
      {initialOf(name)}
    </span>
  );
}
