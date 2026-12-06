'use client';

import { useState } from 'react';
import { Button } from './ui/button';
import { MutationStatus } from './mutation-status';
import { api } from '@/lib/api';
import { COMMUNITY_TYPE_OPTIONS } from '@/lib/community-types';
import type { CommunityType, Settings } from '@/lib/types';
import { useMutation } from '@/lib/use-mutation';
import { cn } from '@/lib/utils';

/**
 * "What is your community about?" (docs/communities-plan.md C1). The answer sets the bot's words,
 * what a report asks for, what "done" means, and the guardrails. Saved with PATCH /settings.
 */
export function CommunityTypePicker({ wsId, settings, onSaved }: { wsId: string; settings: Settings; onSaved: () => void }) {
  const [type, setType] = useState<CommunityType>(settings.communityType);
  const save = useMutation();
  const label = COMMUNITY_TYPE_OPTIONS.find((o) => o.type === type)?.label.replace(/^A /, 'a ') ?? '';

  async function onSave() {
    const saved = await save.run(() => api(`/w/${wsId}/settings`, { method: 'PATCH', body: { communityType: type } }), `Saved. The bot treats this as ${label}.`);
    if (saved !== undefined) onSaved();
  }

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">What is your community about?</legend>
        {COMMUNITY_TYPE_OPTIONS.map((o) => (
          <label
            key={o.type}
            className={cn(
              'flex cursor-pointer gap-3 rounded-lg border p-3 text-sm transition-colors',
              type === o.type ? 'border-accent bg-accent-soft' : 'border-border hover:bg-surface-2',
            )}
          >
            <input type="radio" name="community-type" className="mt-0.5 size-4 shrink-0 pointer-coarse:size-5" checked={type === o.type} onChange={() => setType(o.type)} />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium text-fg">{o.label}</span>
              <span className="text-fg-3">{o.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void onSave()} mutation={save} disabled={settings.communityTypeChosen && type === settings.communityType}>
          Save
        </Button>
        <MutationStatus m={save} />
      </div>
    </div>
  );
}
