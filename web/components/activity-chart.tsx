'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ChartTable, ColumnChart, Legend, LineChart, ViewToggle, type ChartView, type Series, type Slot } from './ui/chart';
import { StatTabs } from './ui/stat-tabs';
import { Empty, ErrorMessage } from './states';
import { problemLabel } from '@/lib/community-types';
import type { Activity, ActivityCounts, InsightsPeriod } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

type Tab = 'questions' | 'rate' | 'reports';

const QUESTION_SERIES: Series[] = [
  { id: 'bot', label: 'Answered by the bot', color: 'var(--chart-1)' },
  { id: 'team', label: 'Answered by your team', color: 'var(--chart-2)' },
  { id: 'unanswered', label: 'Not answered', color: 'var(--chart-rest)' },
];
const RATE_SERIES: Series = { id: 'rate', label: 'Answered by the bot', color: 'var(--chart-1)' };
const RATE_TICKS = [0, 25, 50, 75, 100];
const TAB_NAMES: Record<Tab, string> = { questions: 'Questions', rate: 'Answered by the bot', reports: 'Reports' };

const FIRST_COLUMN: Record<Activity['bucket'], string> = { day: 'Day', week: 'Week of', month: 'Month' };

const BEFORE: Record<Exclude<InsightsPeriod, 'all'>, string> = { '7d': 'the 7 days before', '30d': 'the 30 days before', '90d': 'the 90 days before' };

const questionsOf = (c: ActivityCounts) => c.bot + c.team + c.unanswered;
const reportsOf = (c: ActivityCounts) => c.problems + c.requests;
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);
const fmt = (v: number) => v.toLocaleString('en-US');

/**
 * The Overview's activity chart, after Dub's analytics card: the numbers are the tabs, and the
 * chart under them shows the open one for the period picked above. Questions by how they ended,
 * the share the bot answered, and bug reports and requests, per day (or week, or month) in the
 * viewer's timezone, with a table of the same numbers a click away.
 */
