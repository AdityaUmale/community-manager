'use client';

import { Bug, Lightbulb, Maximize2, MessagesSquare } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { DataTable, type Column } from '@/components/data-table';
import { FeedbackDetail } from '@/components/feedback-detail';
import { PageHeader } from '@/components/page-header';
import { CommunityFilter, SourceNames, SourceTags, useCommunityFilter } from '@/components/source-tag';
import { SplitView, setQuery, useSelection } from '@/components/split-view';
import { Empty, ErrorMessage, TableSkeleton } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Tabs } from '@/components/tabs';
import { Button } from '@/components/ui/button';
import { FieldMenu, Toolbar } from '@/components/ui/field-menu';
import { ListCap } from '@/components/ui/list-cap';
import { Panel, ViewAll } from '@/components/ui/panel';
import { Tooltip } from '@/components/ui/tooltip';
import { kindLabel, problemLabel } from '@/lib/community-types';
import type { CommunityType, FeedbackItem } from '@/lib/types';
import { useListApi } from '@/lib/use-api';
import { useWorkspace } from '@/lib/workspace-context';

/** Views follow the job: from waiting for you, to filed, to live, to settled. */
const VIEWS: { id: string; label: string; statuses: string[] | null }[] = [
  { id: 'all', label: 'All', statuses: null },
  { id: 'waiting', label: 'Waiting for you', statuses: ['pending_approval'] },
  { id: 'filed', label: 'Issue filed', statuses: ['tracked'] },
  { id: 'live', label: 'Live', statuses: ['shipped'] },
  { id: 'closed', label: 'Skipped or closed', statuses: ['skipped', 'closed'] },
];
const KIND_IDS = ['', 'bug', 'request'];
/** Rows shown before "View all". */
/** Items the server sends at a time. */
const FEEDBACK_BATCH = 200;
const PREVIEW = 25;

/** The kind picker, worded for the community: courses, creators and clubs have problems, not bugs. */
function kindsFor(type: CommunityType | undefined) {
  const p = problemLabel(type, true);
  const P = `${p.charAt(0).toUpperCase()}${p.slice(1)}`;
  return [
    { id: '', label: `${P} and requests` },
    { id: 'bug', label: `${P} only` },
    { id: 'request', label: 'Requests only' },
  ];
}

export default function FeedbackPage() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Feedback />
    </Suspense>
  );
}

