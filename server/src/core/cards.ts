import type { ApprovalCard } from '../generated/prisma/client';
import type { CardButton, CardView } from '../ports';
import type { Ctx } from './context';
import { queueOutbound } from './outbox';
import { platformOf } from './community';
import { ensureApprovalChannel } from './workspace';

export type CardKind =
  | 'new_feedback'
  | 'merge_suggestion'
  | 'escalation'
  | 'shipped_reply'
  | 'import_summary'
  | 'budget_notice'
  | 'setup_notice'
  /** The plan: answers running out, the trial ending, a failed payment, the plan ended (core/billing.ts). */
  | 'plan_notice'
  | 'memory_conflict'
  | 'memory_review'
  | 'live_check'
  | 'done_suggestion'
  /** An action offered in the team's chat, waiting for its confirm button (core/teamChat.ts). */
  | 'chat_action'
  | 'info';

export interface CardAction {
  action: string;
  label: string;
  style?: CardButton['style'];
}

/** On a notice (the plan, the daily budget): it stays open in the Inbox until someone dismisses it. */
export const DISMISS: CardAction[] = [{ action: 'dismiss', label: 'Dismiss' }];

export function buttonsFor(cardId: string, actions: CardAction[]): CardButton[] {
  return actions.map((a) => ({ customId: `${cardId}:${a.action}`, label: a.label, style: a.style ?? 'secondary' }));
}

/** The open card's stored view and actions: what the inbox shows, and what Undo posts again. */
export function storedOpenCard(card: ApprovalCard): { view: CardView; actions: CardAction[] } | null {
  return card.view ? { view: card.view as unknown as CardView, actions: (card.buttons ?? []) as unknown as CardAction[] } : null;
}

/**
 * Creates one approval card per (kind, refId) and queues its post to the
 * approval channel. Calling it again for the same ref returns the same card.
 * A quiet card waits in the dashboard inbox only (a history import posts one summary instead).
 */
export async function createCard(ctx: Ctx, workspaceId: string, kind: CardKind, refId: string, view: CardView, actions: CardAction[], opts: { quiet?: boolean; at?: { communityId: string; channelId: string; threadId?: string | null; replyToMessageId?: string | null } } = {}): Promise<ApprovalCard> {
  const existing = await ctx.db.approvalCard.findUnique({ where: { kind_refId: { kind, refId } } });
  if (existing) return existing;
  let card: ApprovalCard;
  try {
    card = await ctx.db.approvalCard.create({
      data: { workspaceId, kind, refId, status: actions.length ? 'open' : 'done', view: view as never, buttons: actions as never },
    });
  } catch {
    return ctx.db.approvalCard.findUniqueOrThrow({ where: { kind_refId: { kind, refId } } });
  }
  if (opts.quiet) return card;
  // `at` posts the card in a given place (a reply in the team's chat) instead of the approvals channel.
  const { communityId, channelId } = opts.at ?? (await ensureApprovalChannel(ctx, workspaceId));
  await queueOutbound(ctx, {
    workspaceId,
    communityId,
    key: `card:${card.id}`,
    purpose: 'card',
    channelId,
    threadId: opts.at?.threadId,
    replyToMessageId: opts.at?.replyToMessageId,
    content: '',
    embeds: [view],
    buttons: buttonsFor(card.id, actions),
  });
  return card;
}

/**
 * Shows the card's outcome: edits the posted message, or rewrites the queued one if it hasn't gone out yet.
 * While the card is still open, the new view is also what the dashboard inbox shows and what Undo restores.
 */
export async function updateCardView(ctx: Ctx, card: ApprovalCard, view: CardView, actions: CardAction[] = []): Promise<void> {
  const buttons = buttonsFor(card.id, actions);
  await ctx.db.approvalCard.updateMany({ where: { id: card.id, status: 'open' }, data: { view: view as never, buttons: actions as never } });
  const outbound = await ctx.db.outboundMessage.findUnique({ where: { idempotencyKey: `card:${card.id}` } });
  if (!outbound) return;
  if (outbound.status === 'sent' && outbound.platformMessageId) {
    const { platform } = await platformOf(ctx, outbound.communityId);
    await platform.editMessage(outbound.sentThreadId ?? outbound.channelId, outbound.platformMessageId, { embeds: [view], buttons });
  } else {
    await ctx.db.outboundMessage.update({ where: { id: outbound.id }, data: { embeds: [view] as never, components: buttons as never } });
  }
}

/** Atomically decides a card. Returns false when someone else already decided it. */
export async function decideCard(ctx: Ctx, cardId: string, decision: string, by: string): Promise<boolean> {
  const res = await ctx.db.approvalCard.updateMany({
    where: { id: cardId, status: 'open' },
    data: { status: 'done', decision, decidedBy: by, decidedAt: ctx.clock.now() },
  });
  return res.count === 1;
}

export async function reopenCard(ctx: Ctx, cardId: string): Promise<void> {
  await ctx.db.approvalCard.update({ where: { id: cardId }, data: { status: 'open', decision: null, decidedBy: null, decidedAt: null } });
}

export function quote(text: string, max = 280): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * Model-written text posted without approval may not carry links of its own: an
 * injected "[reset here](https://evil…)" would go out under the team's name.
 * A link stays only when `allow` accepts its exact URL (one the cited evidence
 * contains word for word); a masked one then reads "label (<url>)", otherwise it
 * keeps only its label. Mass mentions go.
 */
export function stripLinks(text: string, allow: (url: string) => boolean = () => false): string {
  return text
    .replace(/\[([^\]]*)\]\(\s*<?([a-z][\w+.-]*:[^)\s>]*)>?\s*\)/gi, (_, label: string, url: string) => (allow(url) ? `${label} (<${url}>)` : label))
    // Backticks and quotes end a URL, so one inside `code` matches exactly.
    .replace(/<?\b[a-z][\w+.-]*:\/\/[^\s>)`"']+>?/gi, (m) => {
      // A link that ends a sentence keeps its full stop outside the link.
      const trail = m.match(/[.,;:!?]+$/)?.[0] ?? '';
      const link = m.slice(0, m.length - trail.length);
      return `${allow(link.replace(/^<|>$/g, '')) ? link : ''}${trail}`;
    })
    .replace(/@(everyone|here)/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Lowercased host of a URL, or '' when it doesn't parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url.replace(/[.,;:!?]+$/, '')).host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Community text copied into a GitHub or Linear issue: "@user", "@org/team" and
 * "#123" would ping people or cross-link issues from the founder's account, and
 * image markdown would load an outside tracker. A zero-width space breaks each.
 */
export function neutralizeForTracker(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/@(?=[\w-])/g, '@\u200b')
    .replace(/#(?=\d)/g, '#\u200b');
}