export function ActivityChart({ period }: { period: InsightsPeriod }) {
  const { wsId, data: ws } = useWorkspace();
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const activity = useApi<Activity>(`/w/${wsId}/activity?period=${period}&tz=${encodeURIComponent(tz)}`);
  const [tab, setTab] = useState<Tab>('questions');
  const [view, setView] = useState<ChartView>('chart');
  // Columns rise after a click; a tab moved with the arrow keys switches at once (Emil Kowalski).
  const byKeyboard = useRef(false);
  const [animate, setAnimate] = useState(true);
  // A new period is picked with a click, so its columns rise too.
  const [shownPeriod, setShownPeriod] = useState(period);
  if (shownPeriod !== period) {
    setShownPeriod(period);
    setAnimate(true);
  }

  const data = activity.data;
  const problems = problemLabel(ws?.settings.communityType, true);
  const Problems = problems[0].toUpperCase() + problems.slice(1);

  if (activity.error && !data) return <ErrorMessage onRetry={() => void activity.reload()}>{activity.error}</ErrorMessage>;
  if (!data) return <div aria-hidden className="card skeleton h-[398px]" />;

  const { totals, previous } = data;
  const before = period === 'all' ? null : BEFORE[period];
  const since = totals.bot + totals.team + totals.unanswered + reportsOf(totals) > 0 ? `Since ${dayLabel(data.first, { month: 'short', day: 'numeric', year: 'numeric' })}` : 'None yet';
  const change = (now: number, then: number | undefined) => {
    if (!before || then === undefined) return since;
    if (then === 0) return now ? `None in ${before}` : 'None yet';
    const pct = Math.round(((now - then) / then) * 100);
    if (pct === 0) return `Same as ${before}`;
    return `${pct > 0 ? 'Up' : 'Down'} ${Math.abs(pct)}% on ${before}`;
  };
  const rate = percent(totals.bot, questionsOf(totals));
  const reportSeries: Series[] = [
    { id: 'problems', label: Problems, color: 'var(--chart-3)' },
    { id: 'requests', label: 'Requests', color: 'var(--chart-1)' },
  ];

  const multiYear = data.points.length > 0 && data.points[0].start.slice(0, 4) !== data.points.at(-1)!.start.slice(0, 4);
  const slot = (p: Activity['points'][number], i: number, values: (number | null)[]): Slot => ({
    key: p.start,
    label: axisLabel(p.start, data.bucket, multiYear),
    title: slotTitle(p, data.bucket, i === data.points.length - 1),
    values,
    partial: p.days < bucketLength(p.start, data.bucket),
  });
  const questionSlots = data.points.map((p, i) => slot(p, i, [p.bot, p.team, p.unanswered]));
  const rateSlots = data.points.map((p, i) => slot(p, i, [percent(p.bot, questionsOf(p))]));
  const reportSlots = data.points.map((p, i) => slot(p, i, [p.problems, p.requests]));
  const firstColumn = FIRST_COLUMN[data.bucket];
  const newestFirst = [...data.points].reverse();
  const rowTitle = (start: string) => tableLabel(start, data.bucket);

  const empty = tab === 'reports' ? reportsOf(totals) === 0 : questionsOf(totals) === 0;
  const chartKey = `${tab}:${period}:${data.points[0]?.start ?? ''}`;

  /** The open tab's numbers as a table, newest first, with the period's totals at the foot. */
  function table(): ReactNode {
    switch (tab) {
      case 'questions':
        return (
          <ChartTable
            caption="Questions by how they ended"
            head={[firstColumn, 'By the bot', 'By your team', 'Not answered', 'Total']}
            rows={newestFirst.map((p) => ({ key: p.start, cells: [rowTitle(p.start), fmt(p.bot), fmt(p.team), fmt(p.unanswered), fmt(questionsOf(p))] }))}
            foot={['Total', fmt(totals.bot), fmt(totals.team), fmt(totals.unanswered), fmt(questionsOf(totals))]}
          />
        );
      case 'rate':
        return (
          <ChartTable
            caption="Share of questions the bot answered"
            head={[firstColumn, 'Questions', 'By the bot', 'Share']}
            rows={newestFirst.map((p) => ({ key: p.start, cells: [rowTitle(p.start), fmt(questionsOf(p)), fmt(p.bot), percentCell(percent(p.bot, questionsOf(p)))] }))}
            foot={['Total', fmt(questionsOf(totals)), fmt(totals.bot), percentCell(rate)]}
          />
        );
      case 'reports':
        return (
          <ChartTable
            caption={`${Problems} and requests`}
            head={[firstColumn, Problems, 'Requests', 'Total']}
            rows={newestFirst.map((p) => ({ key: p.start, cells: [rowTitle(p.start), fmt(p.problems), fmt(p.requests), fmt(reportsOf(p))] }))}
            foot={['Total', fmt(totals.problems), fmt(totals.requests), fmt(reportsOf(totals))]}
          />
        );
    }
  }

  /** The open tab's chart. */
  function plot(): ReactNode {
    switch (tab) {
      case 'questions':
        return <ColumnChart key={chartKey} label="Questions by how they ended" slots={questionSlots} series={QUESTION_SERIES} animate={animate} />;
      case 'rate':
        return <LineChart key={chartKey} label="Share of questions the bot answered" slots={rateSlots} series={RATE_SERIES} max={100} ticks={RATE_TICKS} format={(v) => `${Math.round(v)}%`} animate={animate} />;
      case 'reports':
        return <ColumnChart key={chartKey} label={`${Problems} and requests`} slots={reportSlots} series={reportSeries} animate={animate} />;
    }
  }

  let body: ReactNode;
  if (empty && tab === 'reports') {
    body = (
      <Empty compact framed={false} icon="feedback" title={`No ${problems} or requests in this period`}>
        When members report {problems} or ask for something, each {data.bucket} shows here.
      </Empty>
    );
  } else if (empty) {
    body = (
      <Empty compact framed={false} icon="answers" title="No questions in this period">
        When members ask in your Answer channels, each {data.bucket} shows here, split by who answered.
      </Empty>
    );
  } else if (view === 'table') {
    body = table();
  } else {
    body = plot();
  }

  return (
    <section aria-label="Activity" className="card overflow-hidden">
      <div onKeyDownCapture={() => (byKeyboard.current = true)} onPointerDownCapture={() => (byKeyboard.current = false)}>
        <StatTabs
          label="Activity"
          controls="activity-panel"
          value={tab}
          onChange={(id) => {
            setAnimate(!byKeyboard.current);
            setTab(id as Tab);
          }}
          tabs={[
            { id: 'questions', label: 'Questions', value: questionsOf(totals), note: change(questionsOf(totals), previous ? questionsOf(previous) : undefined), tone: 'neutral' },
            { id: 'rate', label: 'Answered by the bot', value: rate === null ? '—' : `${rate}%`, note: questionsOf(totals) ? `${fmt(totals.bot)} of ${fmt(questionsOf(totals))} questions` : 'No questions yet', tone: 'accent' },
            { id: 'reports', label: `${Problems} and requests`, value: reportsOf(totals), note: change(reportsOf(totals), previous ? reportsOf(previous) : undefined), tone: 'warning' },
          ]}
        />
      </div>
      <div id="activity-panel" role="tabpanel" aria-label={TAB_NAMES[tab]} className={cn('flex flex-col gap-3 p-4 transition-opacity duration-200', activity.loading && 'opacity-60')}>
        <div className="flex min-h-8 items-center justify-between gap-3">
          {tab === 'rate' ? (
            <p className="text-xs font-medium text-fg-3">Share of questions the bot answered itself, by {data.bucket}</p>
          ) : (
            <Legend series={tab === 'questions' ? QUESTION_SERIES : reportSeries} />
          )}
          {!empty && <ViewToggle value={view} onChange={setView} />}
        </div>

        {body}
      </div>
    </section>
  );
}

