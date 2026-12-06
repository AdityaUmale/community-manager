'use client';

import { useState, type ReactNode } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Empty, ErrorMessage, Loading } from './states';
import { MutationStatus } from './mutation-status';
import { api } from '@/lib/api';
import type { Area, Channel } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';

type ChannelRef = { communityId: string; channelId: string };
const key = (c: ChannelRef) => `${c.communityId}:${c.channelId}`;

/**
 * Areas (docs/communities-plan.md § 6.6): groups of channels, such as paid members or one cohort.
 * What the bot learns in an area's channels is used only there; channels in no area see only what
 * belongs to everyone. Deleting an area never makes what it held public.
 */
export function AreasSection({ wsId, readChannelIds, always, wrap }: { wsId: string; readChannelIds: string[]; always: boolean; wrap: (children: ReactNode) => ReactNode }) {
  const areas = useApi<{ areas: Area[] }>(`/w/${wsId}/areas`);
  const channels = useApi<{ channels: Channel[] }>(`/w/${wsId}/channels`);
  const [editing, setEditing] = useState<Area | 'new' | null>(null);

  if (areas.error) return wrap(<ErrorMessage onRetry={() => void areas.reload()}>{areas.error}</ErrorMessage>);
  if (channels.error) return wrap(<ErrorMessage onRetry={() => void channels.reload()}>{channels.error}</ErrorMessage>);
  if (!areas.data || !channels.data) return always ? wrap(<Loading label="Loading areas…" />) : null;
  const list = channels.data.channels.filter((c) => !c.archived && (c.kind === 'text' || c.kind === 'forum' || c.kind === 'private'));
  // Shown for courses and creators, once an area exists, or when a private channel is read: elsewhere it's a setting nobody needs.
  const privateRead = list.some((c) => c.kind === 'private' && readChannelIds.includes(c.id));
  if (!always && !privateRead && areas.data.areas.length === 0) return null;
  const channelName = (c: ChannelRef) => {
    const ch = list.find((x) => x.community.id === c.communityId && x.id === c.channelId);
    return ch ? (ch.community.platform === 'telegram' ? ch.name : `#${ch.name}`) : 'a channel the bot can’t see';
  };
  const done = () => {
    setEditing(null);
    void areas.reload();
  };

  return wrap(
    <div className="flex flex-col gap-3">
      {areas.data.areas.length === 0 && editing === null && <Empty>No areas. Everything the bot knows can be used in every channel it answers in.</Empty>}
      {areas.data.areas.map((a) =>
        editing !== 'new' && editing?.id === a.id ? (
          <AreaForm key={a.id} wsId={wsId} area={a} channels={list} onDone={done} onCancel={() => setEditing(null)} />
        ) : (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
            <span className="flex flex-col gap-0.5">
              <span className="font-medium text-fg">{a.name}</span>
              <span className="text-fg-3">{a.channels.length ? a.channels.map(channelName).join(', ') : 'No channels yet'}</span>
            </span>
            <Button variant="outline" size="sm" onClick={() => setEditing(a)}>
              Edit
            </Button>
          </div>
        ),
      )}
      {editing === 'new' ? (
        <AreaForm wsId={wsId} channels={list} onDone={done} onCancel={() => setEditing(null)} />
      ) : (
        <Button variant="outline" className="self-start" onClick={() => setEditing('new')}>
          Add an area
        </Button>
      )}
    </div>,
  );
}

function AreaForm({ wsId, area, channels, onDone, onCancel }: { wsId: string; area?: Area; channels: Channel[]; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState(area?.name ?? '');
  const [picked, setPicked] = useState(() => new Set((area?.channels ?? []).map(key)));
  const save = useMutation();
  const remove = useMutation();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const several = new Set(channels.map((c) => c.community.id)).size > 1;
  // Channels in the area that the list doesn't show (archived, or the bot lost access) stay in it: dropping them on a
  // save would open them to everyone.
  const hidden = (area?.channels ?? []).filter((c) => !channels.some((x) => x.community.id === c.communityId && x.id === c.channelId));

  function toggle(c: Channel) {
    const next = new Set(picked);
    const k = key({ communityId: c.community.id, channelId: c.id });
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setPicked(next);
  }

  async function onSave() {
    const visible = channels.filter((c) => picked.has(key({ communityId: c.community.id, channelId: c.id }))).map((c) => ({ communityId: c.community.id, channelId: c.id }));
    const body = { name, channels: [...visible, ...hidden] };
    const saved = await save.run(() => api(area ? `/w/${wsId}/areas/${area.id}` : `/w/${wsId}/areas`, { method: area ? 'PATCH' : 'POST', body }), 'Saved.');
    if (saved !== undefined) onDone();
  }

  async function onDelete() {
    if (!area) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      remove.fail('What the bot learned in this area stays hidden, so it isn’t used anywhere. Click Delete again to delete the area.');
      return;
    }
    const deleted = await remove.run(() => api(`/w/${wsId}/areas/${area.id}`, { method: 'DELETE' }), 'Deleted.');
    if (deleted !== undefined) onDone();
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`area-name-${area?.id ?? 'new'}`}>Name</Label>
        <Input id={`area-name-${area?.id ?? 'new'}`} value={name} maxLength={60} placeholder="Paid members" onChange={(e) => setName(e.target.value)} />
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium text-fg">Channels in this area</legend>
        {channels.map((c) => (
          <label key={`${c.community.id}:${c.id}`} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
            <input type="checkbox" className="size-4 pointer-coarse:size-5" checked={picked.has(key({ communityId: c.community.id, channelId: c.id }))} onChange={() => toggle(c)} />
            {c.community.platform === 'telegram' ? c.name : `#${c.name}`}
            {c.kind === 'private' && <span className="text-fg-3">(private)</span>}
            {several && <span className="text-fg-3">· {c.community.name}</span>}
          </label>
        ))}
      </fieldset>
      {hidden.length > 0 && (
        <p className="text-xs text-fg-3">
          Also in this area: {hidden.length === 1 ? '1 channel' : `${hidden.length} channels`} the bot can&apos;t see right now. {hidden.length === 1 ? 'It stays' : 'They stay'} in the area.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void onSave()} mutation={save} disabled={!name.trim()}>
          Save area
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {area && (
          <Button variant="danger-ghost" className="ml-auto" onClick={() => void onDelete()} loading={remove.pending}>
            Delete
          </Button>
        )}
      </div>
      <MutationStatus m={save} />
      <MutationStatus m={remove} />
    </div>
  );
}
