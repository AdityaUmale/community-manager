'use client';

import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import { ErrorMessage, Notice } from './states';
import { api, errorMessage } from '@/lib/api';
import type { TelegramSetupStatus } from '@/lib/types';

interface Setup {
  code: string;
  /** The number to tap in Telegram. */
  matchCode: number;
  openUrl: string;
  groupUrl: string;
}

/**
 * Adds a Telegram group in two taps (docs/platforms-plan.md § 7): open the bot and confirm, which
 * links your Telegram account and is where cards will reach you; then add the bot to the group.
 * With `workspaceId` the group joins that workspace instead of starting a new one.
 */
export function TelegramSetup({ workspaceId, onDone }: { workspaceId?: string; onDone?: () => void }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [status, setStatus] = useState<TelegramSetupStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      setSetup(await api<Setup>('/telegram/setup', { method: 'POST', body: workspaceId ? { workspaceId } : {} }));
      setStatus(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setStarting(false);
    }
  }

  // Telegram has the next steps; this page checks every few seconds until the group is connected.
  const code = setup?.code;
  const finished = Boolean(status?.done || status?.expired);
  useEffect(() => {
    if (!code || finished) return;
    const timer = setInterval(() => {
      void api<TelegramSetupStatus>(`/telegram/setup/${code}`).then(setStatus, () => undefined);
    }, 3_000);
    return () => clearInterval(timer);
  }, [code, finished]);
  // Parents pass a new callback each render, so it's read from a ref and called once per setup.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const done = Boolean(status?.done);
  useEffect(() => {
    if (done) onDoneRef.current?.();
  }, [done]);

  if (!setup) {
    const label = 'Add the bot to a Telegram group';
    return (
      <div className="flex flex-col gap-2">
        <Button className="self-start" variant="outline" disabled={starting} onClick={() => void start()}>
          {starting ? 'Starting…' : label}
        </Button>
        {error && <ErrorMessage>{error}</ErrorMessage>}
      </div>
    );
  }

  if (status?.done) {
    return (
      <Notice>
        The bot is in {status.groupName}.{' '}
        {status.workspaceId && !workspaceId && (
          <Link className="font-medium underline" href={`/w/${status.workspaceId}/onboarding`}>
            Set it up now
          </Link>
        )}
      </Notice>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-3 text-sm">
      <ol className="flex list-decimal flex-col gap-3 pl-5">
        <li>
          <a className="font-medium underline" href={setup.openUrl} target="_blank" rel="noreferrer">
            Open the bot in Telegram
          </a>{' '}
          and tap <strong className="text-base">{setup.matchCode}</strong>. Cards that need your OK will come to this private chat.
          {status?.linked && (
            <span className="mt-1 flex items-center gap-1.5 text-success">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden />
              Linked{status.telegramName ? ` as ${status.telegramName}` : ''}.
            </span>
          )}
        </li>
        <li>
          <a className="font-medium underline" href={setup.groupUrl} target="_blank" rel="noreferrer">
            Add the bot to your group
          </a>
          . Pick a group you own, or one where you&apos;re an admin who can add admins.
        </li>
      </ol>
      <p role="status" className="text-xs text-fg-3">
        {status?.expired ? 'This link expired. Start again.' : 'This page updates by itself. The links work for 30 minutes.'}
      </p>
      {status?.expired && (
        <Button className="self-start" variant="outline" onClick={() => void start()}>
          Start again
        </Button>
      )}
    </div>
  );
}
