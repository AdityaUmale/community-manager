'use client';

import { useParams } from 'next/navigation';
import { Suspense } from 'react';
import { SetupWizard } from '@/components/onboarding/setup-wizard';
import { WorkspaceProvider } from '@/lib/workspace-context';

/** Onboarding, full screen: outside the dashboard's shell until the bot is set up. */
export default function SetupPage() {
  const { wsId } = useParams<{ wsId: string }>();
  return (
    <WorkspaceProvider wsId={wsId}>
      <Suspense>
        <SetupWizard />
      </Suspense>
    </WorkspaceProvider>
  );
}
