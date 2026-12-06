'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { WizardFrame } from '@/components/onboarding/wizard-frame';
import { ErrorMessage, Loading } from '@/components/states';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, errorMessage } from '@/lib/api';
import { COMMUNITY_TYPE_OPTIONS } from '@/lib/community-types';
import type { CommunityType, Me } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { cn } from '@/lib/utils';

/**
 * Onboarding's first step, right after sign-up: the product's name and what kind of community it
 * has. It makes the workspace; the rest of setup (`/setup/[wsId]`) connects the community to it.
 */
export default function StartPage() {
  const me = useApi<Me>('/me');
  const router = useRouter();
  const [name, setName] = useState('');
  const [type, setType] = useState<CommunityType>('software');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (me.status === 401) router.replace('/sign-in?next=/start');
  }, [me.status, router]);

  async function onSubmit(e?: FormEvent) {
    e?.preventDefault();
    if (!name.trim()) return setError('Give your product a name.');
    setPending(true);
    setError(null);
    try {
      const { id } = await api<{ id: string }>('/workspaces', { method: 'POST', body: { name: name.trim(), communityType: type } });
      router.push(`/setup/${id}`);
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  // Someone who started before and hasn't connected a community picks up where they left off.
  const unfinished = me.data?.workspaces.filter((w) => w.role === 'admin' && w.platforms.length === 0) ?? [];

  return (
    <WizardFrame
      step={0}
      title="What are you setting up?"
      description="Your product's name, and what kind of community it has. The bot uses words that fit, asks for the right details when something's wrong, and knows what “done” means for you."
      onNext={() => void onSubmit()}
      nextLoading={pending}
      nextDisabled={!me.data}
    >
      {!me.data ? (
        <Loading rows={2} />
      ) : (
        <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-6">
          {unfinished.length > 0 && (
            <p className="rounded-lg bg-accent-soft px-3 py-2 text-sm text-fg-2">
              You started {unfinished.map((w) => w.name).join(', ')} before.{' '}
              <Link href={`/setup/${unfinished[0].id}`} className="font-medium text-accent hover:underline">
                Continue setting it up
              </Link>
            </p>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="product-name">Product or community name</Label>
            <Input id="product-name" autoFocus autoComplete="organization" maxLength={80} placeholder="Acme" value={name} onChange={(e) => setName(e.target.value)} className="h-10 text-[15px]" />
            <span className="text-xs text-fg-3">The dashboard shows this name. You can connect several Discord servers, Telegram groups and Slack workspaces to it.</span>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-fg">What is your community about?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {COMMUNITY_TYPE_OPTIONS.map((o) => (
                <label
                  key={o.type}
                  className={cn('press flex cursor-pointer gap-3 rounded-xl p-3 text-sm', type === o.type ? 'bg-accent-soft shadow-[0_0_0_1.5px_var(--accent)]' : 'bg-surface shadow-[0_0_0_1px_var(--border)] hover:bg-surface-2')}
                >
                  <input type="radio" name="community-type" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={type === o.type} onChange={() => setType(o.type)} />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium text-fg">{o.label}</span>
                    <span className="text-fg-3">{o.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {error && <ErrorMessage>{error}</ErrorMessage>}
          {/* Enter in the name field submits; the visible button is the frame's Continue. */}
          <button type="submit" hidden />
        </form>
      )}
    </WizardFrame>
  );
}
