'use client';

import { usePathname, useRouter } from 'next/navigation';
import type { WorkspaceSummary } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * Demo only: flips the dashboard between the demo workspace and the worst-case and empty ones that
 * `DEMO_WORST=1` seeds (server/src/sim/demoWorst.ts), keeping the page you're on. The data comes in
 * through the API, like the demo's. Never in production: it needs the demo's test identity, and it
 * hides itself unless the extra workspaces exist.
 */
const STATES = [
  { label: 'Demo data', name: 'Hopper Community' },
  { label: 'Worst case', name: 'Northwind Industries Holdings — Developer Community & Customer Support Hub (EMEA)' },
  { label: 'Empty', name: 'Quiet Corner' },
];

export function DemoDataToggle({ workspaces, wsId }: { workspaces: WorkspaceSummary[]; wsId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const found = STATES.map((s) => ({ ...s, id: workspaces.find((w) => w.name === s.name)?.id })).filter((s): s is typeof s & { id: string } => Boolean(s.id));
  if (process.env.NODE_ENV === 'production' || !process.env.NEXT_PUBLIC_TEST_DISCORD_ID || found.length < 2) return null;

  return (
    <div role="group" aria-label="Data" className="fixed bottom-4 left-1/2 z-[70] flex -translate-x-1/2 gap-0.5 rounded-full bg-neutral-200 p-1 font-[system-ui] text-xs shadow-lg">
      {found.map((s) => (
        <button
          key={s.id}
          type="button"
          aria-pressed={s.id === wsId}
          onClick={() => router.push(pathname.replace(`/w/${wsId}`, `/w/${s.id}`))}
          className={cn('rounded-full px-3 py-1 font-medium whitespace-nowrap', s.id === wsId ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600 hover:text-neutral-900')}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
