'use client';

import { MoreHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from 'react';
import { ItemOutcome } from '@/components/item-outcome';
import { MutationStatus } from '@/components/mutation-status';
import { SectionTitle } from '@/components/page-header';
import { SourceNames } from '@/components/source-tag';
import { ErrorMessage, Loading } from '@/components/states';
import { StatusBadge, issueProgress } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SaidList } from '@/components/ui/said';
import { Label } from '@/components/ui/label';
import { Tooltip } from '@/components/ui/tooltip';
import { api } from '@/lib/api';
import { kindLabel } from '@/lib/community-types';
import type { FeedbackDetail as Detail } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { useMutation } from '@/lib/use-mutation';
import { cn, formatDate, formatTime } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace-context';

/** One feedback item: what people reported, the issue's progress, and who has been told. */
export function FeedbackDetail({ wsId, itemId, fullPage = false, onChanged }: { wsId: string; itemId: string; fullPage?: boolean; onChanged?: () => void }) {
  const detail = useApi<Detail>(`/w/${wsId}/feedback/${itemId}`);
  const [ref, setRef] = useState('');
  // The link form opens only when asked for: most items get their issue from the Inbox card.
  const [linking, setLinking] = useState(false);
  const link = useMutation();
  const ship = useMutation();
  const workspace = useWorkspace().data;
  const communityType = workspace?.settings.communityType;
  const Heading = fullPage ? 'h1' : 'h2';

  async function onLink(e: FormEvent) {
    e.preventDefault();
    const ok = await link.run(() => api<{ issue: { identifier: string } }>(`/w/${wsId}/feedback/${itemId}/link`, { method: 'POST', body: { ref } }), (r) => `Linked ${r.issue.identifier}.`);
    if (ok) {
      setRef('');
      setLinking(false);
      await detail.reload();
      onChanged?.();
    }
  }

  async function onShip() {
    await ship.run(() => api(`/w/${wsId}/feedback/${itemId}/ship`, { method: 'POST' }), 'Marked live. Reply drafts are in the Inbox.');
    await detail.reload();
    onChanged?.();
  }

  if (detail.error) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <Heading className="text-lg font-semibold">Feedback</Heading>
        <ErrorMessage onRetry={() => void detail.reload()}>{detail.error}</ErrorMessage>
      </div>
    );
  }
  if (!detail.data) {
    return (
      <div className="p-4">
        <Loading />
      </div>
    );
  }

  const { item, issue, notices } = detail.data;
  const told = notices.filter((n) => n.status === 'posted').length;
  const canShip = item.status !== 'shipped';
  const failed = notices.filter((n) => n.status === 'failed').length;
  // Outside software, with no Linear or GitHub connected, items are marked Done or declined (docs/communities-plan.md
  // C4), as on their inbox cards.
  const outcomeMode = communityType !== undefined && communityType !== 'software' && !issue && !workspace?.connections.length;

  return (
    <article className="flex flex-col">
      <header className="flex flex-col gap-2 border-b border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{kindLabel(item.kind, communityType)}</Badge>
          <StatusBadge status={item.status} />
          <Badge variant="secondary">
            {item.reporterCount} {item.reporterCount === 1 ? 'reporter' : 'reporters'}
          </Badge>
        </div>
        <Heading className={cn('font-semibold text-pretty wrap-anywhere text-fg', fullPage ? 'text-xl' : 'text-lg')}>
          #{item.number} {item.title}
        </Heading>
        {item.summary && !item.summary.replace(/\s+/g, ' ').trim().toLowerCase().startsWith(item.title.replace(/\s+/g, ' ').trim().toLowerCase()) && <p className="text-sm whitespace-pre-line wrap-anywhere text-fg-2">{item.summary}</p>}
      </header>

      <section className="flex flex-col gap-3 border-b border-border p-4">
        <SectionTitle as="h3" count={item.reports.length}>
          Reports
        </SectionTitle>
        {item.reports.length === 0 ? (
          <p className="text-sm text-fg-3">No reports.</p>
        ) : (
          <SaidList
            items={item.reports.map((r) => ({
              id: r.id,
              author: r.authorName,
              href: r.messageUrl,
              meta: (
                <span className="dot-list flex min-w-0 items-center gap-x-1.5 overflow-hidden">
                  <time dateTime={r.createdAt} className="shrink-0 tabular-nums">
                    {formatTime(r.createdAt)}
                  </time>
                  <SourceNames ids={[r.communityId]} />
                </span>
              ),
              body: <span className="whitespace-pre-line">{r.quote}</span>,
            }))}
          />
        )}
      </section>

      <section className="flex flex-col gap-3 border-b border-border p-4">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle as="h3">{outcomeMode ? 'Outcome' : 'Issue'}</SectionTitle>
          {issue && !linking && (
            <IssueMenu
              items={[
                { label: 'Link a different issue', run: () => setLinking(true) },
                ...(canShip ? [{ label: 'Mark as live', hint: 'Drafts an “it shipped” reply for each thread, for you to approve.', run: () => void onShip() }] : []),
              ]}
            />
          )}
        </div>
        {issue ? (
          <p className="text-sm text-fg-2">
            <a className="inline-flex items-center font-mono font-medium text-accent hover:underline pointer-coarse:min-h-10" href={issue.url} target="_blank" rel="noreferrer">
              {issue.identifier}
            </a>{' '}
            · {issueProgress(issue)}
            {issue.releasedAt && ` since ${formatDate(issue.releasedAt)}`}
            {issue.releaseTag && ` (${issue.releaseTag})`}
          </p>
        ) : (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fg-3">
            No issue linked.
            {!linking && (
              <>
                <TextButton onClick={() => setLinking(true)}>Link one</TextButton>
                {canShip && !outcomeMode && (
                  <>
                    <span aria-hidden>·</span>
                    <TextButton onClick={() => void onShip()} disabled={ship.pending} title="Drafts an “it shipped” reply for each thread, for you to approve.">
                      {ship.pending ? 'Marking as live…' : 'Mark as live'}
                    </TextButton>
                  </>
                )}
              </>
            )}
          </p>
        )}
        {linking && (
          <form onSubmit={(e) => void onLink(e)} className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
              <Label htmlFor={`link-ref-${itemId}`}>{issue ? 'A different issue' : 'Issue'} (URL or ID, e.g. LIN-123 or #45)</Label>
              <Input id={`link-ref-${itemId}`} required autoFocus value={ref} onChange={(e) => setRef(e.target.value)} />
            </div>
            <Button type="submit" variant="outline" loading={link.pending}>
              Link issue
            </Button>
            <Button variant="ghost" onClick={() => setLinking(false)}>
              Cancel
            </Button>
          </form>
        )}
        {outcomeMode && (
          <ItemOutcome
            wsId={wsId}
            item={item}
            autoPost={Boolean(workspace?.settings.autoPostShipped)}
            onChange={() => {
              void detail.reload();
              onChanged?.();
            }}
          />
        )}
        <MutationStatus m={link} />
        <MutationStatus m={ship} />
      </section>

      <section className="flex flex-col gap-3 p-4">
        <SectionTitle as="h3">Follow-ups</SectionTitle>
        {notices.length === 0 ? (
          <p className="text-sm text-fg-3">None yet. A reply is drafted for each thread when {outcomeMode ? 'you mark it done' : 'the issue goes live'}.</p>
        ) : (
          <>
            <p className="text-sm text-fg-2">
              {told} of {notices.length} {notices.length === 1 ? 'thread' : 'threads'} told
              {failed > 0 && <span className="text-danger"> · {failed} failed</span>}
            </p>
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {notices.map((n) => (
                <li key={n.id} className="flex flex-col gap-1.5 p-3">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={n.status} />
                    <span className="truncate font-mono text-xs text-fg-3">{n.threadKey}</span>
                  </div>
                  {n.skipReason && <p className="text-xs text-fg-3">{n.skipReason}</p>}
                  <p className="text-sm whitespace-pre-line text-fg-2">{n.draftText}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </article>
  );
}

function TextButton({ children, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cn('rounded-sm font-medium text-accent hover:underline disabled:opacity-60 pointer-coarse:min-h-10', className)} {...props}>
      {children}
    </button>
  );
}

/** The "⋯" beside a linked issue: the rarer actions, out of the way until wanted. Esc or a click elsewhere closes it. */
function IssueMenu({ items }: { items: { label: string; hint?: string; run: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      box.current?.querySelector<HTMLElement>('button')?.focus();
    }
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <Tooltip label="Issue actions">
        <Button variant="ghost" size="icon" aria-label="Issue actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <MoreHorizontal className="size-4" />
        </Button>
      </Tooltip>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-20 mt-1 flex w-64 flex-col rounded-lg border border-border bg-surface p-1 shadow-lg">
          {items.map((item) => (
            <MenuItem
              key={item.label}
              onClick={() => {
                setOpen(false);
                item.run();
              }}
            >
              <span className="text-sm text-fg">{item.label}</span>
              {item.hint && <span className="text-xs text-fg-3">{item.hint}</span>}
            </MenuItem>
          ))}
        </div>
      )}
    </div>
  );
}

function MenuItem({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className="flex flex-col items-start gap-0.5 rounded-md px-2.5 py-2 text-left hover:bg-surface-2 focus-visible:bg-surface-2">
      {children}
    </button>
  );
}
