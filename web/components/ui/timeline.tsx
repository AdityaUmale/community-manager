import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Icon, type IconName } from './icon';

type Tone = 'accent' | 'warning' | 'danger' | 'success' | 'neutral';

const DOT: Record<Tone, string> = {
  accent: 'bg-accent-soft text-accent',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  success: 'bg-success-soft text-success',
  neutral: 'bg-surface-2 text-fg-3',
};

export interface TimelineStep {
  key: string;
  icon: IconName;
  tone?: Tone;
  /** What happened, in a few words ("Your team replied"). */
  title: ReactNode;
  /** Who, where, a link: small and gray after the title. */
  meta?: ReactNode;
  children?: ReactNode;
}

/**
 * What happened, in order, after Dub's customer activity list: an icon per event on a thin line
 * that joins them, the event in a few words with its details after, and what was said under it.
 */
export function Timeline({ label, steps }: { label: string; steps: TimelineStep[] }) {
  return (
    <ol aria-label={label} className="flex flex-col">
      {steps.map((s, i) => (
        <li key={s.key} className="relative flex gap-3 pb-5 last:pb-0">
          {i < steps.length - 1 && <span aria-hidden className="absolute top-9 bottom-1 left-4 w-px -translate-x-1/2 bg-border-strong" />}
          <span aria-hidden className={cn('grid size-8 shrink-0 place-items-center rounded-full', DOT[s.tone ?? 'neutral'])}>
            <Icon name={s.icon} className="text-current" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1.5">
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
              <span className="font-medium text-fg">{s.title}</span>
              {s.meta && <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-fg-3">{s.meta}</span>}
            </p>
            {s.children}
          </div>
        </li>
      ))}
    </ol>
  );
}
