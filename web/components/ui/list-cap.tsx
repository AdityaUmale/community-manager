'use client';

import { Button } from './button';

/**
 * Says when a list holds only the newest rows the server sent ("Showing the newest 200 of 325
 * items"), and loads the next batch. Nothing when everything is shown.
 */
export function ListCap({ shown, total, noun, step, loading, onMore }: { shown: number; total: number | undefined; noun: string; step: number; loading: boolean; onMore: () => void }) {
  if (total === undefined || total <= shown) return null;
  const more = Math.min(step, total - shown);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border bg-surface-2/50 px-4 py-3 text-sm text-fg-3">
      <span>
        Showing the newest {shown.toLocaleString('en-US')} of {total.toLocaleString('en-US')} {noun}
      </span>
      <Button variant="outline" size="sm" loading={loading} onClick={onMore}>
        Load {more.toLocaleString('en-US')} more
      </Button>
    </div>
  );
}
