'use client';

import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Select } from './ui/select';
import { ErrorMessage, Loading } from './states';
import { MutationStatus } from './mutation-status';
import { api } from '@/lib/api';
import { destinationFor, destinationId, TRACKERS } from '@/lib/trackers';
import type { Connection } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';

/** How the bot knows a fix is live, in one sentence. There's nothing to set up. */
export function liveRuleText(connection: Connection, hasGitHub: boolean): string {
  if (connection.shippedRule === 'linear_completed_with_label') return `People hear back once the issue is done and has the label “${connection.shippedLabel ?? ''}”.`;
  if (connection.provider === 'linear' && !hasGitHub) return "People hear back once a fix is live. Connect GitHub too and the bot sees your deploys itself; until then it asks you when an issue is done.";
  if (connection.provider !== 'linear' && connection.provider !== 'github') return `People hear back once a fix is live. ${TRACKERS[connection.provider].name} only says when an issue is done, so the bot asks you then, with one tap, whether it's live.`;
  return "People hear back once a fix is live, not just merged: when it reaches a production deploy or a release on GitHub. If GitHub can't tell, the bot asks you.";
}

/** Where new issues go for one tracker connection. */
export function ConnectionEditor({ wsId, connection, hasGitHub, onSaved }: { wsId: string; connection: Connection; hasGitHub: boolean; onSaved: () => void }) {
  const destinations = useApi<{ destinations: { id: string; name: string }[] }>(`/w/${wsId}/connections/${connection.id}/destinations`);
  const [dest, setDest] = useState(destinationId(connection) ?? '');
  const tracker = TRACKERS[connection.provider];
  const save = useMutation();
  const idBase = `conn-${connection.id}`;

  async function onSave() {
    if (!dest) {
      save.fail(`Choose a ${tracker.place} first.`);
      return;
    }
    const chosen = destinations.data?.destinations.find((d) => d.id === dest) ?? { id: dest, name: dest };
    const destination = destinationFor(connection.provider, chosen);
    const saved = await save.run(
      () =>
        api(`/w/${wsId}/connections/${connection.id}`, {
          method: 'PATCH',
          body: { destination },
        }),
      `Saved. New issues go to ${chosen.name}.`,
    );
    if (saved !== undefined) onSaved();
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-4">
      <p className="flex flex-wrap items-center gap-x-1.5 font-medium">
        <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
        {tracker.name} connected
        {!destinationId(connection) ? ` · choose a ${tracker.place} below` : connection.isDefault ? ' · new issues go here' : ''}
      </p>
      <UseForNewIssues wsId={wsId} connection={connection} onSaved={onSaved} />
      {destinations.error && <ErrorMessage onRetry={() => void destinations.reload()}>{destinations.error}</ErrorMessage>}
      {destinations.loading && !destinations.data && <Loading label="Loading destinations…" />}
      {destinations.data && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${idBase}-dest`}>{tracker.place[0].toUpperCase() + tracker.place.slice(1)} for new issues</Label>
            <Select id={`${idBase}-dest`} value={dest} onChange={(e) => setDest(e.target.value)}>
              <option value="">Choose…</option>
              {destinations.data.destinations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </div>
          <Button onClick={() => void onSave()} mutation={save}>
            Save destination
          </Button>
        </div>
      )}
      <p className="text-sm text-fg-3">{liveRuleText(connection, hasGitHub)}</p>
      <MutationStatus m={save} />
    </div>
  );
}

/** Makes this tracker the one new issues go to; shown only on trackers that aren't already. */
export function UseForNewIssues({ wsId, connection, onSaved }: { wsId: string; connection: Connection; onSaved: () => void }) {
  const save = useMutation();
  if (connection.isDefault) return null;

  async function onClick() {
    const saved = await save.run(
      () => api(`/w/${wsId}/connections/${connection.id}`, { method: 'PATCH', body: { isDefault: true } }),
      'New issues will go here.',
    );
    if (saved !== undefined) onSaved();
  }

  return (
    <div className="flex flex-col gap-1">
      <Button variant="outline" className="self-start" onClick={() => void onClick()} disabled={save.pending}>
        Use for new issues
      </Button>
      <MutationStatus m={save} />
    </div>
  );
}
