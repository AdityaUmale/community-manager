'use client';

import { AlertTriangle, ArrowRight, BookCheck, BookOpen, CircleHelp, Clock, ExternalLink, FilePlus2, FileText, History, MessageSquareReply, MessagesSquare, PenLine, Plus, Search, Trash2, UserRound, X, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { MutationStatus } from '@/components/mutation-status';
import { PageHeader } from '@/components/page-header';
import { SourceTags } from '@/components/source-tag';
import { useTableFits } from '@/components/data-table';
import { AddSourceForm, SourceList } from '@/components/sources';
import { ListCap } from '@/components/ui/list-cap';
import { Async, Empty, StatsSkeleton, TableSkeleton } from '@/components/states';
import { useToast } from '@/components/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Label } from '@/components/ui/label';
import { Panel } from '@/components/ui/panel';
import { DetailList, Modal, ModalFooter } from '@/components/ui/modal';
import { RowMenu } from '@/components/ui/row-menu';
import { Icon } from '@/components/ui/icon';
import { StatTabs } from '@/components/ui/stat-tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { CharCount, Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import type { MemoryRow } from '@/lib/types';
import { useListApi } from '@/lib/use-api';
import { useDraft } from '@/lib/use-draft';
import { useMutation } from '@/lib/use-mutation';
import { useKeys } from '@/lib/shortcuts';
import { cn, FACT_MAX, formatDay } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

type Tab = 'facts' | 'review' | 'docs' | 'old';
type Panel = 'fact' | 'docs' | null;

const TAB_LABELS: Record<Tab, string> = { facts: 'Facts', review: 'Facts that need you', docs: 'Docs', old: 'Old versions' };

/** Where a fact came from, in the founder's terms, with the icon its row shows. */
function origin(m: MemoryRow): { label: string; icon: LucideIcon } {
  if (m.kind === 'verified_answer') return { label: 'Your answer to a question', icon: MessageSquareReply };
  if (m.kind === 'correction') return { label: 'Your correction of an answer', icon: PenLine };
  if (m.sourceMessageUrl) return { label: 'Learned from team chat', icon: MessagesSquare };
  return { label: 'Added by your team', icon: UserRound };
}

function short(text: string): string {
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

/** The reason the server's review sweep holds a card with (`REVIEW_DUE_REASON` in server/src/core/memory.ts). */
const REVIEW_DUE_REASON = 'Review date passed: is this still true?';

/** Held because its review date passed, not for another reason: the team says whether it's still true. */
function reviewDue(m: MemoryRow): boolean {
  return m.status === 'active' && m.needsReview && m.changeReason === REVIEW_DUE_REASON && m.reviewBy !== null && new Date(m.reviewBy).getTime() <= Date.now();
}

/** Not used until the team checks it. */
function isHeld(m: MemoryRow): boolean {
  return m.status === 'active' && (m.needsReview || m.disputed);
}

/** Why a fact is or isn't used right now, in plain words; null when it's simply in use. */
function standing(m: MemoryRow): string | null {
  const now = Date.now();
  if (m.status === 'superseded') return `Replaced${m.supersededAt ? ` on ${formatDay(m.supersededAt)}` : ''}${m.changeReason ? `: ${m.changeReason}` : ''}`;
  if (reviewDue(m)) return m.changeReason ?? REVIEW_DUE_REASON;
  if (m.needsReview) return "The bot couldn't tell what this means on its own. Write it as a full fact.";
  if (m.disputed) return 'Your team said something different about this. Pick the right one.';
  if (m.validFrom && new Date(m.validFrom).getTime() > now) return `Starts ${formatDay(m.validFrom)}`;
  if (m.validUntil && new Date(m.validUntil).getTime() <= now) return `Ended ${formatDay(m.validUntil)}`;
  if (m.validUntil) return `Until ${formatDay(m.validUntil)}`;
  if (m.expectedAt) return `Planned for ${formatDay(m.expectedAt)}, not released yet`;
  return null;
}

/** The tab a link to one fact opens: old versions have their own. */
function tabOfMemory(m: MemoryRow | undefined): Tab {
  return m?.status === 'superseded' ? 'old' : 'facts';
}

function factsFor(tab: Tab, lists: { facts: MemoryRow[]; held: MemoryRow[]; old: MemoryRow[] }): MemoryRow[] {
  if (tab === 'review') return lists.held;
  if (tab === 'old') return lists.old;
  return lists.facts;
}

/** Under the docs count: how many there are when some aren't ready yet. */
function docsNote(ready: number, total: number): string {
  if (total === 0) return 'None added yet';
  if (total > ready) return `of ${total} docs`;
  return 'All read';
}

/** The note beside a list's title: how many, and for old versions what they are. */
function factsNote(tab: Tab, n: number, searching: boolean): string {
  const count = `${n} ${n === 1 ? 'fact' : 'facts'}${searching ? ' match' : ''}`;
  if (tab === 'old') return `${count} · replaced by newer ones, not used`;
  if (tab === 'review') return `${count} · not used until checked`;
  return count;
}

/** Facts drawn at once, then "Show more". */
const FACTS_PAGE = 60;
/** Facts the server sends at a time. */
const FACTS_BATCH = 500;

/** Shows `#memory-<id>` once its tab is drawn. */
function scrollToFact(id: string) {
  requestAnimationFrame(() => document.getElementById(`memory-${id}`)?.scrollIntoView({ block: 'center' }));
}

export default function MemoriesPage() {
  const ws = useWorkspace();
  const { wsId, reload: reloadWorkspace } = ws;
  const memories = useListApi<{ memories: MemoryRow[]; total: number }>(`/w/${wsId}/memories`, FACTS_BATCH);
  // Facts drawn at once; "Show more" draws the next page. A link to one fact draws them all, so it's there to scroll to.
  const [drawn, setDrawn] = useState(FACTS_PAGE);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('facts');
  const [panel, setPanel] = useState<Panel>(null);
  const [view, setView] = useFactView();
  const wide = useTableFits();
  const toast = useToast();
  useKeys({ '/': () => document.getElementById('memory-search')?.focus() });

  // Links land on a tab: #docs (the Overview, Settings, the command palette) or #memory-<id> (one fact).
  const ready = Boolean(ws.data && memories.data);
  const list = memories.data?.memories;
  useEffect(() => {
    if (!ready) return;
    function openHash() {
      const hash = decodeURIComponent(window.location.hash.slice(1));
      if (hash === 'docs') setTab('docs');
      else if (hash.startsWith('memory-')) {
        const id = hash.slice('memory-'.length);
        setTab(tabOfMemory(list?.find((m) => m.id === id)));
        setDrawn(Infinity);
        scrollToFact(id);
      }
    }
    openHash();
    window.addEventListener('hashchange', openHash);
    return () => window.removeEventListener('hashchange', openHash);
  }, [ready, list]);

  async function reload() {
    await Promise.all([memories.reload(), reloadWorkspace()]);
  }

  // Deleting can be undone, so it runs at once and offers Undo instead of asking first.
  async function onDelete(m: MemoryRow): Promise<void> {
    try {
      await api(`/w/${wsId}/memories/${m.id}`, { method: 'DELETE' });
      toast({ message: `Deleted “${short(m.content)}”`, action: { label: 'Undo', run: () => void undo(m.id) } });
    } catch (err) {
      toast({ message: errorMessage(err), ok: false });
    }
    await reload();
  }

  async function undo(id: string) {
    try {
      await api(`/w/${wsId}/memories/${id}/restore`, { method: 'POST' });
      toast({ message: 'Brought it back.' });
    } catch (err) {
      toast({ message: errorMessage(err), ok: false });
    }
    await reload();
  }

  function openPanel(next: Exclude<Panel, null>) {
    setPanel(next);
    setTab(next === 'fact' ? 'facts' : 'docs');
  }

  function showFact(id: string) {
    setTab('facts');
    setDrawn(Infinity);
    scrollToFact(id);
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-accent-soft text-accent shadow-control">
              <BookOpen className="size-3.5" aria-hidden />
            </span>
            Knowledge
          </span>
        }
        description={
          <>
            What the bot knows and answers from: facts your team taught it, and your docs. When a fact needs you, it also shows up in the{' '}
            <Link className="text-accent hover:underline" href={`/w/${wsId}/inbox?tab=facts`}>
              Inbox
            </Link>
            .
          </>
        }
        actions={
          <>
            <Button onClick={() => openPanel('fact')}>
              <Plus className="size-4" aria-hidden /> Teach a fact
            </Button>
            <Button variant="outline" onClick={() => openPanel('docs')}>
              <FilePlus2 className="size-4" aria-hidden /> Add docs
            </Button>
          </>
        }
      />

      {panel === 'fact' && (
        <Panel title="Teach the bot a fact" note="Used in answers right away" className="[--card-ring:var(--accent-line)]" action={<ClosePanel onClose={() => setPanel(null)} />}>
          <AddFact wsId={wsId} onAdded={() => void reload()} onCancel={() => setPanel(null)} />
        </Panel>
      )}
      {panel === 'docs' && (
        <Panel title="Add docs" note="The bot answers from them" className="[--card-ring:var(--accent-line)]" action={<ClosePanel onClose={() => setPanel(null)} />}>
          <AddSourceForm
            wsId={wsId}
            onAdded={() => {
              void reloadWorkspace();
              setTab('docs');
            }}
          />
        </Panel>
      )}

      <Async state={memories}>
        {(data) => {
          // The docs come with the workspace; wait for it so the counts don't start at 0.
          if (!ws.data)
            return (
              <div className="flex flex-col gap-4">
                <StatsSkeleton />
                <TableSkeleton columns={3} />
              </div>
            );
          const sources = ws.data.sources;
          const active = data.memories.filter((m) => m.status === 'active');
          const held = active.filter(isHeld);
          const old = data.memories.filter((m) => m.status === 'superseded');
          const readyDocs = sources.filter((s) => s.status === 'ready').length;
          const q = query.trim().toLowerCase();
          const matches = (m: MemoryRow) => !q || `${m.content} ${m.question ?? ''} ${m.rawContent ?? ''}`.toLowerCase().includes(q);
          // Facts that need the team come first: the bot doesn't use them until someone looks.
          const facts = [...held, ...active.filter((m) => !isHeld(m))];
          // A tab whose last fact was dealt with falls back to Facts.
          const current: Tab = (tab === 'review' && !held.length) || (tab === 'old' && !old.length) ? 'facts' : tab;
          const shown = factsFor(current, { facts, held, old }).filter(matches);
          // Phones get the stacked list; wider screens the table or the grid, as picked.
          const layout: FactView = wide ? view : 'list';
          const factRows = shown.slice(0, drawn).map((m) => <Fact key={m.id} wsId={wsId} memory={m} view={layout} onChanged={() => void reload()} onDelete={() => onDelete(m)} onShowNewer={showFact} />);

          return (
            <>
              {/* One card, as Dub's analytics: the numbers are the tabs, and what they open sits under them. */}
              <section className="card overflow-hidden">
                <StatTabs
                  label="Show"
                  controls="knowledge-panel"
                  value={current}
                  onChange={(id) => setTab(id as Tab)}
                  tabs={[
                    { id: 'facts', label: 'Facts in use', value: active.length - held.length, note: `${active.length} in all`, tone: 'accent' },
                    { id: 'review', label: 'Need you', value: held.length, note: held.length ? 'Not used until checked' : 'All clear', tone: 'warning', disabled: !held.length },
                    { id: 'docs', label: 'Docs ready', value: readyDocs, note: docsNote(readyDocs, sources.length), tone: 'success' },
                    { id: 'old', label: 'Old versions', value: old.length, note: old.length ? 'Replaced by newer facts' : 'None yet', tone: 'neutral', disabled: !old.length },
                  ]}
                />
                <div id="knowledge-panel" role="tabpanel" aria-label={TAB_LABELS[current]}>
                  {current === 'docs' ? (
                    <section id="docs" aria-label="Docs">
                      {sources.length === 0 ? (
                        <div className="p-4">
                          <Empty
                            icon={<FileText />}
                            title="No docs yet"
                            action={
                              <Button onClick={() => openPanel('docs')}>
                                <FilePlus2 className="size-4" aria-hidden /> Add docs
                              </Button>
                            }
                          >
                            Paste your docs or link your docs website. The bot answers from them.
                          </Empty>
                        </div>
                      ) : (
                        <SourceList wsId={wsId} sources={sources} onChange={() => void reloadWorkspace()} allowResync bare />
                      )}
                    </section>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
                        <p className="min-w-0 flex-1 text-sm font-medium text-fg-3">{factsNote(current, shown.length, Boolean(q))}</p>
                        <div className="relative w-full sm:w-64">
                          <Label htmlFor="memory-search" className="sr-only">
                            Search facts
                          </Label>
                          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3" aria-hidden />
                          <Input id="memory-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search facts" className="pr-9 pl-8" />
                          <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 pointer-coarse:hidden">/</Kbd>
                        </div>
                        {wide && <ViewSwitch value={view} onChange={setView} />}
                      </div>
                      {shown.length === 0 ? (
                        <div className="p-4">
                          <NoFacts query={query.trim()} onClear={() => setQuery('')} onTeach={() => openPanel('fact')} />
                        </div>
                      ) : layout === 'table' ? (
                        <table aria-label={TAB_LABELS[current]} className="w-full table-fixed border-collapse">
                          <colgroup>
                            <col />
                            <col className="w-[130px]" />
                            <col className="w-[170px]" />
                            <col className="w-[110px]" />
                            <col className="w-[96px]" />
                          </colgroup>
                          <thead>
                            <tr className="h-10 border-b border-border bg-surface-2/70 text-left">
                              <th className="pl-4 text-sm font-medium text-fg-3">Fact</th>
                              <th className="px-3 text-sm font-medium text-fg-3">Source</th>
                              <th className="px-3 text-sm font-medium text-fg-3">Status</th>
                              <th className="px-3 text-sm font-medium text-fg-3">Added</th>
                              <th className="pr-4">
                                <span className="sr-only">Actions</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>{factRows}</tbody>
                        </table>
                      ) : layout === 'grid' ? (
                        <ul aria-label={TAB_LABELS[current]} className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-[repeat(auto-fill,minmax(240px,1fr))]">
                          {factRows}
                        </ul>
                      ) : (
                        <ul aria-label={TAB_LABELS[current]} className="divide-y divide-border">
                          {factRows}
                        </ul>
                      )}
                      {shown.length > drawn && (
                        <div className="flex justify-center border-t border-border px-4 py-3">
                          <Button variant="outline" size="sm" onClick={() => setDrawn((n) => n + FACTS_PAGE)}>
                            Show {Math.min(FACTS_PAGE, shown.length - drawn)} more of {shown.length.toLocaleString('en-US')}
                          </Button>
                        </div>
                      )}
                      {shown.length <= drawn && <ListCap shown={data.memories.length} total={data.total} noun="facts and versions" step={FACTS_BATCH} loading={memories.loading} onMore={memories.loadMore} />}
                    </>
                  )}
                </div>
              </section>
            </>
          );
        }}
      </Async>
    </div>
  );
}

function NoFacts({ query, onClear, onTeach }: { query: string; onClear: () => void; onTeach: () => void }) {
  if (query) {
    return (
      <Empty
        icon={<Search />}
        title={`No facts match “${query}”`}
        action={
          <Button variant="outline" onClick={onClear}>
            Clear search
          </Button>
        }
      />
    );
  }
  return (
    <Empty
      icon={<BookOpen />}
      title="No facts yet"
      action={
        // The header already has the primary "Teach a fact"; one blue button per screen.
        <Button variant="outline" onClick={onTeach}>
          <Plus className="size-4" aria-hidden /> Teach a fact
        </Button>
      }
    >
      The bot learns when your team answers questions in your community, or when you teach it here.
    </Empty>
  );
}

function ClosePanel({ onClose }: { onClose: () => void }) {
  return (
    <Tooltip label="Close">
      <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
        <X className="size-4" />
      </Button>
    </Tooltip>
  );
}

function AddFact({ wsId, onAdded, onCancel }: { wsId: string; onAdded: () => void; onCancel: () => void }) {
  const [text, setText] = useDraft(`draft:fact:${wsId}`);
  const add = useMutation();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const res = await add.run(() => api<{ message: string }>(`/w/${wsId}/memories`, { method: 'POST', body: { text } }), (r) => r.message);
    if (res) {
      setText('');
      onAdded();
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-2">
      <Label htmlFor="new-fact" className="sr-only">
        The fact
      </Label>
      <Textarea id="new-fact" autoFocus required minLength={5} maxLength={FACT_MAX} value={text} onChange={(e) => setText(e.target.value)} className="min-h-20" placeholder="e.g. The Android app is on Google Play: https://play.google.com/…" aria-describedby="new-fact-count new-fact-hint" />
      <CharCount id="new-fact-count" length={text.length} max={FACT_MAX} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" mutation={add} doneLabel="Added" disabled={text.trim().length < 5}>
          Save fact
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <span id="new-fact-hint" className="text-xs text-fg-3 sm:ml-2">
          Same as /cm-remember in chat. A newer fact replaces an older one that says otherwise.
        </span>
      </div>
      <MutationStatus m={add} />
    </form>
  );
}

/** The color of a fact's icon: amber while held, gray once replaced, cobalt in use. */
function factIconTone(held: boolean, old: boolean): string {
  if (held) return 'bg-warning-soft text-warning';
  if (old) return 'bg-surface-2 text-fg-4';
  return 'bg-accent-soft text-accent';
}

type FactView = 'table' | 'grid' | 'list';

const VIEW_KEY = 'cm:facts-view';

/** Table or grid, as last picked on this device. */
function useFactView(): [FactView, (next: FactView) => void] {
  const [view, setView] = useState<FactView>('table');
  useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === 'grid') setView('grid');
    } catch {
      // Storage can be off; the table is the default.
    }
  }, []);
  function pick(next: FactView) {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Not remembered, which is fine.
    }
  }
  return [view, pick];
}

