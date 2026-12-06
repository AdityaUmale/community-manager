'use client';

import { ExternalLink, FileText, MessageSquareText, ThumbsDown, ThumbsUp } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';

/** Rows shown before "View all". */
/** Questions the server sends at a time. */
const ANSWERS_BATCH = 200;
const PREVIEW = 25;
import { MutationStatus } from '@/components/mutation-status';
import { PageHeader, SectionTitle } from '@/components/page-header';
import { CommunityFilter, SourceNames, SourceTags, useCommunityFilter } from '@/components/source-tag';
import { DataTable, type Column } from '@/components/data-table';
import { SplitView, setQuery, useSelection } from '@/components/split-view';
import { Empty, ErrorMessage, TableSkeleton } from '@/components/states';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Initial } from '@/components/ui/list-card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Toolbar } from '@/components/ui/field-menu';
import { ListCap } from '@/components/ui/list-cap';
import { Panel, ViewAll } from '@/components/ui/panel';
import { CharCount, Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { age } from '@/lib/cards';
import type { AnswerRow, CommunityMessage } from '@/lib/types';
import { useListApi } from '@/lib/use-api';
import { useDraft } from '@/lib/use-draft';
import { useMutation } from '@/lib/use-mutation';
import { FACT_MAX, formatDate } from '@/lib/utils';
import { Tabs } from '@/components/tabs';
import { useWorkspace } from '@/lib/workspace-context';

type Outcome = { label: string; variant: BadgeVariant };

function outcome(a: AnswerRow): Outcome {
  if (a.decision === 'posted') return { label: 'Answered by the bot', variant: 'success' };
  if (a.handled === 'answered') return { label: answererLabel(a.answeredBy), variant: 'success' };
  if (a.taught) return { label: 'The team taught the bot', variant: 'success' };
  if (a.decision === 'silent') return { label: 'Not answered', variant: 'secondary' };
  if (a.handled === 'dismissed') return { label: 'Not answered (the team skipped it)', variant: 'secondary' };
  return { label: 'Waiting for you in the Inbox', variant: 'warning' };
}

/** "You answered", "Mia answered", or "The team answered" when it was answered in chat. */
function answererLabel(by: AnswerRow['answeredBy']): string {
  if (by?.you) return 'You answered';
  return by?.name ? `${by.name} answered` : 'The team answered';
}

/** Why the bot did what it did, as a reason rather than a score. */
function reason(a: AnswerRow): string {
  if (a.decision === 'posted') return a.citations.length ? `Answered from ${a.citations.length === 1 ? 'one source' : `${a.citations.length} sources`}, listed below.` : 'Answered from your product summary.';
  if (a.decision === 'escalated') return 'Your docs and facts didn’t clearly cover it, so the bot asked you instead of guessing.';
  return 'The bot stayed quiet: it wasn’t sure enough to answer, and it wasn’t asked directly.';
}

/** Nobody has answered it or taught the bot yet, or a posted answer was voted down and not fixed. */
const notAnswered = (a: AnswerRow) => (a.decision !== 'posted' && a.handled !== 'answered' && !a.taught) || (a.decision === 'posted' && a.thumbsDown > 0 && !a.taught);

export default function AnswersPage() {
  return (
    <Suspense fallback={<TableSkeleton columns={2} />}>
      <Answers />
    </Suspense>
  );
}

function Answers() {
  const { wsId } = useWorkspace();
  const answers = useListApi<{ answers: AnswerRow[]; importedQuestions: CommunityMessage[]; total: number }>(`/w/${wsId}/answers`, ANSWERS_BATCH);
  const pathname = usePathname();
  const params = useSearchParams();
  const filter = useCommunityFilter();
  const all = (answers.data?.answers ?? []).filter((a) => filter.matches([a.question?.communityId]));
  const imported = (answers.data?.importedQuestions ?? []).filter((q) => filter.matches([q.communityId]));
  const open = all.filter(notAnswered);
  const show = params.get('show');
  const current = show === 'all' || show === 'open' ? show : open.length ? 'open' : 'all';
  const list = current === 'open' ? open : all;
  // A link to a question past the first rows opens the whole list, so it has its row.
  const linked = list.findIndex((a) => a.id === params.get('item'));
  const [expanded, setExpanded] = useState(false);
  const showAll = expanded || linked >= PREVIEW;
  // Every question there is, not only the ones sent, unless a community filter narrows the list.
  const allCount = !filter.current && answers.data ? Math.max(answers.data.total, all.length) : list.length;
  const shown = showAll ? list : list.slice(0, PREVIEW);
  const { selected, select, nav } = useSelection(
    shown.map((a) => a.id),
    { autoSelect: false },
  );
  const answer = list.find((a) => a.id === selected) ?? null;

  function setShow(next: 'open' | 'all') {
    const query = new URLSearchParams(params.toString());
    query.set('show', next);
    setQuery(pathname, query);
  }

  return (
    <>
      <PageHeader title="Answers" description="Every question the bot saw and what it did. Fixing an answer here teaches the bot for next time; nothing is posted in your community." />
      {answers.error && <ErrorMessage onRetry={() => void answers.reload()}>{answers.error}</ErrorMessage>}
      {!answers.data && !answers.error && <TableSkeleton columns={2} />}
      {answers.data && (
        <>
          <Toolbar actions={<CommunityFilter filter={filter} />}>
            <Tabs
              label="Show"
              className="min-w-0"
              value={current}
              onChange={(id) => setShow(id as 'open' | 'all')}
              tabs={[
                { id: 'open', label: 'Needs you', count: open.length },
                { id: 'all', label: 'All questions', count: all.length },
              ]}
            />
          </Toolbar>
          {list.length === 0 ? (
            <Empty
              icon={<MessageSquareText />}
              title={current === 'open' ? 'Every question has an answer' : 'No questions yet'}
              action={
                filter.current ? (
                  <Button variant="outline" onClick={() => filter.set(null)}>
                    Show all communities
                  </Button>
                ) : undefined
              }
            >
              {current === 'open' ? 'From the bot or from you. Questions it can’t answer will show up here.' : 'The bot hasn’t seen a question in your channels yet.'}
            </Empty>
          ) : (
            <SplitView
              layout="modal"
              label="Question"
              nav={nav}
              selectedId={selected}
              onClose={() => select(null)}
              list={
                <Panel
                  title={current === 'open' ? 'Needs you' : 'All questions'}
                  note={current === 'open' ? 'Not answered yet, or voted down' : `${allCount.toLocaleString('en-US')} ${allCount === 1 ? 'question' : 'questions'} · newest first`}
                  flush
                  action={<ViewAll expanded={showAll} hidden={list.length - shown.length} onToggle={() => setExpanded((e) => !e)} controls="answer-table" />}
                >
                  <DataTable
                    id="answer-table"
                    label="Questions"
                    testId="answer-list"
                    rowTestId="answer-row"
                    rows={shown}
                    selected={selected}
                    onSelect={select}
                    primary={{
                      label: 'Question',
                      title: (a) => a.question?.content ?? '',
                      lead: (a) => <Initial name={a.question?.authorName} />,
                      cell: (a) => <span className="truncate">{a.question?.content ?? '(question unavailable)'}</span>,
                      meta: (a) =>
                        a.question && (
                          <>
                            {/* Who asked keeps its room; the community's name gives way first. */}
                            <span className="max-w-[45%] shrink-0 truncate">{a.question.authorName}</span>
                            <SourceNames ids={[a.question.communityId]} />
                          </>
                        ),
                    }}
                    columns={answerColumns}
                    stacked={(a) => (
                      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <span className="line-clamp-2 text-sm font-medium text-fg">{a.question?.content ?? '(question unavailable)'}</span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-fg-3">
                          <OutcomeBadge answer={a} />
                          {a.question && <span className="truncate">{a.question.authorName}</span>}
                          <SourceTags ids={[a.question?.communityId]} />
                          <time dateTime={a.createdAt} className="tabular-nums">
                            {age(a.createdAt)}
                          </time>
                        </span>
                      </span>
                    )}
                  />
                  {showAll && answers.data && <ListCap shown={answers.data.answers.length} total={answers.data.total} noun="questions" step={ANSWERS_BATCH} loading={answers.loading} onMore={answers.loadMore} />}
                </Panel>
              }
              detail={answer && <AnswerDetail key={answer.id} wsId={wsId} answer={answer} onCorrected={() => void answers.reload()} />}
            />
          )}
          {imported.length > 0 && (
            <details className="card group">
              <summary className="p-4 text-sm font-medium text-fg">
                Questions from the history import
                <span className="ml-auto font-mono text-xs font-normal text-fg-3">{imported.length}</span>
              </summary>
              <div className="flex flex-col gap-3 border-t border-border p-4">
                <p className="text-xs text-fg-3">Found in your channel history when you imported it. The bot doesn&apos;t reply to old messages.</p>
                <ul className="flex flex-col gap-3">
                  {imported.map((q) => (
                    <li key={q.id} className="text-sm">
                      <p className="break-words whitespace-pre-line text-fg">{q.content}</p>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-3">
                        <span>
                          {q.authorName} · {formatDate(q.postedAt)}
                        </span>
                        <SourceTags ids={[q.communityId]} />
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          )}
        </>
      )}
    </>
  );
}

/** What happened to a question, with the thumbs-down count when people voted the answer down. */
function OutcomeBadge({ answer }: { answer: AnswerRow }) {
  const state = outcome(answer);
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Badge variant={state.variant} dot className="min-w-0 truncate">
        {state.label}
      </Badge>
      {answer.thumbsDown > 0 && (
        <span className="inline-flex items-center gap-0.5 text-xs text-danger">
          <ThumbsDown className="size-3" aria-label="Thumbs down" /> {answer.thumbsDown}
        </span>
      )}
    </span>
  );
}

const answerColumns: Column<AnswerRow>[] = [
  { key: 'outcome', label: 'Outcome', className: 'w-[240px]', cell: (a) => <OutcomeBadge answer={a} /> },
  {
    key: 'when',
    label: 'Asked',
    className: 'w-[104px]',
    cell: (a) => (
      <time dateTime={a.createdAt} className="text-fg-3 tabular-nums">
        {age(a.createdAt)}
      </time>
    ),
  },
];

function AnswerDetail({ wsId, answer, onCorrected }: { wsId: string; answer: AnswerRow; onCorrected: () => void }) {
  const [text, setText] = useDraft(`draft:correct:${answer.id}`);
  // A draft from before (Back, a reload) opens the form again.
  const [open, setOpen] = useState(false);
  const editing = open || text !== '';
  const correct = useMutation();
  const inputId = `correct-${answer.id}`;
  const state = outcome(answer);
  const waiting = answer.decision === 'escalated' && !answer.handled;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const ok = await correct.run(() => api(`/w/${wsId}/answers/${answer.id}/correct`, { method: 'POST', body: { text } }), 'Saved. The bot will answer this way next time.');
    if (ok) {
      setOpen(false);
      setText('');
      onCorrected();
    }
  }

  return (
    <article className="flex flex-col">
      <header className="flex flex-col gap-2.5 border-b border-border p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-fg-3">
          <Badge variant={state.variant} dot>
            {state.label}
          </Badge>
          {(answer.thumbsUp > 0 || answer.thumbsDown > 0) && (
            <span className="ml-auto inline-flex items-center gap-2">
              <span className="inline-flex items-center gap-0.5">
                <ThumbsUp className="size-3" aria-label="Thumbs up" /> {answer.thumbsUp}
              </span>
              <span className="inline-flex items-center gap-0.5">
                <ThumbsDown className="size-3" aria-label="Thumbs down" /> {answer.thumbsDown}
              </span>
            </span>
          )}
        </div>
        <h2 className="text-lg leading-snug font-semibold text-pretty wrap-anywhere whitespace-pre-line text-fg">{answer.question?.content ?? '(question unavailable)'}</h2>
        {/* Who asked, where and when, as one line under the question. */}
        <p className="dot-list flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-medium text-fg-3">
          {answer.question && (
            <span className="inline-flex items-center gap-1.5">
              <Initial name={answer.question.authorName} size="sm" />
              {answer.question.authorName}
            </span>
          )}
          <SourceNames ids={[answer.question?.communityId]} />
          <time dateTime={answer.createdAt} className="inline-flex items-center gap-1">
            {formatDate(answer.createdAt)}
          </time>
        </p>
        <p className="text-sm text-fg-3">{reason(answer)}</p>
      </header>

      {(answer.text || answer.teamAnswer || answer.taught) && (
        <section className="flex flex-col gap-3 border-b border-border p-4">
          {answer.text && (
            <div className="flex flex-col gap-1.5">
              <SectionTitle as="h3">Answer as posted</SectionTitle>
              <p className="text-sm wrap-anywhere whitespace-pre-line text-fg">{answer.text}</p>
            </div>
          )}
          {answer.teamAnswer && (
            <div className="flex flex-col gap-1.5">
              <SectionTitle as="h3">{answer.answeredBy?.you ? 'Your answer' : 'The team’s answer'}</SectionTitle>
              <p className="text-sm wrap-anywhere whitespace-pre-line text-fg">{answer.teamAnswer}</p>
            </div>
          )}
          {answer.taught && (
            <p className="rounded-lg bg-success-soft p-3 text-sm wrap-anywhere whitespace-pre-line text-fg">
              <strong className="font-semibold">The team taught the bot:</strong> {answer.taught}
            </p>
          )}
        </section>
      )}

      {answer.citations.length > 0 && (
        <section className="flex flex-col gap-2 border-b border-border p-4">
          <SectionTitle as="h3" count={answer.citations.length}>
            Sources
          </SectionTitle>
          <ul className="flex flex-col gap-1.5">
            {answer.citations.map((c) => (
              <li key={c.id} className="flex items-center gap-2 text-sm">
                <FileText className="size-3.5 shrink-0 text-fg-3" aria-hidden />
                {c.url ? (
                  <a className="inline-flex min-w-0 items-center gap-1 text-accent hover:underline" href={c.url} target="_blank" rel="noreferrer">
                    <span className="truncate">{c.title || c.url}</span> <ExternalLink className="size-3 shrink-0" />
                  </a>
                ) : (
                  <span className="truncate text-fg-2">{c.title}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="flex flex-col gap-3 p-4">
        {waiting && !editing && (
          <Link className="self-start text-sm font-medium text-accent hover:underline" href={`/w/${wsId}/inbox?tab=questions`}>
            Answer it in the Inbox
          </Link>
        )}
        {!waiting && !editing && (
          <Button variant="outline" className="self-start" onClick={() => setOpen(true)}>
            {answer.taught ? 'Change what you taught' : answer.decision === 'posted' ? 'Fix this answer' : 'Teach the bot the answer'}
          </Button>
        )}
        {editing && (
          <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-2">
            <Label htmlFor={inputId}>The right answer</Label>
            <p className="-mt-1 text-xs text-fg-3">Saved as a fact the bot uses next time. Nothing is posted in your community.</p>
            <Textarea id={inputId} required minLength={3} maxLength={FACT_MAX} value={text} onChange={(e) => setText(e.target.value)} className="min-h-28" autoFocus aria-describedby={`${inputId}-count`} />
            <CharCount id={`${inputId}-count`} length={text.length} max={FACT_MAX} />
            <div className="flex gap-2">
              <Button type="submit" mutation={correct}>
                Save as a fact
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  setText('');
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
        <MutationStatus m={correct} />
      </footer>
    </article>
  );
}
