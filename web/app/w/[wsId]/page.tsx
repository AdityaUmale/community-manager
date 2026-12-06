'use client';

import { AlertTriangle, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ActivityChart } from '@/components/activity-chart';
import { HeaderLink, MostReported, PERIODS, ToDo, Topics, useInsights } from '@/components/insights';
import { PageHeader } from '@/components/page-header';
import { ErrorMessage, ListSkeleton, StatsSkeleton } from '@/components/states';
import { FieldMenu } from '@/components/ui/field-menu';
import { ListCard, ListRow, ListRows } from '@/components/ui/list-card';
import { CARD_GROUPS, groupOf, kindIcon } from '@/lib/cards';
import { platformName } from '@/lib/brand';
import type { InboxCard, InsightsPeriod, WorkspaceDetail } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

/**
 * The Overview, laid out as statsnap's and Dub's dashboards: the period in the page's header, for
 * everything under it; problems that stop the bot as banners, only when there are some; the
 * insights first (the activity chart across the page, then two matching bar lists, what people ask
 * about and the most-reported bugs and requests); then what needs you, the Inbox by kind beside
 * the To do list.
 */
export default function OverviewPage() {
  const ws = useWorkspace();
  const inbox = useApi<{ cards: InboxCard[] }>(`/w/${ws.wsId}/inbox`);
  const [period, setPeriod] = useState<InsightsPeriod>('30d');
  const base = `/w/${ws.wsId}`;

  const error = ws.error ?? inbox.error;
  const ready = ws.data && inbox.data;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        title="Overview"
        description={ws.data ? `What your community in ${ws.data.workspace.guildName} is asking about, and what needs you.` : undefined}
        actions={<FieldMenu label="Period" icon="period" value={period} options={PERIODS} onChange={setPeriod} align="end" />}
      />
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {!ready && !error && (
        <div className="flex flex-col gap-6">
          <StatsSkeleton count={3} />
          <ListSkeleton cards={2} />
        </div>
      )}
      {ready && <OverviewBody base={base} ws={ws.data!} cards={inbox.data!.cards} period={period} />}
    </div>
  );
}

interface Problem {
  title: string;
  text: string;
  href: string;
  action: string;
}

function OverviewBody({ base, ws, cards, period }: { base: string; ws: WorkspaceDetail; cards: InboxCard[]; period: InsightsPeriod }) {
  const insights = useInsights(period);

  // Problems that stop the bot working come first, then decisions.
  const problems: Problem[] = [];
  for (const c of ws.communities) {
    if (c.status === 'reconnect_needed') problems.push({ title: `Paused in ${c.name}`, text: `${platformName(c.platform)} took the bot's access away.`, href: `${base}/settings/communities`, action: 'Reconnect' });
    if (c.platform === 'telegram' && c.status !== 'removed' && !c.readsAll) problems.push({ title: 'Telegram mentions only', text: `In ${c.name}, the bot only sees messages that mention it.`, href: `${base}/settings/communities`, action: 'Fix' });
  }
  const failedDocs = ws.sources.filter((s) => s.status === 'error');
  if (failedDocs.length)
    problems.push({
      title: failedDocs.length === 1 ? '1 doc failed' : `${failedDocs.length} docs failed`,
      text: `The bot couldn't read ${failedDocs.length === 1 ? 'it' : 'them'}, so it can't answer from ${failedDocs.length === 1 ? 'it' : 'them'}.`,
      href: `${base}/memories#docs`,
      action: 'See docs',
    });
  // Unfinished setup has its own line across every page (PausedBanner in the shell).

  // Every card group shows, so the grid keeps its shape; "Other" only when it has something.
  const groups = [...CARD_GROUPS, { id: 'other', label: 'Other cards', kinds: [] as string[], icon: kindIcon('import_summary') }]
    .map((g) => ({ ...g, count: cards.filter((c) => groupOf(c.kind) === g.id).length }))
    .filter((g) => g.id !== 'other' || g.count > 0);

  return (
    <>
      {problems.length > 0 && (
        <ul aria-label="Needs attention" className="flex flex-col gap-2">
          {problems.map((p) => (
            <li key={p.title + p.text}>
              <Link href={p.href} className="press group flex items-center gap-3 rounded-2xl bg-warning-soft px-4 py-3 shadow-card [--card-ring:var(--warning-line)] hover:[--card-ring:var(--warning)]">
                <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col gap-x-3 sm:flex-row sm:items-baseline">
                  <span className="shrink-0 text-sm font-semibold text-fg">{p.title}</span>
                  <span className="text-sm text-fg-2">{p.text}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-accent">
                  {p.action} <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <section className="flex flex-col gap-3" aria-labelledby="insights">
        <h2 id="insights" className="text-base font-semibold text-fg">
          Insights
        </h2>
        <ActivityChart period={period} />
        {insights.data ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Topics base={base} data={insights.data} />
            <MostReported base={base} data={insights.data} communityType={ws.settings.communityType} />
          </div>
        ) : (
          !insights.error && <ListSkeleton cards={2} />
        )}
      </section>
      <section className="flex flex-col gap-3" aria-labelledby="needs-you">
        <h2 id="needs-you" className="text-base font-semibold text-fg">
          Needs you
        </h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <WaitingCard base={base} groups={groups} total={cards.length} />
          {insights.data ? (
            <ToDo className="lg:col-span-2" base={base} data={insights.data} period={period} />
          ) : (
            <div className="lg:col-span-2">{insights.error ? <ErrorMessage onRetry={() => void insights.reload()}>{insights.error}</ErrorMessage> : <ListSkeleton cards={1} />}</div>
          )}
        </div>
      </section>
    </>
  );
}

/**
 * The Inbox by kind, as rows that open its tab: every kind shows, so the card keeps its shape
 * beside To do, and a kind with nothing waiting fades back.
 */
function WaitingCard({ base, groups, total }: { base: string; groups: { id: string; label: string; count: number; icon: typeof CARD_GROUPS[number]['icon'] }[]; total: number }) {
  return (
    <ListCard title="Waiting in the Inbox" description={total ? `${total === 1 ? '1 card' : `${total} cards`} to decide on` : 'Nothing waiting. The bot is handling it.'} actions={<HeaderLink href={`${base}/inbox`}>Open Inbox</HeaderLink>}>
      <ListRows label="Waiting in the Inbox">
        {groups.map((g) => (
          <ListRow
            key={g.id}
            href={`${base}/inbox${g.id === 'other' ? '' : `?tab=${g.id}`}`}
            lead={
              <span aria-hidden className={cn('grid size-9 shrink-0 place-items-center rounded-[10px]', g.count ? 'bg-warning-soft text-warning' : 'bg-surface-2 text-fg-4')}>
                <g.icon className="size-4" />
              </span>
            }
            title={<span className={g.count ? undefined : 'text-fg-3'}>{g.label}</span>}
            trailing={<span className={cn('min-w-6 text-right text-sm font-semibold tabular-nums', g.count ? 'text-fg' : 'text-fg-4')}>{g.count}</span>}
          />
        ))}
      </ListRows>
    </ListCard>
  );
}
