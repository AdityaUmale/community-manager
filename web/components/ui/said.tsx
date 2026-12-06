import { ExternalLink } from 'lucide-react';
import { initialOf } from '@/lib/utils';
import type { ReactNode } from 'react';

export interface SaidItem {
  id: string;
  author: string | null;
  /** Small gray words after the name: where, when. */
  meta?: ReactNode;
  /** The message in its chat. */
  href?: string;
  body: ReactNode;
}

/**
 * What people said, as a thread: each person's initial on a line that joins them, their name and
 * where it came from, and their words in a gray bubble. The Inbox's open card and a feedback
 * item's reports.
 */
export function SaidList({ items }: { items: SaidItem[] }) {
  return (
    <ol className="flex flex-col">
      {items.map((q, i) => (
        <li key={q.id} className="relative flex gap-3 pb-5 last:pb-0">
          {i < items.length - 1 && <span aria-hidden className="absolute top-8 bottom-1 left-3 w-px bg-border" />}
          <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] font-semibold text-fg-2 ring-4 ring-surface">
            {initialOf(q.author)}
          </span>
          <figure className="flex min-w-0 flex-1 flex-col gap-1.5">
            {/* One line: the name keeps its room, then where and when give way; Open stays at the end. */}
            <figcaption className="flex min-h-6 min-w-0 items-center gap-x-1.5 text-xs whitespace-nowrap text-fg-3">
              <span className="max-w-[50%] shrink-0 truncate font-medium text-fg-2" title={q.author ?? undefined}>
                {q.author ?? 'Someone'}
              </span>
              {q.meta && (
                <>
                  <span aria-hidden>·</span>
                  <span className="flex min-w-0 flex-1 items-center overflow-hidden">{q.meta}</span>
                </>
              )}
              {q.href && (
                <a href={q.href} target="_blank" rel="noreferrer" className="ml-auto inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:underline pointer-coarse:min-h-10">
                  Open <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
            </figcaption>
            <blockquote className="rounded-lg bg-surface-2 px-3 py-2.5 text-sm leading-relaxed wrap-anywhere text-fg">{q.body}</blockquote>
          </figure>
        </li>
      ))}
    </ol>
  );
}
