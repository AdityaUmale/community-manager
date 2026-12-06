'use client';

import { Bug, Lightbulb, MessageCircleQuestion } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { BrandLogo, type Brand } from './landing/brand-logo';
import { SourceTags } from './source-tag';
import { RankedCard } from './ranked-card';
import { Empty } from './states';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Chip, LeadIcon, ListCard, ListRow, ListRows } from './ui/list-card';
import { kindLabel, problemLabel } from '@/lib/community-types';
import type { CommunityType, Insights as InsightsData, InsightsPeriod } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { formatDay } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

/*
 * The Overview's insights for a period (`GET /w/:id/insights`, server/src/core/insights.ts):
 * what to act on, what people ask about, and the most-reported bugs and requests. Built from
 * what the bot stores; nothing here calls a model. The page lays the cards out.
 */

export const PERIODS: { id: InsightsPeriod; label: string }[] = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: 'all', label: 'All time' },
];

export function periodLabel(period: InsightsPeriod): string {
  return PERIODS.find((p) => p.id === period)?.label.toLowerCase() ?? '';
}

/** While new questions are being grouped, look again this often, a few times. */
const PENDING_RELOAD_MS = 8_000;
const PENDING_RELOADS = 6;
/** Rows shown before "View all". */
const TODO_SHOWN = 5;
const TOPICS_SHOWN = 5;

/** The period's insights, looked at again while new questions are being grouped in the background. */
export function useInsights(period: InsightsPeriod) {
  const { wsId } = useWorkspace();
  const insights = useApi<InsightsData>(`/w/${wsId}/insights?period=${period}`);
  const pending = insights.data?.topicsPending ?? 0;
  const reload = insights.reload;
  const [reloads, setReloads] = useState(0);
  useEffect(() => setReloads(0), [period]);
  useEffect(() => {
    if (!pending || reloads >= PENDING_RELOADS) return;
    const timer = setTimeout(() => {
      setReloads((n) => n + 1);
      void reload();
    }, PENDING_RELOAD_MS);
    return () => clearTimeout(timer);
  }, [pending, reloads, reload]);
  return insights;
}

/**
 * What to act on, one row per thing, as the calendar design's notification list: an icon on its
 * tone, what it is, a line under it, and where acting on it starts. The rows go where it's done.
 */
export function ToDo({ base, data, period, className }: { base: string; data: InsightsData; period: InsightsPeriod; className?: string }) {
  const { docGaps, downvoted, shippedUntold, waiting } = data.actions;
  const [all, setAll] = useState(false);

  const rows: ReactNode[] = [];
  if (waiting.count > 0)
    rows.push(
      <ListRow
        key="waiting"
        href={`${base}/inbox?tab=questions`}
        lead={<LeadIcon name="clock" tone="warning" />}
        title={waiting.count === 1 ? '1 question waiting over a day' : `${waiting.count} questions waiting over a day`}
        subtitle={waiting.oldestAt ? <span>Oldest from {formatDay(waiting.oldestAt)}</span> : undefined}
        trailing={<Chip className="text-warning">Answer</Chip>}
      />,
    );
  for (const [i, t] of docGaps.entries())
    rows.push(
      <ListRow
        key={`gap-${i}-${t.example}`}
        href={answerHref(base, t.answerId)}
        lead={<LeadIcon name="question" tone="accent" />}
        title={`“${t.example}”`}
        subtitle={
          <>
            <span>The bot couldn&apos;t answer · asked {count(t.count, 'time')}</span>
            <SourceTags ids={t.communityIds} />
          </>
        }
        trailing={<Chip>Add the answer</Chip>}
      />,
    );
  for (const a of downvoted)
    rows.push(
      <ListRow
        key={`down-${a.answerId}`}
        href={answerHref(base, a.answerId)}
        lead={<LeadIcon name="thumbs-down" tone="danger" />}
        title={a.question}
        subtitle={
          <>
            <span>Voted down {count(a.thumbsDown, 'time')}</span>
            <SourceTags ids={[a.communityId]} />
          </>
        }
        trailing={<Chip>Fix it</Chip>}
      />,
    );
  for (const i of shippedUntold)
    rows.push(
      <ListRow
        key={`told-${i.itemId}`}
        href={`${base}/feedback?item=${i.itemId}`}
        lead={<LeadIcon name="megaphone" tone="success" />}
        title={`#${i.number} ${i.title}`}
        subtitle={<span>Shipped, but {count(i.people, 'person', 'people')} who reported it {i.people === 1 ? "hasn't" : "haven't"} been told</span>}
        trailing={<Chip className="text-success">Tell them</Chip>}
      />,
    );

  const shown = all ? rows : rows.slice(0, TODO_SHOWN);
  return (
    <ListCard
      className={className}
      title="To do"
      description={rows.length ? `${count(rows.length, 'thing')} to act on, from the ${periodLabel(period)}` : `Nothing to act on in the ${periodLabel(period)}`}
      actions={
        rows.length > TODO_SHOWN && (
          <Button variant="ghost" size="sm" onClick={() => setAll((a) => !a)} aria-expanded={all}>
            {all ? 'Show less' : `View all ${rows.length}`}
          </Button>
        )
      }
    >
      {rows.length ? (
        <ListRows label="To do">{shown}</ListRows>
      ) : (
        <Empty framed={false} tone="success" icon="check" title="All caught up">
          Questions the bot couldn&apos;t answer, answers voted down and fixes nobody was told about show up here.
        </Empty>
      )}
    </ListCard>
  );
}