/** A calendar day (YYYY-MM-DD, already in the viewer's timezone) formatted without shifting it. */
function dayLabel(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: 'UTC' });
}

/** Under the axis: "Oct 14" for days and weeks, "Oct" for months ("Oct 25" when the chart spans years). */
function axisLabel(start: string, bucket: Activity['bucket'], multiYear: boolean): string {
  if (bucket !== 'month') return dayLabel(start, { month: 'short', day: 'numeric' });
  return dayLabel(start, multiYear ? { month: 'short', year: '2-digit' } : { month: 'short' });
}

/** A table row's first cell: "Tue, Oct 14", "Oct 13" (a week) or "October 2026". */
function tableLabel(start: string, bucket: Activity['bucket']): string {
  switch (bucket) {
    case 'day':
      return dayLabel(start, { weekday: 'short', month: 'short', day: 'numeric' });
    case 'week':
      return dayLabel(start, { month: 'short', day: 'numeric' });
    case 'month':
      return dayLabel(start, { month: 'long', year: 'numeric' });
  }
}

/** "Today", "Tue, Oct 14", "Week of Oct 13 (so far)", "Week of Jun 29 · 3 of 7 days", "October 2026". */
function slotTitle(p: Activity['points'][number], bucket: Activity['bucket'], latest: boolean): string {
  if (bucket === 'day') return latest ? 'Today' : dayLabel(p.start, { weekday: 'short', month: 'short', day: 'numeric' });
  const name = bucket === 'week' ? `Week of ${dayLabel(p.start, { month: 'short', day: 'numeric' })}` : dayLabel(p.start, { month: 'long', year: 'numeric' });
  if (latest) return `${name} (so far)`;
  const length = bucketLength(p.start, bucket);
  return p.days < length ? `${name} · ${p.days} of ${length} days` : name;
}

/** Days in a week (7) or in the month a day starts. */
function bucketLength(start: string, bucket: Activity['bucket']): number {
  if (bucket === 'day') return 1;
  if (bucket === 'week') return 7;
  const d = new Date(`${start}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

function percentCell(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}