function Feedback() {
  const { wsId, data: wsData } = useWorkspace();
  const communityType = wsData?.settings.communityType;
  const KINDS = kindsFor(communityType);
  const pathname = usePathname();
  const params = useSearchParams();
  const view = VIEWS.find((v) => v.id === params.get('view')) ?? VIEWS[0];
  // An unknown ?kind= (an old or edited link) means every kind, as the Kind picker then shows.
  const kind = KIND_IDS.find((k) => k === params.get('kind')) ?? '';
  const from = useCommunityFilter();
  // One fetch, filtered here, so every view shows its count.
  const feedback = useListApi<{ items: FeedbackItem[]; total: number; counts: { status: FeedbackItem['status']; kind: FeedbackItem['kind']; count: number }[] }>(`/w/${wsId}/feedback`, FEEDBACK_BATCH);
  const ofKind = (feedback.data?.items ?? []).filter((i) => (!kind || i.kind === kind) && from.matches(i.communityIds));
  const items = ofKind.filter((i) => !view.statuses || view.statuses.includes(i.status));
  const capped = Boolean(feedback.data && feedback.data.total > feedback.data.items.length);
  /** How many items a view holds: from the server's counts when the list is cut short, unless a community filter is on (those counts span every community). */
  function viewCount(statuses: readonly string[] | null | undefined): number {
    if (capped && !from.current) return (feedback.data?.counts ?? []).filter((c) => (!kind || c.kind === kind) && (!statuses || statuses.includes(c.status))).reduce((sum, c) => sum + c.count, 0);
    return ofKind.filter((i) => !statuses || statuses.includes(i.status)).length;
  }
  const viewTotal = viewCount(view.statuses);
  // A link to an item past the first rows opens the whole list, so the item has its row.
  const linked = items.findIndex((i) => i.id === params.get('item'));
  const [expanded, setExpanded] = useState(false);
  const showAll = expanded || linked >= PREVIEW;
  const shown = showAll ? items : items.slice(0, PREVIEW);
  const { selected, select, nav } = useSelection(
    shown.map((i) => i.id),
    { autoSelect: false, unlisted: true },
  );

  function setFilter(name: 'view' | 'kind', value: string) {
    const next = new URLSearchParams(params.toString());
    if (value && value !== 'all') next.set(name, value);
    else next.delete(name);
    next.delete('item');
    setQuery(pathname, next);
  }

  const filtered = view.id !== 'all' || Boolean(kind) || Boolean(from.current);

  return (
    <>
      <PageHeader title="Feedback" description={`${problemLabel(communityType) === 'bug' ? 'Bug reports and requests from your community, grouped so each problem appears once' : 'Problems and requests from your community, grouped so each one appears once'}, with everyone who reported it. New ones wait for you in the Inbox.`} />

      <Toolbar
        actions={
          <>
            <CommunityFilter filter={from} />
            <FieldMenu label="Kind" icon="filter" value={kind || 'all'} options={KINDS.map((k) => ({ id: k.id || 'all', label: k.label }))} onChange={(k) => setFilter('kind', k)} align="end" />
          </>
        }
      >
        <Tabs label="Show" className="min-w-0" value={view.id} onChange={(v) => setFilter('view', v)} tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, count: feedback.data ? viewCount(v.statuses) : null }))} />
      </Toolbar>

      {feedback.error && <ErrorMessage onRetry={() => void feedback.reload()}>{feedback.error}</ErrorMessage>}
      {!feedback.data && !feedback.error && <TableSkeleton />}
      {feedback.data &&
        (items.length === 0 ? (
          filtered ? (
            <Empty
              title={`Nothing under “${view.label}”${kind ? ` for ${kind === 'bug' ? problemLabel(communityType, true) : 'requests'}` : ''}${from.current ? ' from this community' : ''}`}
              action={
                <Button variant="outline" onClick={() => setQuery(pathname, new URLSearchParams())}>
                  Show everything
                </Button>
              }
            />
          ) : (
            <Empty icon={<MessagesSquare />} title="No feedback yet">
              When someone reports a bug or asks for a feature in a channel the bot reads, it shows up here.
            </Empty>
          )
        ) : (
          <SplitView
            layout="modal"
            label="Feedback item"
            selectedId={selected}
            nav={nav}
            actions={
              selected && (
                <Tooltip label="Open as a page" side="bottom">
                  <Link href={`/w/${wsId}/feedback/${selected}`} aria-label="Open as a page" className="press inline-flex size-7 items-center justify-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg pointer-coarse:size-9">
                    <Maximize2 className="size-3.5" aria-hidden />
                  </Link>
                </Tooltip>
              )
            }
            onClose={() => select(null)}
            list={
              <Panel
                title={view.id === 'all' ? 'All feedback' : view.label}
                note={`${viewTotal.toLocaleString('en-US')} ${viewTotal === 1 ? 'item' : 'items'} · most reported first`}
                flush
                action={<ViewAll expanded={showAll} hidden={items.length - shown.length} onToggle={() => setExpanded((e) => !e)} controls="feedback-table" />}
              >
                <DataTable
                  id="feedback-table"
                  label="Feedback"
                  testId="feedback-list"
                  rowTestId="feedback-row"
                  rows={shown}
                  selected={selected}
                  onSelect={select}
                  primary={{
                    label: 'Item',
                    title: (item) => item.title,
                    lead: (item) => <KindTile item={item} communityType={communityType} />,
                    cell: (item) => <span className="min-w-0 truncate">{item.title}</span>,
                    meta: (item) => (
                      <>
                        <span className="tabular-nums">#{item.number}</span>
                        <SourceNames ids={item.communityIds} />
                      </>
                    ),
                  }}
                  columns={feedbackColumns}
                  stacked={(item) => (
                    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span className="flex min-w-0 items-start gap-2">
                        <ItemTitle item={item} communityType={communityType} />
                      </span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-fg-3">
                        <span className="tabular-nums">#{item.number}</span>
                        <StatusBadge status={item.status} />
                        <span className="tabular-nums">{item.reporterCount === 1 ? '1 reporter' : `${item.reporterCount.toLocaleString('en-US')} reporters`}</span>
                        <SourceTags ids={item.communityIds} />
                      </span>
                    </span>
                  )}
                />
                {showAll && <ListCap shown={feedback.data.items.length} total={feedback.data.total} noun="items" step={FEEDBACK_BATCH} loading={feedback.loading} onMore={feedback.loadMore} />}
              </Panel>
            }
            detail={selected && <FeedbackDetail key={selected} wsId={wsId} itemId={selected} onChanged={() => void feedback.reload()} />}
          />
        ))}
    </>
  );
}

const feedbackColumns: Column<FeedbackItem>[] = [
  { key: 'status', label: 'Status', className: 'w-[180px]', cell: (item) => <StatusBadge status={item.status} /> },
  { key: 'issue', label: 'Issue', className: 'w-[112px] max-lg:hidden', cell: (item) => (item.issue ? <span className="font-mono text-[13px]">{item.issue.identifier}</span> : <span className="text-fg-4">—</span>) },
  { key: 'reporters', label: 'Reporters', className: 'w-[104px] text-right tabular-nums', cell: (item) => item.reporterCount.toLocaleString('en-US') },
];

/** The kind of item as an icon tile, the table row's lead. */
function KindTile({ item, communityType }: { item: FeedbackItem; communityType: CommunityType | undefined }) {
  const Icon = item.kind === 'bug' ? Bug : Lightbulb;
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-3">
      <Icon className="size-4" aria-label={kindLabel(item.kind, communityType)} />
    </span>
  );
}

/** The kind icon and the title, wrapped to two lines, for the phone list. */
function ItemTitle({ item, communityType }: { item: FeedbackItem; communityType: CommunityType | undefined }) {
  const Icon = item.kind === 'bug' ? Bug : Lightbulb;
  return (
    <>
      <Icon className="mt-[3px] size-3.5 shrink-0 text-fg-4" aria-label={kindLabel(item.kind, communityType)} />
      <span className="line-clamp-2 min-w-0 text-sm font-medium text-fg">{item.title}</span>
    </>
  );
}
