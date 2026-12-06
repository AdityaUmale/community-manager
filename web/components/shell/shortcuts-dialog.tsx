'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { setShortcutsEnabled, useModKey, useShortcutsEnabled } from '@/lib/shortcuts';
import { Kbd } from '@/components/ui/kbd';

const GROUPS = (mod: string): { title: string; rows: [string[], string][] }[] => [
  {
    title: 'Anywhere',
    rows: [
      [[`${mod}K`], 'Command menu'],
      [['?'], 'This list'],
      [['G', 'O'], 'Go to Overview'],
      [['G', 'I'], 'Go to Inbox'],
      [['G', 'F'], 'Go to Feedback'],
      [['G', 'A'], 'Go to Answers'],
      [['G', 'K'], 'Go to Knowledge'],
      [['G', 'S'], 'Go to Settings'],
    ],
  },
  {
    title: 'Lists',
    rows: [
      [['J / K'], 'Next / previous item'],
      [['↓ / ↑'], 'Next / previous item'],
      [['Esc'], 'Close the item'],
      [['/'], 'Search facts (Knowledge)'],
    ],
  },
  {
    title: 'Inbox',
    rows: [
      [[`${mod}↵`], 'Main action (create issue, post reply). Not undoable, so it needs the modifier.'],
      [['S'], 'Skip, or Ignore (undoable)'],
      [['E'], 'Edit before acting'],
      [[`${mod}Z`], 'Undo the last action, while its message shows'],
    ],
  },
];

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const enabled = useShortcutsEnabled();
  const mod = useModKey();

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 max-h-[85vh] w-[min(480px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl bg-surface p-5 shadow-pop"
        >
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="text-base font-semibold">Keyboard shortcuts</Dialog.Title>
            <Dialog.Close className="press grid size-7 place-items-center rounded-md text-fg-3 hover:bg-surface-2" aria-label="Close">
              <X className="size-4" />
            </Dialog.Close>
          </div>
          <div className="flex flex-col gap-5">
            {GROUPS(mod).map((g) => (
              <section key={g.title} className="flex flex-col gap-1.5">
                <h3 className="text-2xs font-semibold tracking-wider text-fg-3 uppercase">{g.title}</h3>
                {g.rows.map(([keys, label]) => (
                  <div key={label + keys.join()} className="flex items-center justify-between gap-4 text-sm">
                    <span className="text-fg-2">{label}</span>
                    <span className="flex shrink-0 gap-1">
                      {keys.map((k) => (
                        <Kbd key={k} hint={false}>{k}</Kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </section>
            ))}
            <label className="flex items-center gap-2 border-t border-border pt-4 text-sm text-fg-2">
              <input type="checkbox" checked={enabled} onChange={(e) => setShortcutsEnabled(e.target.checked)} />
              Single-key shortcuts ({mod}K and {mod}↵ always work)
            </label>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
