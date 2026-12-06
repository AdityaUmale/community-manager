'use client';

import { ChevronRight } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

/**
 * A card with a header bar, after statsnap's cards: the title, a short rule and a muted note on
 * the left, an action on the right ("View all"), and the body under a full-width line. `flush`
 * drops the body's padding for lists and tables that run edge to edge.
 */
export function Panel({
  title,
  note,
  action,
  children,
  flush = false,
  as: Heading = 'h2',
  id,
  className,
}: {
  title: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  flush?: boolean;
  as?: 'h2' | 'h3';
  id?: string;
  className?: string;
}) {
  const headingId = useId();
  return (
    <section id={id} aria-labelledby={headingId} className={cn('card flex min-w-0 flex-col overflow-hidden', className)}>
      <div className="flex min-h-[58px] items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <Heading id={headingId} className="text-base leading-[22px] font-semibold text-fg">
            {title}
          </Heading>
          {note && (
            <>
              <span aria-hidden className="h-3 w-px shrink-0 bg-border-strong max-sm:hidden" />
              <span className="min-w-0 text-sm font-medium text-fg-3">{note}</span>
            </>
          )}
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      {children && <div className={cn('min-w-0 border-t border-border', !flush && 'p-4')}>{children}</div>}
    </section>
  );
}

/** "View all ›", turning to "Show less" once open; off when there's nothing more to show. */
export function ViewAll({ expanded, hidden, onToggle, controls }: { expanded: boolean; hidden: number; onToggle: () => void; controls?: string }) {
  if (!expanded && hidden === 0) return null;
  return (
    <Button variant="outline" size="sm" aria-expanded={expanded} aria-controls={controls} onClick={onToggle}>
      {expanded ? 'Show less' : `View all${hidden ? ` (${hidden} more)` : ''}`}
      <ChevronRight className={cn('size-3.5 transition-transform duration-200', expanded && 'rotate-90')} aria-hidden />
    </Button>
  );
}
