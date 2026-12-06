'use client';

import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { Me } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { LinkSignInButton } from './sign-in';
import { ErrorMessage, Loading, Notice } from './states';
import { Button } from './ui/button';

/**
 * Adds a Discord server to this workspace: pick one of the servers you manage, add the bot in the
 * Discord tab, and the server joins this workspace instead of starting its own. A server that
 * already has the bot keeps its workspace.
 */
export function DiscordAdd({ workspaceId, onDone, returnTo }: { workspaceId: string; onDone: () => void; /** Where linking a Discord account comes back to; Settings by default. */ returnTo?: string }) {
  const me = useApi<Me>('/me');
  const reloadMe = me.reload;
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const added = adding ? me.data?.guilds.find((g) => g.id === adding && g.workspaceId === workspaceId) : undefined;

  // Until the bot shows up, check every few seconds and when the person comes back to this tab.
  useEffect(() => {
    if (!adding || added) return;
    const onFocus = () => void reloadMe();
    window.addEventListener('focus', onFocus);
    const timer = setInterval(() => void reloadMe(), 3_000);
    const stop = setTimeout(() => setAdding(null), 30 * 60_000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [reloadMe, adding, added]);
  // Parents pass a new callback each render, so it's read from a ref and called once per server.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const addedId = added?.id;
  useEffect(() => {
    if (addedId) onDoneRef.current();
  }, [addedId]);

  async function add(guildId: string) {
    setError(null);
    // The tab opens during the click, so pop-up blockers allow it; it goes to Discord once the server is noted.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
      const { url } = await api<{ url: string }>(`/w/${workspaceId}/discord/add`, { method: 'POST', body: { guildId } });
      if (tab) tab.location.href = url;
      else window.location.href = url;
      setAdding(guildId);
    } catch (err) {
      tab?.close();
      setError(errorMessage(err));
    }
  }

  const reconnect = (text: string) => (
    <p className="flex flex-wrap items-center justify-between gap-2 text-sm text-fg-2">
      <span>{text}</span>
      <LinkSignInButton provider="discord" callbackURL={returnTo ?? `/w/${workspaceId}/settings/communities`}>
        Connect Discord
      </LinkSignInButton>
    </p>
  );

  if (me.error && !me.data) return <ErrorMessage onRetry={() => void reloadMe()}>{me.error}</ErrorMessage>;
  if (!me.data) return <Loading rows={1} />;
  if (!me.data.user.discordId) return reconnect('First connect your Discord account, so the servers you manage show here.');
  if (me.data.discordError === 'expired') return reconnect('Discord needs you to sign in again before your servers show here.');
  if (me.data.discordError === 'unavailable') return <p className="text-sm text-fg-3">Discord didn&apos;t answer, so your servers can&apos;t be shown right now. Reload in a minute.</p>;

  const free = me.data.guilds.filter((g) => !g.workspaceId || g.id === adding);
  const elsewhere = me.data.guilds.filter((g) => g.workspaceId && g.workspaceId !== workspaceId && g.id !== adding);
  return (
    <div className="flex flex-col gap-2 text-sm">
      {added && <Notice>The bot was added to {added.name}.</Notice>}
      {free.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {free.map((g) => (
            <li key={g.id} className="flex items-center justify-between gap-4 px-3 py-2">
              <span className="truncate text-fg">{g.name}</span>
              {g.workspaceId === workspaceId ? (
                <span className="shrink-0 text-xs text-fg-3">Added</span>
              ) : (
                <Button variant="outline" size="sm" onClick={() => void add(g.id)}>
                  {adding === g.id ? 'Open Discord again' : 'Add bot to this workspace'}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && !added && (
        <p role="status" className="text-xs text-fg-3">
          Finish in the Discord tab. This page updates by itself.
        </p>
      )}
      {free.length === 0 && <p className="text-fg-3">No Discord server you manage is waiting for the bot.</p>}
      {elsewhere.length > 0 && <p className="text-xs text-fg-3">Already in their own workspace: {elsewhere.map((g) => g.name).join(', ')}.</p>}
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </div>
  );
}
