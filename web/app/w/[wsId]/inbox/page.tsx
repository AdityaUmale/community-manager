'use client';

import { CheckCircle2, ExternalLink, Inbox as InboxIcon, Link2, MessageSquareReply, PenLine, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { PageHeader } from '@/components/page-header';
import { RichText } from '@/components/rich-text';
import { CommunityFilter, SourceTags, useCommunityFilter, useSourceCount } from '@/components/source-tag';
import { SplitView, setQuery, useSelection } from '@/components/split-view';
import { SinceLastVisit } from '@/components/since-last-visit';
import { Empty, ErrorMessage, ListSkeleton } from '@/components/states';
import { Tabs } from '@/components/tabs';
import { useToast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import type { IconName } from '@/components/ui/icon';
import { ListCap } from '@/components/ui/list-cap';
import { SaidList } from '@/components/ui/said';
import { Timeline, type TimelineStep } from '@/components/ui/timeline';
import { Chip, LeadIcon, ListCard, ListRow as InboxRow } from '@/components/ui/list-card';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Label } from '@/components/ui/label';
import { CharCount, Textarea } from '@/components/ui/textarea';
import { MODAL_ACTIONS, actionOf } from '@/lib/actions';
import { api, errorMessage } from '@/lib/api';
import { approvalPlace } from '@/lib/brand';
import { CARD_GROUPS, CHOICE_KINDS, NOTICE_KINDS, age, cardButtonVariant, groupOf, kindIcon, presentCard, primaryButton, softButton, splitQuestion, type CardPresentation, type Quote } from '@/lib/cards';
import { useKeys, useModKey } from '@/lib/shortcuts';
import { TRACKERS } from '@/lib/trackers';
import type { Connection, InboxCard } from '@/lib/types';
import { useListApi } from '@/lib/use-api';
import { cn, formatDate, formatTime } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

/** The longest answer or reply a card's form takes, as the API does. */
const LONG_MAX = 3_000;

/** Icons on the secondary buttons of a card, so Edit and Link read at a glance. */
const BUTTON_ICONS: Record<string, LucideIcon> = { edit_create: PenLine, edit: PenLine, rewrite: PenLine, link: Link2, answer: MessageSquareReply, done: CheckCircle2 };

/** A card's icon and its tint in the list: blue for bugs, amber for requests, gray for the rest. */
function glyph(card: InboxCard, shown: CardPresentation): { name: IconName; tone: 'accent' | 'warning' | 'neutral' | 'success' } {
  switch (card.kind) {
    case 'new_feedback':
      return shown.label === 'Request' ? { name: 'idea', tone: 'warning' } : { name: 'bug', tone: 'accent' };
    case 'merge_suggestion':
      return { name: 'merge', tone: 'neutral' };
    case 'escalation':
      return { name: 'question', tone: 'neutral' };
    case 'shipped_reply':
      return { name: 'megaphone', tone: 'success' };
    case 'live_check':
      return { name: 'rocket', tone: 'neutral' };
    case 'done_suggestion':
      return { name: 'check', tone: 'success' };
    case 'memory_conflict':
    case 'memory_review':
      return { name: 'book', tone: 'neutral' };
    case 'budget_notice':
    case 'plan_notice':
    case 'setup_notice':
      return { name: 'warning', tone: 'warning' };
    default:
      return { name: 'inbox', tone: 'neutral' };
  }
}

const SUBMIT_LABEL: Record<string, string> = { answer: 'Post answer', save: "Save, don't reply", edit_create: 'Create issue', link: 'Link issue', edit: 'Post reply', rewrite: 'Save fact', done: 'Mark done', decline: 'Decline' };

/** What the toast says while an action that reaches the outside world runs. */
const PENDING_LABEL: Record<string, string> = { create: 'Creating the issue…', edit_create: 'Creating the issue…', post: 'Posting the reply…', edit: 'Posting the reply…', answer: 'Posting your answer…', save: 'Saving…', link: 'Linking the issue…', done: 'Marking it done…', decline: 'Declining…' };

type Result = { ok: boolean; message: string; url?: string; undoable?: boolean };

/** Cards the server sends at a time. */
const INBOX_BATCH = 100;

export default function InboxPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Inbox />
    </Suspense>
  );
}

