'use client';

import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

/**
 * Rows joined in one card, like Dub's compact card lists (links, domains, people). Put it inside a
 * flush Panel, which draws the card and its header.
 */
export function CardList({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <ul aria-label={label} data-testid={testId} className="flex flex-col divide-y divide-border">
      {children}
    </ul>
  );
}

type Tone = 'warning' | 'danger';

/**
 * One row: an icon tile, the title with a muted details line under it, short facts on the right
 * (a badge, a count), then its actions (a button, the "⋯" menu). `banner` puts a thin strip on top
 * for what needs attention, as on Dub's domain cards. `children` is the row's detail, folded away
 * behind a "Details" toggle; a click anywhere on the row that isn't a control toggles it too.
 */
export function CardRow({
  id,
  icon,
  iconClassName,
  title,
  details,
  meta,
  actions,
  banner,
  expanded = false,
  onToggle,
  toggleLabel = 'Details',
  muted = false,
  footer,
  onOpen,
  openLabel,
  children,
}: {
  id?: string;
  icon?: ReactNode;
  iconClassName?: string;
  title: ReactNode;
  details?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  banner?: ReactNode;
  expanded?: boolean;
  onToggle?: () => void;
  toggleLabel?: string;
  /** A settled row (an old version, a removed community): grayed back. */
  muted?: boolean;
  /** Always shown under the row: what the last action said. */
  footer?: ReactNode;
  /** Opens the row's item (in a modal): the title becomes its button and a click anywhere opens it. */
  onOpen?: () => void;
  /** The open button's name when the title isn't text. */
  openLabel?: string;
  children?: ReactNode;
}) {
  const detailsId = id ? `${id}-details` : undefined;
  const canToggle = Boolean(children && onToggle);

  function onRowClick(e: MouseEvent<HTMLDivElement>) {
    if (!canToggle && !onOpen) return;
    // Controls in the row do their own thing, and selecting text isn't a click.
    if ((e.target as HTMLElement).closest('a, button, input, textarea, select, label, [role="menuitem"]')) return;
    if (window.getSelection()?.toString()) return;
    if (onOpen) onOpen();
    else onToggle?.();
  }

  return (
    <li id={id} className={cn('scroll-mt-24 target:bg-nav-active', muted && 'bg-surface-2/40')}>
      {banner}
      {/* On a phone the facts on the right wrap under the title, after the actions. */}
      <div onClick={onRowClick} className={cn('flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3.5 sm:flex-nowrap', (canToggle || onOpen) && 'cursor-pointer hover:bg-surface-2/40')}>
        {icon && <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg bg-surface text-fg-3 shadow-control [&_svg]:size-3.5', iconClassName)}>{icon}</span>}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-1.5 sm:pt-0">
          {onOpen ? (
            <button type="button" onClick={onOpen} aria-label={openLabel} data-row-id={id} className="rounded-sm text-left text-sm font-medium break-words text-fg focus-visible:outline-offset-4">
              {title}
            </button>
          ) : (
            <div className="text-sm font-medium break-words text-fg">{title}</div>
          )}
          {details && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-fg-3">{details}</div>}
        </div>
        {meta && <div className="flex shrink-0 flex-wrap items-center gap-2 self-center empty:hidden max-sm:order-last max-sm:basis-full max-sm:pl-11">{meta}</div>}
        <div className="flex shrink-0 items-center gap-1 self-center">
          {canToggle && (
            <Button variant="outline" size="sm" aria-expanded={expanded} aria-controls={detailsId} onClick={onToggle}>
              <span className="max-sm:sr-only">{toggleLabel}</span>
              <ChevronDown className={cn('size-3.5 transition-transform duration-200', expanded && 'rotate-180')} aria-hidden />
            </Button>
          )}
          {actions}
        </div>
      </div>
      {footer && <div className="px-4 pb-3 empty:hidden sm:pl-[60px]">{footer}</div>}
      {canToggle && expanded && (
        <div id={detailsId} className="border-t border-border bg-surface-2/40 px-4 py-4 sm:pl-[60px]">
          {children}
        </div>
      )}
    </li>
  );
}

/** The strip on top of a row: a warning that needs a look, a confirmation, or a plain note. */
export function RowBanner({ tone, icon: Icon, children, action }: { tone?: Tone; icon?: LucideIcon; children: ReactNode; action?: ReactNode }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 text-xs font-medium',
        tone === 'warning' && 'border-warning-line bg-warning-soft text-warning',
        tone === 'danger' && 'border-danger-line bg-danger-soft text-danger',
        !tone && 'border-border bg-surface-2/70 text-fg-3',
      )}
    >
      <span className="flex min-w-0 flex-1 items-start gap-1.5">
        {Icon && <Icon className="mt-px size-3.5 shrink-0" aria-hidden />}
        <span className="min-w-0">{children}</span>
      </span>
      {action && <span className="flex shrink-0 flex-wrap items-center gap-2">{action}</span>}
    </div>
  );
}
