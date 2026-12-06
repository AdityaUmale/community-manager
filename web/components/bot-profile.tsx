'use client';

import { useState, type ChangeEvent } from 'react';
import { MutationStatus } from './mutation-status';
import { ErrorMessage } from './states';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { api } from '@/lib/api';
import { brand } from '@/lib/brand';
import type { Settings } from '@/lib/types';
import { useMutation } from '@/lib/use-mutation';

/** The logo travels as base64 inside the API's 1 MB request limit. */
const MAX_LOGO_BYTES = 700 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/gif'];

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image'));
    reader.readAsDataURL(file);
  });
}

/** The bot's name and logo in this Discord server only. */
export function BotProfileForm({ wsId, settings, onSaved }: { wsId: string; settings: Settings; onSaved: () => void }) {
  const [name, setName] = useState(settings.botName ?? '');
  const [logo, setLogo] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const save = useMutation();
  const preview = logo ?? settings.botAvatarUrl;

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setFileError(null);
    setLogo(null);
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) return setFileError('Use a PNG, JPG or GIF image.');
    if (file.size > MAX_LOGO_BYTES) return setFileError('Use an image under 700 KB.');
    setLogo(await readAsDataUrl(file));
  }

  // Only what changed is sent: a name change needs a Discord permission a logo change doesn't.
  async function submit(body: { name?: string | null; avatar?: string | null }, message: string) {
    const saved = await save.run(() => api(`/w/${wsId}/bot-profile`, { method: 'PUT', body }), message);
    if (saved === undefined) return;
    setLogo(null);
    if (body.name !== undefined) setName(body.name ?? '');
    onSaved();
  }

  const newName = name.trim() || null;
  const changes = { ...(newName !== settings.botName ? { name: newName } : {}), ...(logo ? { avatar: logo } : {}) };
  const resets = { ...(settings.botName ? { name: null } : {}), ...(settings.botAvatarUrl ? { avatar: null } : {}) };

  return (
    <div className="flex flex-col gap-4" data-testid="bot-profile">
      {/* How a reply looks in the server, updating as the name and logo change. */}
      <figure className="flex flex-col gap-2">
        <figcaption className="text-xs font-medium text-fg-3">Preview</figcaption>
        <div aria-hidden className="flex gap-3 rounded-xl bg-surface-2 px-4 py-3">
          <img src={preview || '/brand/avatar.png'} alt="" className="size-10 shrink-0 rounded-full object-cover" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-fg">{name.trim() || brand.productName}</span>
              <span className="rounded bg-accent px-1 text-[10px] leading-4 font-semibold text-on-accent">APP</span>
              <span className="text-xs text-fg-4">Today at 14:02</span>
            </span>
            <span className="text-sm text-fg-2">Replays of every live session are in #replays within a day. Here&apos;s the guide: Getting started → Replays.</span>
          </span>
        </div>
      </figure>
      <div className="flex items-center gap-3">
        {/* The preview above shows the logo; this row only picks it. */}
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-medium text-fg">Logo</span>
          {/* The real file input is hidden; its label is the button, so it works by keyboard too. */}
          <label htmlFor="bot-logo" className="press inline-flex h-8 w-fit cursor-pointer items-center rounded-md border border-border-strong bg-surface px-3 text-sm font-medium text-fg shadow-xs hover:bg-surface-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent pointer-coarse:h-10">
            {preview ? 'Choose another image' : 'Choose an image'}
            <input id="bot-logo" type="file" accept="image/png,image/jpeg,image/gif" className="sr-only" onChange={(e) => void onFile(e)} />
          </label>
          <span className="text-xs text-fg-3">PNG, JPEG or GIF, under 700 KB.</span>
        </div>
      </div>
      {fileError && <ErrorMessage>{fileError}</ErrorMessage>}
      <div className="flex flex-col gap-1">
        <Label htmlFor="bot-name">Name</Label>
        <Input id="bot-name" value={name} maxLength={32} placeholder="The bot's name in this server" onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button disabled={save.pending || !Object.keys(changes).length} onClick={() => void submit(changes, 'Saved. Discord may take a moment to show it.')}>
          Save name and logo
        </Button>
        {(settings.botName || settings.botAvatarUrl) && (
          <Button variant="outline" disabled={save.pending} onClick={() => void submit(resets, 'Back to the default name and logo.')}>
            Reset to default
          </Button>
        )}
      </div>
      <MutationStatus m={save} />
    </div>
  );
}