function Inbox() {
  const { wsId, reload: reloadWorkspace, data: ws } = useWorkspace();
  const tracker = ws?.connections.find((c) => c.isDefault);
  const inbox = useListApi<{ cards: InboxCard[]; total: number }>(`/w/${wsId}/inbox`, INBOX_BATCH);
  const toast = useToast();
  const pathname = usePathname();
  const params = useSearchParams();
  // Cards being acted on leave the list at once; a failure brings them back.
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  // Cards decided while the list couldn't be loaded again: hidden until a fresh list no longer has them, so nobody decides one twice.
  const [decided, setDecided] = useState<Set<string>>(new Set());
  // What someone typed into a card's form when sending it failed, so it's there when they open the form again.
  const [drafts, setDrafts] = useState<Map<string, { action: string; fields: Record<string, string> }>>(new Map());

  const from = useCommunityFilter();
  const waiting = (inbox.data?.cards ?? []).filter((c) => !leaving.has(c.id) && !decided.has(c.id));
  const all = waiting.filter((c) => from.matches(c.communityIds));
  const wanted = params.get('tab');
  // The open tab stays when its last card is decided, so the next ⌘Enter can't land on a different kind of card.
  const groups = [...CARD_GROUPS, { id: 'other', label: 'Other', kinds: [] as string[], icon: kindIcon('import_summary') }].map((g) => ({ ...g, count: all.filter((c) => groupOf(c.kind) === g.id).length })).filter((g) => g.count > 0 || g.id === wanted);
  const tab = wanted && groups.some((g) => g.id === wanted) ? wanted : 'all';
  const tabLabel = groups.find((g) => g.id === tab)?.label;
  const cards = tab === 'all' ? all : all.filter((c) => groupOf(c.kind) === tab);
  const { selected, select } = useSelection(cards.map((c) => c.id));
  const card = cards.find((c) => c.id === selected) ?? null;
  const place = approvalPlace(ws?.workspace.approvalPlatform ?? 'discord');

  function setTab(id: string) {
    const next = new URLSearchParams();
    if (id !== 'all') next.set('tab', id);
    if (from.current) next.set('from', from.current);
    setQuery(pathname, next);
  }

  async function act(cardId: string, action: string, fields?: Record<string, string>): Promise<boolean> {
    const isUndo = action === 'undo';
    if (!isUndo) {
      // Move on to the next card straight away, the way an inbox should feel.
      const at = cards.findIndex((c) => c.id === cardId);
      const next = cards[at + 1] ?? cards[at - 1];
      setLeaving((s) => new Set(s).add(cardId));
      if (selected === cardId) {
        select(next?.id ?? null);
        // Keep the keyboard where the work is: on the next card, or the list when none is left.
        requestAnimationFrame(() => document.querySelector<HTMLElement>(next ? `[data-row-id="${CSS.escape(next.id)}"]` : '[data-testid="inbox-list"], [data-testid="inbox-done"]')?.focus());
      }
      if (PENDING_LABEL[action]) toast({ message: PENDING_LABEL[action], pending: true });
    }
    let result: Result;
    try {
      result = await api<Result>(`/w/${wsId}/cards/${cardId}/action`, { method: 'POST', body: { action, fields } });
    } catch (err) {
      result = { ok: false, message: errorMessage(err) };
    }
    toast({
      message: result.ok || !fields ? result.message : `${result.message} What you wrote is kept: open the card to send it again.`,
      ok: result.ok,
      link: result.url ? { label: 'Open issue', href: result.url } : undefined,
      action: result.undoable ? { label: 'Undo', run: () => void act(cardId, 'undo') } : !result.ok && !isUndo ? { label: 'Retry', run: () => void act(cardId, action, fields) } : undefined,
    });
    setDrafts((d) => {
      const next = new Map(d);
      if (!result.ok && fields) next.set(cardId, { action, fields });
      else if (result.ok) next.delete(cardId);
      return next;
    });
    const [listed] = await Promise.all([inbox.reload(), reloadWorkspace()]);
    setDecided((s) => {
      const next = new Set(s);
      // Only a list loaded after the decision can show the card again (after an Undo, or reopened by someone).
      if (result.ok && !isUndo && !listed) next.add(cardId);
      else next.delete(cardId);
      return next;
    });
    setLeaving((s) => {
      const next = new Set(s);
      next.delete(cardId);
      return next;
    });
    // A failure brings the card back; so does a successful Undo.
    if (result.ok === isUndo) select(cardId);
    return result.ok;
  }

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-accent-soft text-accent shadow-control">
              <InboxIcon className="size-3.5" aria-hidden />
            </span>
            Inbox
          </span>
        }
        description={<>Everything waiting for you. The same cards are in {place}, so you can decide in either place.</>}
      />
      {inbox.error && <ErrorMessage onRetry={() => void inbox.reload()}>{inbox.error}</ErrorMessage>}
      {!inbox.data && !inbox.error && <ListSkeleton />}
      {inbox.data &&
        (waiting.length === 0 ? (
          <div className="flex flex-col gap-6">
            <Empty compact tone="success" icon="check" title="Nothing needs you" data-testid="inbox-done" tabIndex={-1}>
              New bug reports, questions the bot couldn&apos;t answer and facts to check show up here and in {place}.
            </Empty>
            <SinceLastVisit />
          </div>
        ) : (
          <>
            {(groups.length > 1 || from.communities.length > 0) && (
              <div className="-mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                {groups.length > 1 ? <Tabs label="Kind" className="min-w-0 basis-full sm:basis-auto" tabs={[{ id: 'all', label: 'All', count: all.length }, ...groups]} value={tab} onChange={setTab} /> : <span />}
                <CommunityFilter filter={from} />
              </div>
            )}
            {all.length === 0 ? (
              <Empty
                icon={<CheckCircle2 />}
                title="Nothing from this community needs you"
                action={
                  <Button variant="outline" onClick={() => from.set(null)}>
                    Show all {waiting.length} waiting
                  </Button>
                }
              />
            ) : cards.length === 0 ? (
              <div data-testid="inbox-done" tabIndex={-1} className="outline-none">
                <Empty icon={<CheckCircle2 />} title={`${tabLabel ?? 'This tab'}: all done`} action={<Button variant="outline" onClick={() => setTab('all')}>Show all {all.length} waiting</Button>}>
                  The rest of the Inbox is under All.
                </Empty>
              </div>
            ) : (
              <SplitView
                label="Card"
                onClose={() => select(null)}
                list={
                  <ListCard title={tabLabel && tab !== 'all' ? tabLabel : 'Waiting for you'} description={
                      <>
                        {cards.length} {cards.length === 1 ? 'card' : 'cards'} · oldest first<span className="pointer-coarse:hidden"> · j / k to move</span>
                      </>
                    }
                  >
                    <ul aria-label="Waiting for you" data-testid="inbox-list" role="list" className="grid gap-0.5 p-1.5">
                      {cards.map((c, i) => {
                        const shown = presentCard(c);
                        const g = glyph(c, shown);
                        return (
                          <InboxRow
                            key={c.id}
                            rowId={c.id}
                            testId="inbox-row"
                            selected={c.id === selected}
                            tabbable={c.id === selected || (!selected && i === 0)}
                            onClick={() => select(c.id)}
                            wrap
                            lead={<LeadIcon name={g.name} tone={c.id === selected ? 'accent' : g.tone} />}
                            title={shown.title}
                            subtitle={
                              <>
                                <span className="truncate">{shown.meta}</span>
                                <SourceTags ids={c.communityIds} />
                              </>
                            }
                            trailing={
                              <Chip>
                                <time dateTime={c.createdAt} title={formatDate(c.createdAt)} className="tabular-nums">
                                  {age(c.createdAt)}
                                </time>
                              </Chip>
                            }
                          />
                        );
                      })}
                    </ul>
                    <ListCap shown={inbox.data.cards.length} total={inbox.data.total} noun="cards" step={INBOX_BATCH} loading={inbox.loading} onMore={inbox.loadMore} />
                  </ListCard>
                }
                detail={card && <DecisionCard key={card.id} card={card} tracker={tracker} draft={drafts.get(card.id)} onAction={act} />}
              />
            )}
          </>
        ))}
    </>
  );
}

