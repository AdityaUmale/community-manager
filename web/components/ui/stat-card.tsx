import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type Tone = 'warning' | 'success';

/** The ring around the card: the accent when it's the open view, otherwise its tone's. */
function ring(active: boolean, tone?: Tone): string | false {
  if (active) return '[--card-ring:var(--accent-line)]';
  if (tone === 'warning') return '[--card-ring:var(--warning-line)]';
  return false;
}

function toneText(tone?: Tone): string {
  if (tone === 'warning') return 'text-warning';
  if (tone === 'success') return 'text-success';
  return 'text-fg-3';
}

/**
 * One number, laid out like statsnap's KPI cards: the label and a small icon tile on top, the
 * figure in 24px mono, then a note. A link or a button when it opens something. It fades up once
 * on load; `index` staggers a row of them by 40ms.
 */
export function StatCard({
  label,
  value,
  icon: Icon,
  note,
  tone,
  href,
  onClick,
  active = false,
  dim = false,
  index = 0,
  srSuffix,
}: {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  note?: ReactNode;
  tone?: Tone;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  /** Nothing to see: the card fades back. */
  dim?: boolean;
  index?: number;
  /** Read after the figure by screen readers, for a label that needs it ("waiting"). */
  srSuffix?: string;
}) {
  const className = cn(
    'card enter flex h-full w-full min-w-0 flex-col gap-4 p-3 text-left sm:gap-6 sm:p-4',
    (href || onClick) && 'press hover:bg-surface-2/50',
    !active && (href || onClick) && !tone && 'hover:[--card-ring:var(--border-strong)]',
    ring(active, tone),
    dim && 'opacity-60',
  );
  const body = (
    <>
      <span className="flex w-full items-center gap-2.5">
        <span className="min-w-0 flex-1 truncate text-sm font-medium tracking-label text-fg-3">{label}</span>
        <span aria-hidden className={cn('grid size-[26px] shrink-0 place-items-center rounded-md bg-surface shadow-control', active ? 'text-accent' : tone ? toneText(tone) : 'text-fg-4')}>
          <Icon className="size-3.5" />
        </span>
      </span>
      <span className="flex min-w-0 flex-col gap-2.5">
        <span className="font-mono text-xl leading-none font-semibold text-fg tabular-nums sm:text-2xl">
          {value}
          {srSuffix && <span className="sr-only"> {srSuffix}</span>}
        </span>
        {note && <span className={cn('truncate text-xs font-medium tracking-label sm:text-sm', toneText(tone))}>{note}</span>}
      </span>
    </>
  );
  const style = { animationDelay: `${index * 40}ms` };
  if (href)
    return (
      <Link href={href} className={className} style={style}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={className} style={style}>
        {body}
      </button>
    );
  return (
    <div className={className} style={style}>
      {body}
    </div>
  );
}
