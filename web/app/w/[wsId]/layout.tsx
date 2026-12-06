'use client';

import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { WorkspaceProvider } from '@/lib/workspace-context';

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { wsId } = useParams<{ wsId: string }>();
  return (
    <WorkspaceProvider wsId={wsId}>
      <AppShell>{children}</AppShell>
    </WorkspaceProvider>
  );
}
