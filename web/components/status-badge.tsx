import { Badge, type BadgeVariant } from './ui/badge';

/** Amber waits on the founder, cobalt is in progress, green is done, red failed, gray is settled. */
const VARIANTS: Record<string, BadgeVariant> = {
  pending_approval: 'warning',
  pending: 'warning',
  awaiting_approval: 'warning',
  draft: 'warning',
  tracked: 'default',
  approved: 'default',
  shipped: 'success',
  posted: 'success',
  sent: 'success',
  escalated: 'warning',
  skipped: 'secondary',
  closed: 'secondary',
  failed: 'destructive',
};

const LABELS: Record<string, string> = {
  pending_approval: 'waiting for you',
  awaiting_approval: 'waiting for you',
  tracked: 'issue filed',
  pending: 'waiting for you',
  shipped: 'live',
  sent: 'posted',
};

/** Where a linked issue stands, in plain words: open, done and waiting to go live, or live. */
export function issueProgress(issue: { state: string; releasedAt: string | null; waitingFor: string | null }): string {
  if (issue.releasedAt) return 'live';
  if (issue.state === 'canceled') return 'canceled';
  if (issue.state !== 'completed') return 'in progress';
  if (issue.waitingFor === 'deploy') return 'done, waiting for a production deploy';
  if (issue.waitingFor === 'release') return 'done, waiting for a release';
  if (issue.waitingFor === 'you') return 'done, asked you whether it is live';
  return 'done, checking whether it is live';
}

/** Sentence case, like every other label: "Waiting for you", "Issue filed", "Live". */
export function statusLabel(status: string): string {
  const label = LABELS[status] ?? status.replaceAll('_', ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function statusVariant(status: string): BadgeVariant {
  return VARIANTS[status] ?? 'secondary';
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={statusVariant(status)} dot>
      {statusLabel(status)}
    </Badge>
  );
}
