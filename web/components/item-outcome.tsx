'use client';

import { useState } from 'react';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { CharCount, Textarea } from './ui/textarea';
import { MutationStatus } from './mutation-status';
import { api } from '@/lib/api';
import { useMutation } from '@/lib/use-mutation';

/** The server's limits (limits.shippedReplyMaxChars, limits.declineReasonMaxChars): longer text is refused, not cut. */
const OUTCOME_MAX = 400;
const REASON_MAX = 280;

/**
 * Done or Declined for an item with no Linear or GitHub issue (docs/communities-plan.md C4). Done
 * sends the outcome line to everyone who asked, in their threads; a decline reason is sent the
 * same way, and no reason tells nobody. Replies wait for approval unless auto-post is on.
 */
export function ItemOutcome({ wsId, item, autoPost, onChange }: { wsId: string; item: { id: string; status: string; outcome: string | null; declinedAt: string | null }; autoPost: boolean; onChange: () => void }) {
  const [outcome, setOutcome] = useState('');
  const [reason, setReason] = useState('');
  const [declining, setDeclining] = useState(false);
  const done = useMutation();
  const decline = useMutation();

  if (item.declinedAt) return <p className="text-sm text-fg-2">Declined{item.outcome ? `: ${item.outcome}` : '. Nobody was told.'}</p>;
  if (item.outcome) return <p className="text-sm text-fg-2">Done: {item.outcome}</p>;
  if (item.status !== 'pending_approval' && item.status !== 'tracked') return null;

  async function onDone() {
    const ok = await done.run(() => api(`/w/${wsId}/feedback/${item.id}/done`, { method: 'POST', body: { outcome } }), autoPost ? 'Marked done. Telling everyone who asked.' : 'Marked done. The replies to everyone who asked are in the Inbox for your OK.');
    if (ok !== undefined) onChange();
  }

  async function onDecline() {
    let message = 'Declined. Nobody was told.';
    if (reason.trim()) message = autoPost ? 'Declined. Telling everyone who asked.' : 'Declined. The reply is in the Inbox for your OK.';
    const ok = await decline.run(() => api(`/w/${wsId}/feedback/${item.id}/decline`, { method: 'POST', body: { reason } }), message);
    if (ok !== undefined) onChange();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="item-outcome">What was done</Label>
        <Textarea id="item-outcome" value={outcome} maxLength={OUTCOME_MAX} rows={2} placeholder="The replay is up in the portal." onChange={(e) => setOutcome(e.target.value)} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-fg-3">Sent to everyone who asked, in their threads.</span>
          <CharCount length={outcome.length} max={OUTCOME_MAX} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void onDone()} loading={done.pending} disabled={!outcome.trim()}>
            Mark done
          </Button>
          {!declining && (
            <Button variant="ghost" onClick={() => setDeclining(true)}>
              Decline instead
            </Button>
          )}
          <MutationStatus m={done} />
        </div>
      </div>
      {declining && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-decline">Reason (optional)</Label>
          <Textarea id="item-decline" value={reason} maxLength={REASON_MAX} rows={2} placeholder="We can’t run weekend calls this term." onChange={(e) => setReason(e.target.value)} />
          <span className="text-xs text-fg-3">With a reason, everyone who asked is told it. Without one, nobody is told.</span>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => void onDecline()} loading={decline.pending}>
              Decline
            </Button>
            <Button variant="ghost" onClick={() => setDeclining(false)}>
              Cancel
            </Button>
            <MutationStatus m={decline} />
          </div>
        </div>
      )}
    </div>
  );
}
