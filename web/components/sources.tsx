'use client';

import { AlertTriangle, FileCode2, FileText, FileUp, Globe, Link2, RefreshCw, Trash2, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select } from './ui/select';
import { Textarea } from './ui/textarea';
import { Empty } from './states';
import { Tabs } from './tabs';
import { CardList, CardRow, RowBanner } from './ui/card-list';
import { Panel } from './ui/panel';
import { RowMenu } from './ui/row-menu';
import { MutationStatus } from './mutation-status';
import { api, uploadPdf } from '@/lib/api';
import { docsPrompt } from '@/lib/docs-prompt';
import type { Area, Source } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';
import { useWorkspace } from '@/lib/workspace-context';
import { formatTime } from '@/lib/utils';

const STATUS_VARIANT: Record<string, 'success' | 'destructive' | 'default'> = { ready: 'success', error: 'destructive', pending: 'default', syncing: 'default' };
const STATUS_LABEL: Record<string, string> = { ready: 'Ready', error: 'Failed', pending: 'Reading…', syncing: 'Reading…' };
const KIND_LABEL: Record<Source['kind'], string> = { docs_site: 'Docs site', github_repo: 'GitHub repo', text: 'Pasted docs' };
const KIND_ICON: Record<Source['kind'], LucideIcon> = { docs_site: Globe, github_repo: FileCode2, text: FileText };
// Matches limits.textDocMaxChars on the server.
const TEXT_DOC_MAX_CHARS = 200_000;

/** Who can use a source: everyone (the empty value), or one area's channels. */
function AreaOptions({ areas }: { areas: Area[] }) {
  return (
    <>
      <option value="">Everyone</option>
      {areas.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name} only
        </option>
      ))}
    </>
  );
}

function sourceName(s: Source): string {
  return s.kind === 'text' ? (s.title ?? 'Pasted docs') : s.url;
}

export function SourceList({ wsId, sources, onChange, allowResync, bare = false }: { wsId: string; sources: Source[]; onChange: () => void; allowResync?: boolean; /** Just the rows, for a card that already has its header (Knowledge). */ bare?: boolean }) {
  const resync = useMutation();
  const remove = useMutation();
  const move = useMutation();
  // With areas, each source can be kept for one of them (docs/communities-plan.md § 6.6).
  const areas = useApi<{ areas: Area[] }>(`/w/${wsId}/areas`).data?.areas ?? [];
  // A source kept for an area that was since deleted is used nowhere; it shows as such, so it can be moved back.
  const showAreas = areas.length > 0 || sources.some((s) => s.areaId);
  if (sources.length === 0) return <Empty>No knowledge sources yet.</Empty>;

  async function onRemove(s: Source) {
    if (!window.confirm(`Remove "${sourceName(s)}"? The bot stops using it immediately.`)) return;
    await remove.run(() => api(`/w/${wsId}/sources/${s.id}`, { method: 'DELETE' }), 'Source removed.');
    onChange();
  }

  const ready = sources.filter((x) => x.status === 'ready').length;
  const rows = (
    <>
      <CardList label="Docs">
        {sources.map((s) => {
          const Icon = KIND_ICON[s.kind] ?? FileText;
          return (
            <CardRow
              key={s.id}
              icon={<Icon aria-hidden />}
              iconClassName={s.status === 'error' ? 'bg-danger-soft text-danger shadow-none' : 'text-accent'}
              title={<span className="[overflow-wrap:anywhere]">{sourceName(s)}</span>}
              details={
                <>
                  <span>{KIND_LABEL[s.kind]}</span>
                  {s.lastSyncedAt && (
                    <>
                      <span aria-hidden>·</span>
                      <span>
                        Read <time className="tabular-nums" dateTime={s.lastSyncedAt}>{formatTime(s.lastSyncedAt)}</time>
                      </span>
                    </>
                  )}
                </>
              }
              banner={s.error ? <RowBanner tone="danger" icon={AlertTriangle}>{s.error}</RowBanner> : undefined}
              meta={
                <>
                  {areas.length > 0 && (
                    <Select
                      aria-label={`Who can use ${sourceName(s)}`}
                      value={s.areaId ?? ''}
                      disabled={move.pending}
                      onChange={(e) => void move.run(() => api(`/w/${wsId}/sources/${s.id}/area`, { method: 'POST', body: { areaId: e.target.value || null } }), 'Saved.').then(onChange)}
                    >
                      <option value="">Everyone</option>
                      {areas.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} only
                        </option>
                      ))}
                    </Select>
                  )}
                  <Badge variant={STATUS_VARIANT[s.status] ?? 'secondary'} dot>
                    {s.status === 'pending' || s.status === 'syncing' ? <span className="text-shimmer">{STATUS_LABEL[s.status]}</span> : (STATUS_LABEL[s.status] ?? s.status)}
                  </Badge>
                </>
              }
              actions={
                <RowMenu
                  label={`Actions for ${sourceName(s)}`}
                  groups={[
                    [{ label: 'Read it again', icon: RefreshCw, onSelect: () => void resync.run(() => api(`/w/${wsId}/sources/${s.id}/resync`, { method: 'POST' }), 'Re-sync queued.').then(onChange), hidden: !allowResync || s.kind === 'text' || resync.pending }],
                    [{ label: 'Remove', icon: Trash2, danger: true, onSelect: () => void onRemove(s), hidden: remove.pending }],
                  ]}
                />
              }
            />
          );
        })}
      </CardList>
      <div className="px-4 empty:hidden [&>*]:mb-3">
        <MutationStatus m={resync} />
        <MutationStatus m={remove} />
        <MutationStatus m={move} />
      </div>
    </>
  );
  if (bare) return rows;
  return (
    <Panel title="Your docs" note={`${sources.length} ${sources.length === 1 ? 'doc' : 'docs'} · ${ready} ready`} flush>
      {rows}
    </Panel>
  );
}