/** A link in a card's header, to the page with the whole list. */
export function HeaderLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="press inline-flex h-7 items-center rounded-md px-1.5 text-sm font-medium text-fg-2 hover:bg-surface-2 hover:text-fg">
      {children}
    </Link>
  );
}

type TopicView = 'top' | 'rising';

/**
 * What people ask about: questions asked more than once, most asked first, or (with a period
 * before to compare with) the ones rising fastest. Rows in the chart's question blue.
 */
export function Topics({ base, data }: { base: string; data: InsightsData }) {
  const ws = useWorkspace().data;
  const [view, setView] = useState<TopicView>('top');
  const { topics, topicsPending: pending } = data;
  const comparable = data.period !== 'all';
  // Rising: more than in the period before, by how much more; new ones count from zero.
  const rising = topics.filter((t) => t.count > (t.previous ?? 0)).sort((a, b) => b.count - (b.previous ?? 0) - (a.count - (a.previous ?? 0)));
  // With several communities, a row shows where it was asked by the platform's logo.
  const communities = ws?.communities.filter((c) => c.status !== 'removed') ?? [];
  const iconOf = (ids: string[]) => {
    const c = communities.length > 1 ? communities.find((x) => x.id === ids[0]) : undefined;
    return c ? <BrandLogo brand={c.platform as Brand} className="size-3.5" /> : <MessageCircleQuestion className="size-4" />;
  };
  const showRising = comparable && view === 'rising';
  return (
    <RankedCard
      title="What people ask about"
      tabs={comparable ? [{ id: 'top', label: 'Most asked' }, { id: 'rising', label: 'Rising' }] : undefined}
      tab={view}
      onTab={setView}
      head="Question"
      unit={showRising ? 'More than before' : 'Asked'}
      note={pending > 0 ? <span className="text-shimmer">Grouping {count(pending, 'new question')}…</span> : undefined}
      total={showRising ? undefined : data.totals.questions}
      color="var(--chart-1)"
      rows={(showRising ? rising : topics).map((t, i) => {
        const before = t.previous ?? 0;
        return {
          key: `${i}-${t.example}`,
          href: t.answerId ? answerHref(base, t.answerId) : `${base}/answers?show=all`,
          icon: iconOf(t.communityIds),
          label: `“${t.example}”`,
          meta: showRising ? <RisingTag before={before} now={t.count} /> : undefined,
          value: showRising ? t.count - before : t.count,
          display: showRising ? `+${(t.count - before).toLocaleString('en-US')}` : undefined,
        };
      })}
      empty={
        <Empty framed={false} compact icon="answers" title={showRising ? 'Nothing rising' : 'No repeated questions'}>
          {showRising ? 'No question is asked more than in the period before.' : 'When people ask the same thing more than once, it shows up here.'}
        </Empty>
      }
    />
  );
}

/** On the Rising tab: "New" for a question not asked before, else "17 → 33". */
function RisingTag({ before, now }: { before: number; now: number }) {
  if (before === 0) return <Badge variant="default">New</Badge>;
  return (
    <span className="text-xs text-fg-4 tabular-nums">
      {before} → {now}
    </span>
  );
}

type ReportView = 'all' | 'bug' | 'request';

/** The column name and the empty title for each tab, given "Bug" (or "Problem") and "bugs" (or "problems"). */
const REPORT_HEAD: Record<ReportView, (bug: string) => string> = { all: (bug) => `${bug} or request`, bug: (bug) => bug, request: () => 'Request' };
const REPORT_EMPTY: Record<ReportView, (problems: string) => string> = { all: (p) => `No ${p} or requests`, bug: (p) => `No ${p}`, request: () => 'No requests' };

/** The bugs (or problems) and requests the most people reported, all or one kind, in the chart's report orange. */
export function MostReported({ base, data, communityType }: { base: string; data: InsightsData; communityType: CommunityType | undefined }) {
  const [view, setView] = useState<ReportView>('all');
  const items = data.actions.mostReported.filter((i) => view === 'all' || i.kind === view);
  const problems = problemLabel(communityType, true);
  const Problems = problems[0].toUpperCase() + problems.slice(1);
  return (
    <RankedCard
      title={`Most-reported ${problems} and requests`}
      tabs={[
        { id: 'all', label: 'All' },
        { id: 'bug', label: Problems },
        { id: 'request', label: 'Requests' },
      ]}
      tab={view}
      onTab={setView}
      head={REPORT_HEAD[view](kindLabel('bug', communityType))}
      unit="People"
      total={data.totals.reports}
      color="var(--chart-3)"
      rows={items.map((i) => ({
        key: i.itemId,
        href: `${base}/feedback?item=${i.itemId}`,
        icon: i.kind === 'bug' ? <Bug className="size-4" /> : <Lightbulb className="size-4" />,
        label: i.title,
        meta: i.status === 'pending_approval' ? <Badge variant="warning">Waiting for you</Badge> : undefined,
        value: i.people,
      }))}
      empty={
        <Empty framed={false} compact icon="feedback" title={REPORT_EMPTY[view](problems)}>
          When people report something, the ones most people share show up here.
        </Empty>
      }
    />
  );
}

function answerHref(base: string, answerId: string | null): string {
  return answerId ? `${base}/answers?show=all&item=${answerId}` : `${base}/answers`;
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}