function trackerName(tracker: Connection | undefined): string | null {
  if (!tracker) return null;
  return tracker.provider === 'github' && tracker.destination.repo ? `GitHub (${tracker.destination.repo})` : TRACKERS[tracker.provider].name;
}

/** The heading over the card's own text. */
function sectionTitle(kind: string): string {
  if (kind === 'new_feedback') return 'The report';
  if (NOTICE_KINDS.has(kind)) return 'Details';
  return 'What the bot noticed';
}

/** "What happens" for the card kinds where the outcome can be named before acting. */
function outcomeLine(card: InboxCard, tracker: Connection | undefined): string | null {
  if (card.kind === 'new_feedback') {
    const where = trackerName(tracker);
    if (!where) return 'No tracker connected yet: connect one in Setup to file this.';
    return `Creates an issue in ${where} with this summary and the reports below.`;
  }
  if (card.kind === 'escalation') return 'Your answer is posted in the asker’s thread as a reply from the team, and the bot remembers it.';
  if (card.kind === 'shipped_reply') return 'Posts the reply below in the original thread and mentions the people who reported it.';
  if (card.kind === 'merge_suggestion') return 'Merging adds these reports to one item, so everyone hears when it ships.';
  if (NOTICE_KINDS.has(card.kind)) return 'Nothing to decide. It stays here until you dismiss it.';
  return null;
}

