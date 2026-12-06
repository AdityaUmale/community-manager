import type { ApprovalCard } from '../generated/prisma/client';
import type { Ctx } from './context';

/**
 * Where things came from, for the dashboard's source tags. A workspace can hold a Discord server,
 * a Telegram group and a Slack workspace, so each question, report, card and fact names the
 * communities it started in. Things made on the dashboard, and workspace-wide cards (budget,
 * history import), have none.
 */

/** Each message's community. */
export async function messageCommunities(ctx: Ctx, workspaceId: string, messageIds: (string | null)[]): Promise<Map<string, string>> {
  const ids = [...new Set(messageIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Map();
  const rows = await ctx.db.communityMessage.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true, communityId: true } });
  return new Map(rows.map((m) => [m.id, m.communityId]));
}

/** The communities each feedback item was reported in, in the order of their first report. */
export async function itemCommunities(ctx: Ctx, workspaceId: string, itemIds: string[]): Promise<Map<string, string[]>> {
  if (!itemIds.length) return new Map();
  const reports = await ctx.db.feedbackReport.findMany({ where: { workspaceId, feedbackItemId: { in: itemIds } }, select: { feedbackItemId: true, communityId: true }, orderBy: { createdAt: 'asc' } });
  const out = new Map<string, string[]>();
  for (const r of reports) add(out, r.feedbackItemId, r.communityId);
  return out;
}

/** The communities each open card is about: the question, the reports, the thread to reply in, the team messages behind a fact. */
export async function cardCommunities(ctx: Ctx, workspaceId: string, cards: ApprovalCard[]): Promise<Map<string, string[]>> {
  const refs = (kind: string) => cards.filter((c) => c.kind === kind).map((c) => c.refId);
  const [escalations, merges, notices, held, disputed] = await Promise.all([
    ctx.db.escalation.findMany({ where: { workspaceId, id: { in: refs('escalation') } }, select: { id: true, messageId: true } }),
    ctx.db.mergeSuggestion.findMany({ where: { workspaceId, id: { in: refs('merge_suggestion') } }, select: { id: true, candidateItemId: true, messageId: true } }),
    ctx.db.shippedNotice.findMany({ where: { workspaceId, id: { in: refs('shipped_reply') } }, select: { id: true, communityId: true } }),
    ctx.db.memory.findMany({ where: { workspaceId, id: { in: refs('memory_review') } }, select: { id: true, sourceMessageId: true } }),
    ctx.db.memory.findMany({ where: { workspaceId, disputeGroup: { in: refs('memory_conflict') } }, select: { disputeGroup: true, sourceMessageId: true } }),
  ]);
  const [messages, items] = await Promise.all([
    messageCommunities(ctx, workspaceId, [...escalations.map((e) => e.messageId), ...merges.map((m) => m.messageId), ...held.map((m) => m.sourceMessageId), ...disputed.map((m) => m.sourceMessageId)]),
    itemCommunities(ctx, workspaceId, [...refs('new_feedback'), ...merges.map((m) => m.candidateItemId)]),
  ]);
  const byRef = new Map<string, string[]>();
  for (const e of escalations) add(byRef, `escalation:${e.id}`, messages.get(e.messageId));
  for (const m of merges) for (const c of [...(items.get(m.candidateItemId) ?? []), messages.get(m.messageId)]) add(byRef, `merge_suggestion:${m.id}`, c);
  for (const n of notices) add(byRef, `shipped_reply:${n.id}`, n.communityId);
  for (const m of held) add(byRef, `memory_review:${m.id}`, m.sourceMessageId ? messages.get(m.sourceMessageId) : undefined);
  for (const m of disputed) add(byRef, `memory_conflict:${m.disputeGroup}`, m.sourceMessageId ? messages.get(m.sourceMessageId) : undefined);
  for (const id of refs('new_feedback')) for (const c of items.get(id) ?? []) add(byRef, `new_feedback:${id}`, c);
  return new Map(cards.map((c) => [c.id, byRef.get(`${c.kind}:${c.refId}`) ?? []]));
}

function add(map: Map<string, string[]>, key: string, communityId: string | undefined): void {
  if (!communityId) return;
  const list = map.get(key) ?? [];
  if (!list.includes(communityId)) list.push(communityId);
  map.set(key, list);
}
