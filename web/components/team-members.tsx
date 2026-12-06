'use client';

import { useMemo, useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { ErrorMessage, Loading } from './states';
import { MutationStatus } from './mutation-status';
import { api } from '@/lib/api';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';

interface Member {
  id: string;
  name: string;
  /** Owners, admins and the person who added the bot count as team already. */
  manager: boolean;
}

/**
 * Slack has no roles, so the founder picks who counts as team: the bot learns from what they say
 * and never answers them. Saved with PATCH /settings as `teamUserIds`.
 */
export function TeamMembers({ wsId, communityId, picked, onSaved }: { wsId: string; communityId: string; picked: string[]; onSaved: () => void }) {
  const members = useApi<{ members: Member[] }>(`/w/${wsId}/communities/${communityId}/members`);
  const [team, setTeam] = useState(() => new Set(picked));
  const [query, setQuery] = useState('');
  const save = useMutation();
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (members.data?.members ?? []).filter((m) => !q || m.name.toLowerCase().includes(q)).slice(0, 50);
  }, [members.data, query]);

  if (members.error) return <ErrorMessage onRetry={() => void members.reload()}>{members.error}</ErrorMessage>;
  if (!members.data) return <Loading label="Loading people in Slack…" />;

  function toggle(id: string) {
    const next = new Set(team);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setTeam(next);
  }

  async function onSave() {
    // The list is the workspace's; keep the people picked in its other communities.
    const here = new Set(members.data?.members.map((m) => m.id));
    const teamUserIds = [...picked.filter((id) => !here.has(id)), ...[...team].filter((id) => here.has(id))];
    const ok = await save.run(() => api(`/w/${wsId}/settings`, { method: 'PATCH', body: { teamUserIds } }), 'Team saved.');
    if (ok !== undefined) onSaved();
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor={`team-search-${communityId}`}>Find a person</Label>
        <Input id={`team-search-${communityId}`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name" />
      </div>
      <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto text-sm">
        {shown.map((m) => (
          <li key={m.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={m.manager || team.has(m.id)} disabled={m.manager} onChange={() => toggle(m.id)} />
              {m.name}
              {m.manager && <span className="text-fg-3">(owner or admin: always team)</span>}
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void onSave()} mutation={save}>
          Save team
        </Button>
        <MutationStatus m={save} />
      </div>
    </div>
  );
}
