import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The one h1 of a page, an optional line under it, and actions on the right. */
export function PageHeader({ title, description, actions, testId, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; testId?: string; className?: string }) {
  return (
    <header className={cn('flex flex-wrap items-start justify-between gap-x-6 gap-y-3', className)}>
      <div className="flex min-w-0 flex-col gap-1.5">
        <h1 className="text-lg font-semibold text-fg" data-testid={testId}>
          {title}
        </h1>
        {description && <p className="max-w-[72ch] text-sm text-fg-3">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A section title inside a page or panel, with an optional count and action. */
export function SectionTitle({ children, count, action, as: Tag = 'h2' }: { children: ReactNode; count?: number; action?: ReactNode; as?: 'h2' | 'h3' }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Tag className="flex items-center gap-2 text-sm font-semibold text-fg">
        {children}
        {count !== undefined && <span className="font-mono text-xs font-normal text-fg-3 tabular-nums">{count}</span>}
      </Tag>
      {action}
    </div>
  );
}
