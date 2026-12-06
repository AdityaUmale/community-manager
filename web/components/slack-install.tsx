'use client';

import { useState } from 'react';
import { Button } from './ui/button';
import { ErrorMessage } from './states';
import { api, errorMessage } from '@/lib/api';

/**
 * "Add to Slack": Slack's install page asks a workspace owner or admin to approve the bot, then
 * sends them back to this dashboard. With `workspaceId` the Slack workspace joins that workspace
 * instead of starting a new one.
 */
export function SlackInstall({ workspaceId }: { workspaceId?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  async function start() {
    setOpening(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>('/slack/install', { method: 'POST', body: workspaceId ? { workspaceId } : {} });
      window.location.href = url;
    } catch (err) {
      setError(errorMessage(err));
      setOpening(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button className="self-start" variant="outline" disabled={opening} onClick={() => void start()}>
        {opening ? 'Opening Slack…' : 'Add to Slack'}
      </Button>
      <p className="text-xs text-fg-3">
        Slack asks you to approve what the bot can do: read and post in the channels you pick, see who&apos;s in the workspace, read files people attach, and create one private channel, #cm-approvals, for cards that need your OK.
      </p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </div>
  );
}