/** Button labels that name the destination when the dashboard knows it. */
function buttonLabel(card: InboxCard, label: string, action: string, tracker: Connection | undefined): string {
  const where = tracker ? TRACKERS[tracker.provider].name : null;
  if (card.kind === 'new_feedback' && action === 'create' && where) return `Create issue in ${where}`;
  return label;
}

function DecisionCard({
  card,
  tracker,
  draft,
  onAction,
}: {
  card: InboxCard;
  tracker: Connection | undefined;
  draft?: { action: string; fields: Record<string, string> };
  onAction: (cardId: string, action: string, fields?: Record<string, string>) => Promise<boolean>;
}) {
  const { wsId } = useWorkspace();
  // A form whose sending failed opens again with what was typed.
  const [openAction, setOpenAction] = useState<string | null>(draft && MODAL_ACTIONS[draft.action] ? draft.action : null);
  const [pending, setPending] = useState(false);
  const mod = useModKey();
  const primary = primaryButton(card);
  const soft = softButton(card);
  const editAction = card.buttons.map((b) => actionOf(b.customId)).find((a) => MODAL_ACTIONS[a] && a !== (primary && actionOf(primary.customId)));
  const outcome = outcomeLine(card, tracker);
  const shown = presentCard(card);
  // With one community there are no source tags, so no "From" row either.
  const sources = useSourceCount(card.communityIds);
  const Icon = shown.icon;
  // An unanswered question is its own title; its quote then only adds who asked.
  const asker = card.kind === 'escalation' ? shown.quotes[0] : undefined;
  const evidence = asker ? shown.quotes.slice(1) : shown.quotes;
  // A long question gets its first sentence as the heading and the rest as text under it.
  const question = asker ? splitQuestion(shown.title) : null;
  // Short facts ("Labels: ui") go in the details column. Sentences, links and the numbered choices
  // of a card ("1. Said on 1 Oct") are what the card is about, so they stay in the main column.
  const longFields = shown.fields.filter((f) => /^\d/.test(f.name) || f.value.length > 32 || f.value.includes('\n') || f.value.includes('http'));
  const shortFields = shown.fields.filter((f) => !longFields.includes(f));
  // A team reply the bot couldn't use: told as what happened, with the fact written right here. Its
  // main action is writing the fact; "Is this still true?" shares the kind but its main action is "Still true".
  const review = card.kind === 'memory_review' && primary && actionOf(primary.customId) === 'rewrite' ? reviewOf(shown) : null;
  const [fact, setFact] = useState(draft?.action === 'rewrite' ? (draft.fields.text ?? '') : '');
  const factBox = useRef<HTMLTextAreaElement>(null);
  function saveFact() {
    if (!fact.trim()) return factBox.current?.focus();
    void run('rewrite', { text: fact.trim() });
  }
  // A question is answered right under it, not from a form at the foot of the card.
  const inlineAnswer = card.kind === 'escalation' && card.buttons.some((b) => actionOf(b.customId) === 'answer');
  const [reply, setReply] = useState(draft && (draft.action === 'answer' || draft.action === 'save') ? (draft.fields.text ?? '') : '');
  const replyBox = useRef<HTMLTextAreaElement>(null);
  function sendReply(action: 'answer' | 'save') {
    if (!reply.trim()) return replyBox.current?.focus();
    void run(action, { text: reply.trim() });
  }

  async function run(action: string, fields?: Record<string, string>) {
    if (pending) return;
    setPending(true);
    try {
      if (await onAction(card.id, action, fields)) setOpenAction(null);
    } finally {
      setPending(false);
    }
  }

  /** ⌘Enter: the card's main action. */
  function submitMain() {
    if (review) saveFact();
    else if (inlineAnswer) sendReply('answer');
    else trigger(primary);
  }

  function trigger(button: InboxCard['buttons'][number] | undefined) {
    if (!button) return;
    const action = actionOf(button.customId);
    if (MODAL_ACTIONS[action]) setOpenAction(action);
    else void run(action);
  }

  useKeys(
    {
      'mod+enter': submitMain,
      s: () => trigger(soft),
      e: () => editAction && setOpenAction(editAction),
    },
    !openAction,
  );

  // The decision strip's left side: what the main action does, or the card's own note.
  const note = review ? 'The bot answers from the fact as soon as it’s saved.' : (outcome ?? card.view?.footer ?? null);
  // Facts about the card that aren't its kind or its time (those are in the meta line): its number,
  // reporters, where it came from, and the card's short fields ("Labels: ui").
  const properties: [string, ReactNode][] = [
    ...(shown.number !== null ? ([['Item', `#${shown.number}`]] as [string, ReactNode][]) : []),
    ...(shown.reporters !== null ? ([['Reporters', shown.reporters.toLocaleString('en-US')]] as [string, ReactNode][]) : []),
    ...(sources > 0 ? ([['From', <span key="from" className="flex flex-wrap gap-1"><SourceTags ids={card.communityIds} /></span>]] as [string, ReactNode][]) : []),
    ...shortFields.map((f) => [f.name, <RichText key={f.name} className="inline" text={f.value} />] as [string, ReactNode]),
  ];
  // Secondary buttons on the left of the strip, the main one last, on the right (the calendar design's dialog foot).
  const ordered = [...card.buttons].sort((a, b) => rank(a) - rank(b));
  function rank(b: InboxCard['buttons'][number]): number {
    if (b.url) return 0;
    if (b === soft) return 1;
    if (b === primary) return 3;
    return 2;
  }
  const choices = CHOICE_KINDS.has(card.kind);

  return (
    <article data-testid="inbox-card" className="@container flex flex-col max-lg:min-h-[calc(100dvh-80px)]">
      {/* After the calendar design's detail dialog: the kind and when on one line, the title, then the
          card's facts as short label and value pairs; no second column repeating the header. */}
      <header className="flex flex-col gap-3 border-b border-border p-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <LeadIcon name={glyph(card, shown).name} tone={glyph(card, shown).tone} />
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-fg-3">
            <span className="font-medium text-fg-2">{shown.label}</span>
            <span aria-hidden>·</span>
            <time dateTime={card.createdAt} title={formatDate(card.createdAt)} className="tabular-nums">
              {formatTime(card.createdAt)}
            </time>
            {card.view?.url && (
              <>
                <span aria-hidden>·</span>
                <a href={card.view.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                  Open in chat <ExternalLink className="size-3" aria-hidden />
                </a>
              </>
            )}
          </p>
        </div>
        <h2 className="text-lg leading-[1.35] font-semibold text-pretty wrap-anywhere text-fg">{question ? question.head : shown.title}</h2>
        {question?.rest && <RichText className="-mt-1 flex flex-col gap-1 text-sm leading-relaxed whitespace-pre-line wrap-anywhere text-fg-2" text={question.rest} />}
        {asker && <Attribution quote={asker} verb="Asked by" />}
        {properties.length > 0 && (
          <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
            {properties.map(([k, v]) => (
              <div key={k} className="flex min-w-0 items-center gap-1.5">
                <dt className="shrink-0 text-fg-4">{k}</dt>
                <dd className="min-w-0 font-medium wrap-anywhere text-fg-2">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </header>

      <div className="flex min-w-0 flex-1 flex-col gap-6 p-5">
        {inlineAnswer && (
          <AnswerBox
            cardId={card.id}
            text={reply}
            onText={setReply}
            box={replyBox}
            pending={pending}
            onSend={sendReply}
            ignore={soft}
            onIgnore={() => trigger(soft)}
            asker={asker?.author ?? null}
          />
        )}
        {review ? (
          <ReviewBody review={review} fact={fact} onFact={setFact} onSave={saveFact} factBox={factBox} cardId={card.id} />
        ) : (
          <>
        {evidence.length > 0 && (
          <section aria-label="What people said" className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold text-fg">
              What people said
              <span className="ml-1.5 font-mono text-xs font-normal text-fg-4 tabular-nums">{evidence.length}</span>
            </h3>
            <SaidList items={evidence.map((q, i) => ({ id: String(i), author: q.author, meta: q.platform, href: q.url ?? undefined, body: <RichText className="flex flex-col gap-1 whitespace-pre-line" text={q.text} /> }))} />
            {shown.moreQuotes && <p className="pl-9 text-xs text-fg-3">{shown.moreQuotes}</p>}
          </section>
        )}
        {(shown.summary || longFields.length > 0) && (
          // The bot's side in one panel: its summary first, then each longer field under its own label.
          <section aria-label={sectionTitle(card.kind)} className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold text-fg">{sectionTitle(card.kind)}</h3>
            <div className="flex flex-col divide-y divide-border rounded-xl bg-surface-2/70 px-4">
              {shown.summary && <RichText className="flex flex-col gap-1 py-3.5 text-sm leading-relaxed wrap-anywhere text-fg-2" text={shown.summary} />}
              {longFields.map((f, i) => (
                <div key={i} className="flex flex-col gap-1 py-3.5">
                  <span className="text-xs font-medium text-fg-3">{f.name}</span>
                  <RichText className="flex flex-col gap-1 text-sm leading-relaxed wrap-anywhere text-fg" text={f.value} />
                </div>
              ))}
            </div>
          </section>
        )}
          </>
        )}
      </div>

      {!inlineAnswer && (openAction && MODAL_ACTIONS[openAction] ? (
        <ActionForm key={openAction} cardId={card.id} action={openAction} prefill={draft?.action === openAction ? { ...card.prefill, ...draft.fields } : card.prefill} pending={pending} onCancel={() => setOpenAction(null)} onSubmit={(fields) => run(openAction, fields)} />
      ) : (
        // The decision, as the calendar design's dialog foot: what the main action does on the left, the buttons on the right.
        <footer className={cn('sticky bottom-0 mt-auto flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border bg-surface-2 px-5 py-3', choices && 'flex-col items-stretch')}>
          {note && <p className={cn('min-w-0 text-xs leading-relaxed font-medium text-fg-3', choices ? '' : 'flex-1 basis-60')}>{note}</p>}
          <div className={cn('flex flex-wrap items-center gap-2', choices ? 'flex-col items-stretch sm:flex-row sm:items-center' : 'ml-auto justify-end')}>
            {card.kind === 'plan_notice' && (
              <Link href={`/w/${wsId}/settings/billing`} className="inline-flex items-center px-1 text-sm font-medium text-accent hover:underline">
                Open Billing
              </Link>
            )}
            {ordered.map((b) => {
              if (b.url) {
                return (
                  <a key={b.customId || b.url} href={b.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-1 text-sm font-medium text-accent hover:underline">
                    {b.label} <ExternalLink className="size-3" />
                  </a>
                );
              }
              const action = actionOf(b.customId);
              const isPrimary = b === primary;
              const isSoft = b === soft;
              // The fact is written in the card, so its main button saves it.
              if (review && isPrimary) {
                return (
                  <Button key={b.customId} disabled={pending || !fact.trim()} loading={pending} onClick={saveFact}>
                    Save the fact
                    <Kbd tone="on-accent">{mod}↵</Kbd>
                  </Button>
                );
              }
              const ButtonIcon = isPrimary ? undefined : BUTTON_ICONS[action];
              return (
                <Button
                  key={b.customId}
                  variant={cardButtonVariant(card, b)}
                  disabled={pending}
                  aria-expanded={MODAL_ACTIONS[action] ? false : undefined}
                  onClick={() => trigger(b)}
                  className={cn(choices && 'h-auto min-h-8 justify-start py-1.5 text-left whitespace-normal')}
                >
                  {ButtonIcon && <ButtonIcon className="size-3.5 shrink-0" aria-hidden />}
                  {buttonLabel(card, b.label, action, tracker)}
                  {isPrimary && <Kbd tone="on-accent">{mod}↵</Kbd>}
                  {isSoft && <Kbd>S</Kbd>}
                </Button>
              );
            })}
          </div>
        </footer>
      ))}
    </article>
  );
}

/** The answer to a question, written right under it: post it in the thread, or only save it. */
function AnswerBox({
  cardId,
  text,
  onText,
  box,
  pending,
  onSend,
  ignore,
  onIgnore,
  asker,
}: {
  cardId: string;
  text: string;
  onText: (text: string) => void;
  box: React.RefObject<HTMLTextAreaElement | null>;
  pending: boolean;
  onSend: (action: 'answer' | 'save') => void;
  ignore: InboxCard['buttons'][number] | undefined;
  onIgnore: () => void;
  asker: string | null;
}) {
  const mod = useModKey();
  const id = `${cardId}-answer`;
  const empty = !text.trim();
  return (
    <section aria-label="Your answer" className="flex flex-col gap-2.5">
      <Label htmlFor={id}>Your answer</Label>
      <Textarea
        id={id}
        ref={box}
        value={text}
        maxLength={LONG_MAX}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSend('answer');
          }
        }}
        placeholder="Write the answer the bot should give next time"
        className="min-h-28"
        aria-describedby={`${id}-help`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={pending || empty} loading={pending} onClick={() => onSend('answer')}>
          Post answer
          <Kbd tone="on-accent">{mod}↵</Kbd>
        </Button>
        <Button variant="outline" disabled={pending || empty} onClick={() => onSend('save')}>
          Save, don&apos;t reply
        </Button>
        {ignore && (
          <Button variant="ghost" className="ml-auto" disabled={pending} onClick={onIgnore}>
            {ignore.label}
            <Kbd>S</Kbd>
          </Button>
        )}
      </div>
      <p id={`${id}-help`} className="text-xs leading-relaxed text-fg-3">
        Post answer replies to {asker ?? 'the asker'} in their thread as the team. Save, don&apos;t reply only teaches the bot, for old questions or ones already answered. Both are remembered for next time.
      </p>
    </section>
  );
}

interface Review {
  reply: Quote | undefined;
  question: string | null;
  reason: string;
  related: string | null;
}

/**
 * The parts of "The bot can't use this team reply yet" (reviewCard in server/src/core/memoryChecks.ts):
 * the reply is the card's quote, the question an "In reply to" line, the reason the "Why" field
 * before its instruction, and the facts it may change a field of their own.
 */
function reviewOf(shown: CardPresentation): Review {
  const why = shown.fields.find((f) => f.name === 'Why')?.value ?? '';
  return {
    reply: shown.quotes[0],
    question: shown.summary.match(/^In reply to: “([\s\S]+)”$/)?.[1] ?? null,
    reason: why.split(/\.\s+Write what it means/)[0].replace(/\.$/, ''),
    related: shown.fields.find((f) => f.name.startsWith('It may change'))?.value ?? null,
  };
}

/** What happened, as Dub's activity timeline (asked, replied, held back), then the fact to write. */
function ReviewBody({ review, fact, onFact, onSave, factBox, cardId }: { review: Review; fact: string; onFact: (text: string) => void; onSave: () => void; factBox: React.RefObject<HTMLTextAreaElement | null>; cardId: string }) {
  const { reply, question, reason, related } = review;
  const id = `${cardId}-fact`;
  const steps: TimelineStep[] = [
    ...(question ? [{ key: 'asked', icon: 'question' as const, title: 'A member asked', children: <p className="text-sm text-fg-2">“{question}”</p> }] : []),
    {
      key: 'replied',
      icon: 'team',
      tone: 'accent',
      title: reply?.author ? `${reply.author} replied` : 'Your team replied',
      meta: reply?.url && (
        <a href={reply.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
          Open in {reply.platform ?? 'chat'} <ExternalLink className="size-3" aria-hidden />
        </a>
      ),
      children: reply && <RichText className="flex flex-col gap-1 rounded-xl rounded-tl-sm bg-surface-2 px-3.5 py-2.5 text-sm whitespace-pre-line wrap-anywhere text-fg" text={reply.text} />,
    },
    { key: 'held', icon: 'bot', tone: 'warning', title: 'The bot held it back', children: reason && <p className="text-sm text-fg-2">{reason}.</p> },
  ];
  return (
    <>
      <Timeline label="What happened" steps={steps} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>Write it as a fact the bot can use</Label>
        <Textarea
          id={id}
          ref={factBox}
          value={fact}
          maxLength={LONG_MAX}
          onChange={(e) => onFact(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              onSave();
            }
          }}
          placeholder={question ? `A full sentence that answers “${question.length > 60 ? `${question.slice(0, 60)}…` : question}”` : 'A full sentence the bot can answer from'}
          className="min-h-24"
        />
        <p className="text-xs text-fg-3">Say it in full, so it makes sense without the question, for example “The --json flag shipped in version 1.8.”</p>
      </div>
      {related && (
        <section aria-label="Facts it may change" className="flex flex-col gap-2 rounded-xl bg-surface-2/70 px-4 py-3.5">
          <h3 className="text-xs font-medium text-fg-3">It may change these, so the bot asks you about them for now</h3>
          <RichText className="flex flex-col gap-1 text-sm whitespace-pre-line text-fg-2" text={related} />
        </section>
      )}
    </>
  );
}

/** "— maya · Discord · Open" under a quote: who said it, and a link back to where. */
function Attribution({ quote, verb }: { quote: Quote; verb?: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-fg-3">
      {quote.author && (
        <span>
          {verb ? `${verb} ` : '— '}
          <span className="font-medium text-fg-2">{quote.author}</span>
        </span>
      )}
      {quote.url && (
        <>
          {quote.author && <span aria-hidden>·</span>}
          <a href={quote.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
            Open in {quote.platform ?? 'chat'} <ExternalLink className="size-3" />
          </a>
        </>
      )}
    </p>
  );
}

function ActionForm({
  cardId,
  action,
  prefill,
  pending,
  onCancel,
  onSubmit,
}: {
  cardId: string;
  action: string;
  prefill: Record<string, string>;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (fields: Record<string, string>) => Promise<void>;
}) {
  const spec = MODAL_ACTIONS[action];
  const [fields, setFields] = useState<Record<string, string>>(() => Object.fromEntries(spec.inputs.map((i) => [i.id, prefill[i.id] ?? ''])));
  const [problem, setProblem] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const mod = useModKey();

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input, textarea')?.focus();
  }, []);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const empty = spec.inputs.find((i) => !i.label.includes('(optional)') && !fields[i.id].trim());
    if (empty) return setProblem(`“${empty.label}” can't be empty.`);
    setProblem(null);
    void onSubmit(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.trim()])));
  }

  // ⌘Enter sends from inside the fields; Esc closes the form without losing the card.
  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      onCancel();
    }
  }

  return (
    <form ref={form} onSubmit={submit} onKeyDown={onKeyDown} className="flex flex-col gap-3 border-t border-border bg-surface-2/60 p-5">
      <p className="text-sm font-semibold text-fg">{spec.title}</p>
      {spec.inputs.map((input) => {
        const id = `${cardId}-${action}-${input.id}`;
        const optional = input.label.includes('(optional)');
        const change = (value: string) => setFields({ ...fields, [input.id]: value });
        return (
          <div key={input.id} className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{input.label}</Label>
            {input.long ? (
              <>
                <Textarea id={id} required={!optional} maxLength={LONG_MAX} value={fields[input.id]} onChange={(e) => change(e.target.value)} className="min-h-28" aria-describedby={`${id}-count`} />
                <CharCount id={`${id}-count`} length={fields[input.id].length} max={LONG_MAX} />
              </>
            ) : (
              <Input id={id} required={!optional} maxLength={200} value={fields[input.id]} onChange={(e) => change(e.target.value)} />
            )}
          </div>
        );
      })}
      {problem && <ErrorMessage>{problem}</ErrorMessage>}
      <div className="flex items-center gap-2">
        <Button type="submit" loading={pending}>
          {SUBMIT_LABEL[action] ?? 'Save'}
          <Kbd tone="on-accent">{mod}↵</Kbd>
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
