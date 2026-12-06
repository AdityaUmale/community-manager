import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Icon, type IconName } from './ui/icon';

/** Row-shaped placeholders that appear only after half a second, so fast loads never flash. */
export function Loading({ label = 'Loading…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-2.5">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="appear-late flex flex-col gap-2.5">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="skeleton h-10" style={{ width: `${[100, 92, 84][i % 3]}%` }} />
        ))}
      </div>
    </div>
  );
}

/*
 * Placeholders in the shape of what's coming, after BoardUI's Skeleton (boardui.com, MIT): a table,
 * a card of rows, a number strip, a card of settings. Like Loading, they show only after half a
 * second. When the real content arrives it sharpens in (`reveal`).
 */

const WIDTHS = ['72%', '58%', '84%', '64%', '76%', '52%'];

function Placeholder({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden className="appear-late flex flex-col gap-3 md:gap-4">
        {children}
      </div>
    </div>
  );
}

/** A table in a card: its header bar, the gray column row, then rows with a lead and two lines. */
export function TableSkeleton({ rows = 5, columns = 3, label = 'Loading…' }: { rows?: number; columns?: number; label?: string }) {
  return (
    <Placeholder label={label}>
      <div className="card overflow-hidden">
        <div className="flex h-[58px] items-center px-4">
          <span className="skeleton h-4 w-36" />
        </div>
        <div className="h-10 border-y border-border bg-surface-2/70" />
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex h-[60px] items-center gap-3 border-b border-border px-4 last:border-b-0">
            <span className="skeleton size-8 shrink-0 rounded-lg" />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="skeleton h-3" style={{ width: WIDTHS[i % WIDTHS.length] }} />
              <span className="skeleton h-2.5 w-28" />
            </span>
            {Array.from({ length: columns }, (_, c) => (
              <span key={c} className="skeleton h-5 w-20 shrink-0 rounded-[5px] max-md:hidden" />
            ))}
          </div>
        ))}
      </div>
    </Placeholder>
  );
}

/** A card of rows, as ListCard: a title, then rows with a tile and two lines. */
export function ListSkeleton({ rows = 4, cards = 1, label = 'Loading…' }: { rows?: number; cards?: 1 | 2; label?: string }) {
  const card = (key: number) => (
    <div key={key} className="card overflow-hidden">
      <div className="flex min-h-[52px] flex-col justify-center gap-2 border-b border-border px-4 py-3">
        <span className="skeleton h-3.5 w-32" />
        <span className="skeleton h-2.5 w-48" />
      </div>
      <div className="flex flex-col gap-0.5 p-1.5">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex min-h-14 items-center gap-3 px-2.5 py-2">
            <span className="skeleton size-9 shrink-0 rounded-[10px]" />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="skeleton h-3" style={{ width: WIDTHS[(i + key) % WIDTHS.length] }} />
              <span className="skeleton h-2.5 w-24" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <Placeholder label={label}>
      <div className={cn('grid gap-3 md:gap-4', cards === 2 && 'lg:grid-cols-2')}>{Array.from({ length: cards }, (_, i) => card(i))}</div>
    </Placeholder>
  );
}

/** A strip of numbers, as StatTabs and StatLinks. */
export function StatsSkeleton({ count = 4, label = 'Loading…' }: { count?: number; label?: string }) {
  return (
    <Placeholder label={label}>
      <div className="card grid grid-cols-2 gap-px overflow-hidden bg-border lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className={cn('flex flex-col gap-3 bg-surface px-4 py-3 sm:px-6 sm:py-5', i === count - 1 && count % 2 === 1 && 'max-lg:col-span-2')}>
            <span className="skeleton h-3 w-24" />
            <span className="skeleton h-7 w-12" />
            <span className="skeleton h-2.5 w-28" />
          </div>
        ))}
      </div>
    </Placeholder>
  );
}

