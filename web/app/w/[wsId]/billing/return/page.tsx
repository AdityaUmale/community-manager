'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { ErrorMessage, Loading } from '@/components/states';
import { api, errorMessage } from '@/lib/api';

/**
 * Where Dodo's checkout sends the browser back, with the new subscription's id. The server reads it
 * from Dodo and starts the plan, so the page doesn't wait on the webhook; then on to the dashboard.
 */
function Return() {
  const { wsId } = useParams<{ wsId: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const from = params.get('from') === 'setup' ? 'setup' : 'settings';
  const next = from === 'setup' ? `/setup/${wsId}?step=done` : `/w/${wsId}/settings/billing`;
  const subscriptionId = params.get('subscription_id');

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Back without paying (the checkout closed or the card failed): return to where they chose the plan.
    if (!subscriptionId) {
      router.replace(from === 'setup' ? `/setup/${wsId}?step=plan` : `/w/${wsId}/settings/billing`);
      return;
    }
    api(`/w/${wsId}/billing/confirm`, { method: 'POST', body: { subscriptionId } })
      .then(() => router.replace(next))
      .catch((err) => setError(errorMessage(err)));
  }, [from, next, router, subscriptionId, wsId]);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center gap-4 px-4">
      {error ? (
        <ErrorMessage onRetry={() => router.replace(next)}>{`${error} If you were charged, the plan starts within a few minutes on its own.`}</ErrorMessage>
      ) : (
        <>
          <p className="text-sm text-fg-3">Starting your plan…</p>
          <Loading rows={2} />
        </>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Return />
    </Suspense>
  );
}