type AddKind = 'text' | 'pdf' | 'docs_site';

/**
 * Adding docs: pasted text, a PDF or a docs website. `onDraft`, when given, hears whether
 * something is ready to add and gets a way to add it, so a wizard's Continue can save what was
 * pasted instead of waiting for "Add docs" (null when there's nothing to add yet).
 */
export function AddSourceForm({ wsId, onAdded, onDraft }: { wsId: string; onAdded: () => void; onDraft?: (save: (() => Promise<boolean>) | null) => void }) {
  const [kind, setKind] = useState<AddKind>('text');
  const [url, setUrl] = useState('');
  const [content, setContent] = useState('');
  const [copied, setCopied] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  // With areas, a new doc can be kept for one from the start, so it's never open to everyone, even briefly.
  const areas = useApi<{ areas: Area[] }>(`/w/${wsId}/areas`).data?.areas ?? [];
  const [areaId, setAreaId] = useState('');
  const add = useMutation();
  // The "No docs yet?" prompt fits the kind of community: the code for software and games, the founder's own material for the rest.
  const help = docsPrompt(useWorkspace().data?.settings.communityType);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await save();
  }

  // Something to add: enough pasted text, a PDF picked, or a site typed.
  const ready = { text: content.trim().length >= 40, pdf: file !== null, docs_site: url.trim().length > 0 }[kind];
  useEffect(() => {
    onDraft?.(ready ? save : null);
    // `save` reads the current fields; it changes whenever they do, which `ready`'s inputs cover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onDraft, ready, kind, content, file, url, areaId]);

  /** Adds what's in the form; true once it's saved. */
  async function save(): Promise<boolean> {
    if (kind === 'pdf') {
      if (!file) return false;
      const added = await add.run(
        () => uploadPdf<{ cut: boolean }>(`/w/${wsId}/sources/pdf${areaId ? `?areaId=${encodeURIComponent(areaId)}` : ''}`, file),
        (r) => (r.cut ? 'PDF added. It was long, so only the first part is used. Ready in about a minute.' : 'PDF added. It’s ready in about a minute.'),
      );
      if (added) {
        setFile(null);
        onAdded();
      }
      return Boolean(added);
    }
    const body = kind === 'text' ? { kind, content, areaId: areaId || null } : { kind, url, areaId: areaId || null };
    const ok = await add.run(() => api(`/w/${wsId}/sources`, { method: 'POST', body }), kind === 'text' ? 'Docs added. They are ready in about a minute.' : 'Website added. The bot is reading it now.');
    if (ok) {
      setUrl('');
      setContent('');
      onAdded();
    }
    return Boolean(ok);
  }

  async function copyPrompt() {
    await navigator.clipboard.writeText(help.prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2_000);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-3">
      <Tabs
        label="How to add them"
        value={kind}
        onChange={(id) => setKind(id as AddKind)}
        tabs={[
          { id: 'text', label: 'Paste text', icon: FileText },
          { id: 'pdf', label: 'Upload a PDF', icon: FileUp },
          { id: 'docs_site', label: 'Docs website', icon: Link2 },
        ]}
      />
      {areas.length > 0 && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="source-area">Who can use it</Label>
          <Select id="source-area" className="self-start" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
            <AreaOptions areas={areas} />
          </Select>
        </div>
      )}
      {kind === 'text' ? (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor="doc-content">Your docs</Label>
            <Textarea
              id="doc-content"
              required
              rows={10}
              maxLength={TEXT_DOC_MAX_CHARS}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={help.placeholder}
            />
            <p className="text-xs text-fg-3">
              {content.length.toLocaleString()} / {TEXT_DOC_MAX_CHARS.toLocaleString()} characters. To update them later, paste the new version: it replaces the old one with the same first heading.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" mutation={add} doneLabel="Added" disabled={content.trim().length < 40}>
              Add docs
            </Button>
            {content.trim().length > 0 && content.trim().length < 40 && <span className="text-xs text-fg-3">Paste at least 40 characters: a sentence or two is too little to answer from.</span>}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">No docs yet? Have an AI write them</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-fg-3">
              <li>{help.give}</li>
              <li>Paste the document it writes in the box above.</li>
            </ol>
            <div className="mt-2 flex flex-col gap-2">
              <Textarea readOnly rows={6} value={help.prompt} className="font-mono text-xs" aria-label="Prompt for your AI" />
              <div>
                <Button variant="outline" onClick={() => void copyPrompt()}>
                  {copied ? 'Copied' : 'Copy prompt'}
                </Button>
              </div>
            </div>
          </details>
        </>
      ) : kind === 'pdf' ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="source-pdf">A PDF with text in it</Label>
            <Input id="source-pdf" type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <p className="text-xs text-fg-3">A handbook, course notes or rules, up to 15 MB. To update it later, upload the new version with the same file name.</p>
          </div>
          <Button type="submit" className="self-start" mutation={add} doneLabel="Added" disabled={!file}>
            Add PDF
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-64 flex-1 flex-col gap-1">
            <Label htmlFor="source-url">Docs website URL</Label>
            <Input id="source-url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.example.com" />
          </div>
          <Button type="submit" mutation={add} doneLabel="Added">
            Add source
          </Button>
        </div>
      )}
      <MutationStatus m={add} />
    </form>
  );
}