/** Table or grid, as two joined icon buttons (the calendar design's documents view switch). */
function ViewSwitch({ value, onChange }: { value: FactView; onChange: (next: FactView) => void }) {
  return (
    <div role="group" aria-label="Show facts as" className="flex rounded-lg border border-border bg-surface-2 p-0.5">
      {(
        [
          ['table', 'Table', 'rows'],
          ['grid', 'Grid', 'grid'],
        ] as const
      ).map(([id, label, glyph]) => (
        <Tooltip key={id} label={label}>
          <button
            type="button"
            aria-label={label}
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className={cn('press grid size-[26px] place-items-center rounded-md', value === id ? 'bg-surface text-fg shadow-xs [&_[data-icon]]:text-fg-2' : 'hover:bg-surface-3')}
          >
            <Icon name={glyph} />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

/** Where a fact came from, tinted like the calendar design's category badges. */
function FactSource({ memory }: { memory: MemoryRow }) {
  const from = origin(memory);
  const tone =
    memory.kind === 'verified_answer' ? 'bg-success-soft text-success' : memory.kind === 'correction' ? 'bg-accent-soft text-accent' : memory.sourceMessageUrl ? 'bg-warning-soft text-warning' : 'bg-surface-2 text-fg-2';
  const label = memory.kind === 'verified_answer' ? 'Your answer' : memory.kind === 'correction' ? 'Correction' : memory.sourceMessageUrl ? 'Team chat' : 'Added here';
  return (
    <span title={from.label} className={cn('inline-flex h-[22px] w-fit shrink-0 items-center rounded-[6px] px-1.5 text-xs font-medium whitespace-nowrap', tone)}>
      {label}
    </span>
  );
}

/** Whether the bot uses the fact now. `quiet` leaves out "In use", for the phone list. */
function FactStatus({ memory, quiet = false }: { memory: MemoryRow; quiet?: boolean }) {
  const note = standing(memory);
  if (memory.status === 'superseded') return <Badge variant="secondary">Replaced</Badge>;
  if (isHeld(memory))
    return (
      <Badge variant="warning" dot>
        {memory.needsReview ? 'Not used yet' : 'On hold'}
      </Badge>
    );
  if (note)
    return (
      <Badge variant="outline" className="max-w-full">
        <Clock className="size-3 shrink-0" aria-hidden />
        <span className="truncate">{note}</span>
      </Badge>
    );
  if (quiet) return null;
  return (
    <Badge variant="success" dot>
      In use
    </Badge>
  );
}

/** What a fact's last action said, under its row (a row of its own in the table). */
function FactNotice({ table, children }: { table: boolean; children: ReactNode }) {
  if (table)
    return (
      <tr>
        <td colSpan={5} className="px-4 py-2 text-sm">
          {children}
        </td>
      </tr>
    );
  return <li className="px-4 py-2 text-sm">{children}</li>;
}

/**
 * One fact as a row of the list, after Dub's link rows: where it came from, the fact, a details
 * line, and a "⋯" menu. A held fact gets an amber strip with what to do. Clicking it opens the
 * fact in a modal (as in the Kargul calendar design): everything about it, editing, and its actions.
 */
function Fact({ wsId, memory, view, onChanged, onDelete, onShowNewer }: { wsId: string; memory: MemoryRow; view: FactView; onChanged: () => void; onDelete: () => Promise<void>; onShowNewer: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState(memory.content);
  const [question, setQuestion] = useState(memory.question ?? '');
  const save = useMutation();
  const restore = useMutation();
  const confirm = useMutation();
  const old = memory.status === 'superseded';
  const held = isHeld(memory);
  const note = standing(memory);
  const teamSaid = memory.rawContent && memory.rawContent.trim() !== memory.content.trim() ? memory.rawContent : null;
  const said = memory.sourceAt ?? memory.createdAt;
  const from = origin(memory);
  const FactIcon = held ? AlertTriangle : from.icon;
  const rowId = `memory-${memory.id}`;

  async function onRestore() {
    const ok = await restore.run(() => api(`/w/${wsId}/memories/${memory.id}/restore`, { method: 'POST' }), 'Restored. The fact that replaced it is now an old version.');
    if (ok) {
      setOpen(false);
      onChanged();
    }
  }

  async function onConfirm() {
    const ok = await confirm.run(() => api(`/w/${wsId}/memories/${memory.id}/confirm`, { method: 'POST' }), 'Kept. The bot uses it again and asks you again in 30 days.');
    if (ok) onChanged();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const ok = await save.run(
      () => api(`/w/${wsId}/memories/${memory.id}`, { method: 'PATCH', body: { content, question: question.trim() ? question : null, expectedUpdatedAt: memory.updatedAt } }),
      'Saved. The bot uses your wording now.',
    );
    if (ok) {
      setEditing(false);
      onChanged();
    }
  }

  function openFact(edit: boolean) {
    setContent(memory.content);
    setQuestion(memory.question ?? '');
    setEditing(edit);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setEditing(false);
  }

  // A click on the row opens the fact, unless it was on one of the row's own controls.
  function onRowClick(e: MouseEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest('a, button, [role="menuitem"]')) return;
    if (window.getSelection()?.toString()) return;
    openFact(false);
  }

  const tile = (
    <span aria-hidden className={cn('grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-3.5', factIconTone(held, old))}>
      <FactIcon />
    </span>
  );

  const title = (fit: string) => (
    <button type="button" data-row-id={rowId} onClick={() => openFact(false)} title={memory.content} className={cn('min-w-0 rounded-sm text-left text-sm font-medium break-words focus-visible:outline-offset-2', old ? 'text-fg-2' : 'text-fg', fit)}>
      {memory.content}
    </button>
  );

  const actions = (
    <div className="flex items-center justify-end gap-0.5">
      {old ? (
        <Button size="sm" variant="outline" onClick={() => void onRestore()} loading={restore.pending}>
          Restore
        </Button>
      ) : (
        <Tooltip label="Edit">
          <Button size="icon-sm" variant="ghost" aria-label={`Edit “${short(memory.content)}”`} onClick={() => openFact(true)}>
            <Icon name="edit" />
          </Button>
        </Tooltip>
      )}
      <RowMenu
        label={`Actions for “${short(memory.content)}”`}
        groups={[
          [
            { label: 'Open', icon: ArrowRight, onSelect: () => openFact(false) },
            { label: 'See the newer fact', icon: ArrowRight, onSelect: () => memory.supersededById && onShowNewer(memory.supersededById), hidden: !old || !memory.supersededById },
            { label: 'Open the source message', icon: ExternalLink, href: memory.sourceMessageUrl ?? undefined, external: true, hidden: !memory.sourceMessageUrl },
          ],
          [{ label: 'Delete', icon: Trash2, danger: true, onSelect: () => void onDelete(), hidden: old }],
        ]}
      />
    </div>
  );

  const badges = (
    <>
      <Badge variant="secondary">{from.label}</Badge>
      {held && <Badge variant="warning">{memory.needsReview ? 'Not used yet' : 'On hold'}</Badge>}
      {old && <Badge variant="secondary">Replaced</Badge>}
      {!held && !old && note && (
        <Badge variant="outline">
          <Clock className="size-3" aria-hidden />
          {note}
        </Badge>
      )}
    </>
  );

  return (
    <>
      {view === 'table' ? (
        <tr id={rowId} onClick={onRowClick} className={cn('group h-14 cursor-pointer border-b border-border transition-colors duration-150 last:border-b-0 hover:bg-surface-2/60', held && 'bg-warning-soft/40')}>
          <td className="py-2.5 pl-4">
            <div className="flex min-w-0 items-center gap-3">
              {tile}
              <span className="flex min-w-0 flex-col gap-1">
                {title('truncate')}
                {(memory.question || memory.communityId) && (
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-fg-3">
                    {memory.question && <span className="truncate">Answers “{memory.question}”</span>}
                    <SourceTags ids={[memory.communityId]} />
                  </span>
                )}
              </span>
            </div>
          </td>
          <td className="px-3">
            <FactSource memory={memory} />
          </td>
          <td className="px-3">
            <FactStatus memory={memory} />
          </td>
          <td className="px-3 text-sm text-fg-2 tabular-nums">{formatDay(said)}</td>
          <td className="pr-3">{actions}</td>
        </tr>
      ) : view === 'grid' ? (
        <li id={rowId} className={cn('group flex min-w-0 flex-col overflow-hidden rounded-xl border bg-surface transition-colors duration-150', held ? 'border-warning-line' : 'border-border hover:border-border-strong')}>
          <div onClick={onRowClick} className="flex flex-1 cursor-pointer flex-col gap-3 p-4">
            <div className="flex items-start justify-between gap-2">
              {tile}
              <FactStatus memory={memory} />
            </div>
            {title('line-clamp-4 leading-[1.4]')}
            {memory.question && <p className="line-clamp-2 text-xs text-fg-3">Answers “{memory.question}”</p>}
          </div>
          <div className="flex items-center gap-2 border-t border-border bg-surface-2/50 py-1.5 pr-1.5 pl-3">
            <FactSource memory={memory} />
            <span className="truncate text-xs text-fg-3 tabular-nums">{formatDay(said)}</span>
            <span className="ml-auto">{actions}</span>
          </div>
        </li>
      ) : (
        <li id={rowId} className={cn('flex items-center gap-1 pr-2', held && 'bg-warning-soft/40')}>
          <div onClick={onRowClick} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pl-4">
            {tile}
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              {title('line-clamp-2 leading-[1.35]')}
              <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                <FactSource memory={memory} />
                <FactStatus memory={memory} quiet />
              </span>
            </span>
          </div>
          {actions}
        </li>
      )}
      {!open && (save.message || save.error || restore.message || restore.error || confirm.error) && (
        <FactNotice table={view === 'table'}>
          <MutationStatus m={save} />
          <MutationStatus m={restore} />
          <MutationStatus m={confirm} />
        </FactNotice>
      )}

      <Modal
        open={open}
        onClose={close}
        label={old ? 'Old version of a fact' : 'Fact'}
        width="md"
        onClosed={() => document.querySelector<HTMLElement>(`#${CSS.escape(rowId)} [data-row-id]`)?.focus({ preventScroll: true })}
      >
        <div className="flex flex-col gap-5 p-5">
          <header className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">{badges}</div>
            {!editing && <h2 className="text-base leading-[1.4] font-semibold wrap-anywhere whitespace-pre-line text-fg">{memory.content}</h2>}
          </header>
          {editing ? (
            <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-2">
              {memory.question !== null && (
                <>
                  <Label htmlFor={`q-${memory.id}`}>Question it answers (optional)</Label>
                  <Input id={`q-${memory.id}`} maxLength={300} value={question} readOnly={save.pending} onChange={(e) => setQuestion(e.target.value)} />
                </>
              )}
              <Label htmlFor={`c-${memory.id}`}>The fact, as the bot should know it</Label>
              {/* Read-only while saving, so nothing typed then is lost when the form closes. */}
              <Textarea id={`c-${memory.id}`} required minLength={3} maxLength={FACT_MAX} value={content} readOnly={save.pending} onChange={(e) => setContent(e.target.value)} autoFocus aria-describedby={`c-${memory.id}-count`} className="min-h-28" />
              <CharCount id={`c-${memory.id}-count`} length={content.length} max={FACT_MAX} />
              <div className="flex gap-2">
                <Button type="submit" mutation={save}>
                  Save fact
                </Button>
                <Button variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <DetailList
              rows={[
                ['Came from', from.label],
                ['Learned', `${formatDay(said)}${memory.revisedAt ? ` · edited ${formatDay(memory.revisedAt)}` : ''}`],
                ...(memory.question ? ([['Answers', `“${memory.question}”`]] as [string, ReactNode][]) : []),
                ['Your team’s words', <span key="words" className="whitespace-pre-line text-fg-2">“{teamSaid ?? memory.rawContent ?? memory.content}”</span>],
                ...(memory.communityId ? ([['Community', <SourceTags key="from" ids={[memory.communityId]} />]] as [string, ReactNode][]) : []),
                ...(note ? ([[old ? 'Why it was replaced' : 'Standing', note]] as [string, ReactNode][]) : []),
              ]}
            />
          )}
          <MutationStatus m={save} />
          <MutationStatus m={restore} />
          {!editing && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              {old ? (
                <>
                  <Button onClick={() => void onRestore()} loading={restore.pending}>
                    Restore this version
                  </Button>
                  {memory.supersededById && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        close();
                        onShowNewer(memory.supersededById!);
                      }}
                    >
                      See the newer fact
                    </Button>
                  )}
                </>
              ) : (
                <Button variant="outline" onClick={() => setEditing(true)}>
                  <PenLine aria-hidden /> Edit
                </Button>
              )}
              {memory.sourceMessageUrl && (
                <a href={memory.sourceMessageUrl} target="_blank" rel="noreferrer" className="press inline-flex h-[30px] items-center gap-1.5 rounded-md border border-border bg-surface px-[11px] text-sm font-medium text-fg hover:bg-surface-2">
                  <ExternalLink className="size-3.5 text-fg-4" aria-hidden /> Source message
                </a>
              )}
              {!old && (
                <Button
                  variant="destructive"
                  className="ml-auto"
                  onClick={() => {
                    close();
                    void onDelete();
                  }}
                >
                  <Trash2 aria-hidden /> Delete
                </Button>
              )}
            </div>
          )}
        </div>
        {held && note && !editing && (
          <ModalFooter note={note}>
            <Link href={`/w/${wsId}/inbox?tab=facts`} className="press inline-flex h-7 items-center rounded-md border border-border bg-surface px-2 text-sm font-medium text-fg hover:bg-surface-2">
              Check it in the Inbox
            </Link>
            {reviewDue(memory) && (
              <Button size="sm" onClick={() => void onConfirm()} loading={confirm.pending}>
                Still true
              </Button>
            )}
          </ModalFooter>
        )}
      </Modal>
    </>
  );
}
