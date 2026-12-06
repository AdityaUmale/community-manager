'use client';

import { useState } from 'react';
import { BrandLogo, type Brand } from './landing/brand-logo';
import { Button } from './ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { Empty, ErrorMessage, Loading } from './states';
import { MutationStatus } from './mutation-status';
import { api } from '@/lib/api';
import { platformName } from '@/lib/brand';
import type { Channel, Settings } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';

/**
 * The channels the bot reads and answers in, one section per connected community (Discord, Slack,
 * Telegram) with its logo, name and how many are ticked: Read (questions and feedback) and Answer
 * (the bot may reply). Saved together with PATCH /settings.
 */
export function ChannelPicker({ wsId, settings, onSaved }: { wsId: string; settings: Settings; onSaved: () => void }) {
  const channels = useApi<{ channels: Channel[] }>(`/w/${wsId}/channels`);
  const [read, setRead] = useState(() => new Set(settings.readChannelIds));
  const [answer, setAnswer] = useState(() => new Set(settings.answerChannelIds));
  const save = useMutation();
  // Unticking every channel quietly stops the bot, so that save asks twice.
  const [stopAsked, setStopAsked] = useState(false);

  if (channels.error) return <ErrorMessage onRetry={() => void channels.reload()}>{channels.error}</ErrorMessage>;
  if (!channels.data) return <Loading label="Loading your channels…" />;
  // Slack's private channels show up once someone invites the bot; it learns from them like any Read channel.
  const list = channels.data.channels.filter((c) => !c.archived && (c.kind === 'text' || c.kind === 'forum' || (c.kind === 'private' && c.community.platform === 'slack')));
  if (list.length === 0) return <Empty>The bot can&apos;t see any channels yet. Check its permissions in Discord, or invite it to a channel in Slack.</Empty>;
  const name = (id: string) => `#${list.find((c) => c.id === id)?.name ?? 'channel'}`;
  // With more than one community, each channel says where it is.
  const several = new Set(list.map((c) => c.community.id)).size > 1;
  const telegramForum = list.some((c) => c.community.platform === 'telegram' && c.id.includes('/'));

  // The bot only answers where it reads, so Answer ticks Read too, and unticking Read unticks Answer.
  function toggleRead(id: string) {
    const nextRead = new Set(read);
    const nextAnswer = new Set(answer);
    if (nextRead.has(id)) {
      nextRead.delete(id);
      nextAnswer.delete(id);
    } else nextRead.add(id);
    setRead(nextRead);
    setAnswer(nextAnswer);
  }

  function toggleAnswer(id: string) {
    const nextAnswer = new Set(answer);
    if (nextAnswer.has(id)) nextAnswer.delete(id);
    else {
      nextAnswer.add(id);
      setRead(new Set(read).add(id));
    }
    setAnswer(nextAnswer);
  }

  async function onSave() {
    if (read.size === 0 && settings.readChannelIds.length > 0 && !stopAsked) {
      setStopAsked(true);
      save.fail('With no channel ticked, the bot stops reading and answering everywhere. Click Save channels again to do that.');
      return;
    }
    setStopAsked(false);
    const answerIds = [...answer].filter((id) => read.has(id));
    let message = "Saved. The bot isn't reading any channels, so it won't do anything.";
    if (answerIds.length) message = `Saved. The bot answers in ${answerIds.map(name).join(', ')}.`;
    else if (read.size) message = "Saved. The bot reads these channels but won't answer anyone until you tick Answer on one.";
    const saved = await save.run(() => api(`/w/${wsId}/settings`, { method: 'PATCH', body: { readChannelIds: [...read], answerChannelIds: answerIds } }), message);
    if (saved !== undefined) onSaved();
  }

  // One section per community, in the order they were connected: its channels, and its platform's notes.
  const groups: { community: Channel['community']; channels: Channel[] }[] = [];
  for (const c of list) {
    const group = groups.find((g) => g.community.id === c.community.id);
    if (group) group.channels.push(c);
    else groups.push({ community: c.community, channels: [c] });
  }

  return (
    <div className="flex flex-col gap-4">
      {groups.map(({ community, channels: rows }) => {
        const reading = rows.filter((c) => read.has(c.id)).length;
        const answering = rows.filter((c) => answer.has(c.id)).length;
        return (
          <section key={community.id} aria-label={`${platformName(community.platform)} · ${community.name}`} className="overflow-hidden rounded-xl bg-surface shadow-[0_0_0_1px_var(--border)]">
            <header className="flex items-center gap-3 border-b border-border bg-surface-2/60 px-4 py-2.5">
              <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-lg bg-surface shadow-control">
                <BrandLogo brand={community.platform as Brand} className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">
                <span className="font-medium text-fg">{platformName(community.platform)}</span>
                <span className="text-fg-3"> · {community.name}</span>
              </span>
              <span className="shrink-0 text-xs text-fg-3 tabular-nums">
                {reading} read · {answering} answered
              </span>
            </header>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">{community.platform === 'telegram' ? 'Chat' : 'Channel'}</TableHead>
                  <TableHead className="w-20 text-center">Read</TableHead>
                  <TableHead className="w-20 text-center">Answer</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="py-0 pl-4">
                      <span className="flex min-h-10 flex-wrap items-center gap-x-1 py-1.5 pointer-coarse:min-h-11">
                        {c.community.platform === 'telegram' ? c.name : `#${c.name}`}
                        {c.kind === 'forum' && <span className="text-fg-3">(forum)</span>}
                        {c.kind === 'private' && <span className="text-fg-3">(private)</span>}
                      </span>
                    </TableCell>
                    <TableCell className="p-0 text-center">
                      <label className="flex min-h-10 pointer-coarse:min-h-11 cursor-pointer items-center justify-center">
                        <input type="checkbox" className="size-4 pointer-coarse:size-5" aria-label={`Read #${c.name}`} checked={read.has(c.id)} onChange={() => toggleRead(c.id)} />
                      </label>
                    </TableCell>
                    <TableCell className="p-0 text-center">
                      <label className="flex min-h-10 pointer-coarse:min-h-11 cursor-pointer items-center justify-center">
                        <input type="checkbox" className="size-4 pointer-coarse:size-5" aria-label={`Answer in #${c.name}`} checked={answer.has(c.id)} onChange={() => toggleAnswer(c.id)} />
                      </label>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {community.platform === 'slack' && (
              <p className="border-t border-border px-4 py-2.5 text-xs text-fg-3">
                The bot joins the public channels you tick. A private channel shows up here once someone runs <code>/invite @cm</code> in it.
              </p>
            )}
            {community.platform === 'telegram' && (
              <p className="border-t border-border px-4 py-2.5 text-xs text-fg-3">
                {telegramForum ? 'Topics show up here once someone posts in them: Telegram doesn’t let bots list topics.' : 'In a group with topics, each topic shows up here once someone posts in it.'}
              </p>
            )}
          </section>
        );
      })}
      <p className="text-xs text-fg-3">In a large community, tick Read only where people ask for help: the bot reads every message in a Read channel, and reading each one has a small AI cost.</p>
      {several && <p className="text-xs text-fg-3">What the team says in a Read channel can be used in answers in every community, unless you put the channel in an area (Settings, Channels, Areas).</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void onSave()} mutation={save}>
          Save channels
        </Button>
        <MutationStatus m={save} />
      </div>
    </div>
  );
}