/** A Settings section: its title and line, then a card of setting rows with a control on the right. */
export function SettingsSkeleton({ rows = 3, label = 'Loading…' }: { rows?: number; label?: string }) {
  return (
    <Placeholder label={label}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 px-1">
          <span className="skeleton h-4 w-32" />
          <span className="skeleton h-3 w-72 max-w-full" />
        </div>
        <div className="card divide-y divide-border overflow-hidden">
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex min-h-[68px] items-center gap-4 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="skeleton h-3 w-40" />
                <span className="skeleton h-2.5" style={{ width: WIDTHS[i % WIDTHS.length] }} />
              </span>
              <span className="skeleton h-[30px] w-24 shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </Placeholder>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('skeleton h-4', className)} />;
}

/** What went wrong, and a Retry when the thing that failed can be loaded again. */
export function ErrorMessage({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" data-testid="error-message" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-sm text-danger">
      <span className="min-w-0 flex-1">{children}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="press -my-1 rounded-md px-2 py-1 font-medium hover:bg-danger/10">
          Retry
        </button>
      )}
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="status" data-testid="notice" className="text-sm text-success">
      {children}
    </p>
  );
}

type EmptyTone = 'neutral' | 'success' | 'accent';

const EMPTY_TILE: Record<EmptyTone, string> = {
  neutral: 'bg-surface text-fg-3 shadow-control',
  success: 'bg-success-soft text-success',
  accent: 'bg-accent-soft text-accent',
};

/**
 * Says what's empty and what to do next, after Astryx's EmptyState (github.com/meta/astryx, MIT):
 * an icon tile, the title, one line, then the actions. On a page it sits in a dashed frame; inside
 * a card (`framed={false}`) it fills the card and centers. `compact` lays it out as one row in a
 * card, for an all-clear such as "Nothing needs you".
 */
export function Empty({
  title,
  icon,
  tone = 'neutral',
  action,
  framed = true,
  compact = false,
  className,
  children,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
  title?: ReactNode;
  /** One of our icons by name, or any icon element. */
  icon?: IconName | ReactNode;
  tone?: EmptyTone;
  /** What to do next: one button, or two side by side. */
  action?: ReactNode;
  framed?: boolean;
  compact?: boolean;
}) {
  const tile = icon && (
    <span aria-hidden className={cn('grid shrink-0 place-items-center [&_svg]:size-4', compact ? 'size-9 rounded-[10px]' : 'size-10 rounded-xl', EMPTY_TILE[tone])}>
      {typeof icon === 'string' ? <Icon name={icon as IconName} size={16} className="text-current" /> : icon}
    </span>
  );

  if (compact)
    return (
      <div className={cn('card flex flex-wrap items-center gap-x-3 gap-y-2 p-4 outline-none', className)} {...rest}>
        {tile}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          {title && <p className="text-sm font-medium text-fg">{title}</p>}
          {children && <div className="text-sm text-fg-3">{children}</div>}
        </div>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
      </div>
    );

  return (
    <div className={cn('flex flex-col items-center px-6 text-center', framed ? 'rounded-2xl border border-dashed border-border-strong py-10' : 'flex-1 justify-center py-8', className)} {...rest}>
      {tile && <div className="mb-3">{tile}</div>}
      {title && <p className="text-sm font-medium text-fg">{title}</p>}
      {children && <div className="mt-1 max-w-sm text-sm leading-[1.45] text-fg-3">{children}</div>}
      {action && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

/** Loading → error → content, the same way on every page. A failed reload keeps showing the last data under the error. */
export function Async<T>({ state, children, rows }: { state: { data: T | null; error: string | null; reload?: () => unknown }; children: (data: T) => ReactNode; rows?: number }) {
  return (
    <>
      {state.error && <ErrorMessage onRetry={state.reload ? () => void state.reload!() : undefined}>{state.error}</ErrorMessage>}
      {!state.data && !state.error && <Loading rows={rows} />}
      {state.data && children(state.data)}
    </>
  );
}
