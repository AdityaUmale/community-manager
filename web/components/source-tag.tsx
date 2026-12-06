'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { platformName } from '@/lib/brand';
import type { CommunitySummary } from '@/lib/types';
import { useWorkspace } from '@/lib/workspace-context';
import { BrandLogo, type Brand } from './landing/brand-logo';
import { Badge } from './ui/badge';
import { setQuery } from './split-view';
import { FieldMenu } from './ui/field-menu';

/**
 * Where things came from. A workspace can hold a Discord server, a Telegram group and a Slack
 * workspace; each question, report, card and fact is tagged with its community. With a single
 * community the tags and the filter would say nothing new, so they don't show.
 */

/** "Telegram · testing" */
export function communityLabel(c: Pick<CommunitySummary, 'platform' | 'name'>): string {
  return `${platformName(c.platform)} · ${c.name}`;
}

function useCommunities(): CommunitySummary[] {
  const communities = useWorkspace().data?.communities ?? [];
  return communities.length > 1 ? communities : [];
}

/** The communities with these ids, once each, in the order given (none when the workspace has only one). */
function useShown(ids: (string | null | undefined)[]): CommunitySummary[] {
  const communities = useCommunities();
  return [...new Set(ids)].flatMap((id) => communities.filter((c) => c.id === id));
}

/** How many source tags an item would show: none when the workspace has only one community. */
export function useSourceCount(ids: (string | null | undefined)[]): number {
  return useShown(ids).length;
}

/** One tag per community the item came from, in the order given. Nothing for items made on the dashboard. */
export function SourceTags({ ids }: { ids: (string | null | undefined)[] }) {
  const shown = useShown(ids);
  return shown.map((c) => (
    <Badge key={c.id} variant="outline" className="max-w-full">
      <BrandLogo brand={c.platform as Brand} className="size-3 shrink-0" />
      <span className="truncate">{communityLabel(c)}</span>
    </Badge>
  ));
}

export interface CommunityFilterState {
  communities: CommunitySummary[];
  /** The community picked, or null for all of them. */
  current: string | null;
  matches: (ids: (string | null | undefined)[]) => boolean;
  set: (id: string | null) => void;
}

/** `?from=<community id>` shows only what came from one community. Picking one clears the selected row, which may not be in the list any more. */
/** The same communities as plain words with their logos, for a line under a title ("Cm-test, Hopper"). */
export function SourceNames({ ids }: { ids: (string | null | undefined)[] }) {
  const shown = useShown(ids);
  return shown.map((c) => (
    <span key={c.id} className="inline-flex min-w-0 items-center gap-1" title={communityLabel(c)}>
      <BrandLogo brand={c.platform as Brand} className="size-3 shrink-0" />
      <span className="truncate">
        <span className="sr-only">{platformName(c.platform)} · </span>
        {c.name}
      </span>
    </span>
  ));
}

export function useCommunityFilter(): CommunityFilterState {
  const communities = useCommunities();
  const pathname = usePathname();
  const params = useSearchParams();
  const from = params.get('from');
  const current = from && communities.some((c) => c.id === from) ? from : null;
  return {
    communities,
    current,
    matches: (ids) => !current || ids.includes(current),
    set(id) {
      const next = new URLSearchParams(params.toString());
      if (id) next.set('from', id);
      else next.delete('from');
      next.delete('item');
      setQuery(pathname, next);
    },
  };
}

export function CommunityFilter({ filter }: { filter: CommunityFilterState }) {
  if (!filter.communities.length) return null;
  return (
    <FieldMenu
      label="Community"
      icon="team"
      align="end"
      className="max-w-60"
      value={filter.current ?? 'all'}
      options={[{ id: 'all', label: 'All communities' }, ...filter.communities.map((c) => ({ id: c.id, label: communityLabel(c) }))]}
      onChange={(id) => filter.set(id === 'all' ? null : id)}
    />
  );
}
