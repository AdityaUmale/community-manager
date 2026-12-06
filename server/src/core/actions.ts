import type { ApprovalCard } from '../generated/prisma/client';
import { dashboardUser, surfaceOf, track } from './analytics';
import { answerEscalation } from './answer';
import { managerRule } from './community';
import { decideCard, quote, reopenCard, storedOpenCard, updateCardView, type CardAction } from './cards';
import { limits } from '../config/limits';
import type { Ctx } from './context';
import { feedbackActions, feedbackCardView, mergeSuggestion, separateSuggestion } from './feedback';
import { createIssueForItem, defaultConnection, linkExistingIssue, setAlwaysCreate, showIssueOnCard } from './issues';
import { handleMemoryCheck } from './memoryChecks';
import { runChatAction } from './teamChat';
import { answerLiveCheck, approveNotice, declineItem, markDone, skipNotice } from './shipping';
import { audit, getWorkspace, memberRoles, settingsOf, updateSettings } from './workspace';

export interface InteractionInput {
  /** The community the person acts in: where they clicked, or the workspace's approval community for a dashboard click. */
  communityId: string;
  /** Their chat id, or `user:<id>` for a dashboard user. */
  userId: string;
  customId: string;
  /** Modal fields, keyed by input id. */
  fields?: Record<string, string>;
  /** Set only by the dashboard API, from the person's role on the workspace's team list (which it has checked). */
  dashboardRole?: 'admin' | 'member';
}

export interface InteractionResult {
  ok: boolean;
  message: string;
  /** A link to what the action made, such as the new issue. */
  url?: string;
  /** The action can be undone (the dashboard offers Undo). */
  undoable?: boolean;
}

/** Shown on a skipped or dismissed card, in the chat and the dashboard. */
const UNDO: CardAction[] = [{ action: 'undo', label: 'Undo' }];

/** Actions that open a modal before they run; the bot shows the modal, then calls back with fields. */
/** Labels stay within Discord's 45 characters. */
export const MODAL_ACTIONS: Record<string, { title: string; inputs: { id: string; label: string; long: boolean; prefill?: 'title' | 'draft'; optional?: boolean }[] }> = {
  answer: { title: 'Answer the question', inputs: [{ id: 'text', label: 'Your answer (posted as the team)', long: true }] },
  save: { title: "Save the answer, don't reply", inputs: [{ id: 'text', label: 'The answer (saved, not posted)', long: true }] },
  edit_create: { title: 'Edit & create issue', inputs: [{ id: 'title', label: 'Issue title', long: false, prefill: 'title' }, { id: 'body', label: 'Extra context (optional)', long: true, optional: true }] },
  link: { title: 'Link an existing issue', inputs: [{ id: 'ref', label: 'Issue URL or ID (LIN-123, #45)', long: false }] },
  edit: { title: 'Edit the reply', inputs: [{ id: 'text', label: 'Reply text', long: true, prefill: 'draft' }] },
  rewrite: { title: 'Write the fact', inputs: [{ id: 'text', label: 'The fact as a full sentence', long: true }] },
  done: { title: 'Mark it done', inputs: [{ id: 'outcome', label: 'What was done (sent to everyone who asked)', long: true, prefill: 'draft' }] },
  decline: { title: 'Decline', inputs: [{ id: 'reason', label: 'Reason to tell them (empty: tell nobody)', long: true, optional: true }] },
};

export function parseCustomId(customId: string): { cardId: string; action: string } | null {
  const [cardId, action] = customId.split(':');
  return cardId && action ? { cardId, action } : null;
}

/** Text to prefill a modal input with. Only a card from the clicking person's workspace prefills. */
export async function modalPrefill(ctx: Ctx, workspaceId: string, cardId: string, kind: 'title' | 'draft'): Promise<string> {
  const card = await ctx.db.approvalCard.findFirst({ where: { id: cardId, workspaceId } });
  if (!card) return '';
  if (kind === 'title' && card.kind === 'new_feedback') return (await ctx.db.feedbackItem.findFirst({ where: { id: card.refId, workspaceId } }))?.title ?? '';
  if (kind === 'draft' && card.kind === 'shipped_reply') return (await ctx.db.shippedNotice.findFirst({ where: { id: card.refId, workspaceId } }))?.draftText ?? '';
  // A done suggestion starts from the team's own post.
  if (kind === 'draft' && card.kind === 'done_suggestion') return (await ctx.db.communityMessage.findFirst({ where: { id: card.refId.split(':')[0], workspaceId } }))?.content.slice(0, 300) ?? '';
  return '';
}

/**
 * Every card button lands here, from Discord, Telegram, Slack or the dashboard inbox (Phase 8):
 * workspace check, permission check (live on the platform for a chat click, the team list for
 * the dashboard), then one atomic decision.
 */
export async function handleCardAction(ctx: Ctx, input: InteractionInput): Promise<InteractionResult> {
  const result = await runCardAction(ctx, input);
  if (result.ok) await trackCardAction(ctx, input).catch(() => {});
  return result;
}

/** One product event per decided card: which kind, which button, from where, and how long it waited. */
async function trackCardAction(ctx: Ctx, input: InteractionInput): Promise<void> {
  const parsed = parseCustomId(input.customId);
  const card = parsed ? await ctx.db.approvalCard.findUnique({ where: { id: parsed.cardId }, select: { workspaceId: true, kind: true, createdAt: true } }) : null;
  // Undo and the two grants aren't decisions on a card.
  if (!parsed || !card || ['undo', 'always_create', 'auto_post'].includes(parsed.action)) return;
  track(ctx, 'card_actioned', {
    workspaceId: card.workspaceId,
    userId: dashboardUser(input.userId),
    communityId: input.communityId,
    props: { card_kind: card.kind, action: parsed.action, surface: surfaceOf(input.userId), waited_seconds: Math.round((ctx.clock.now().getTime() - card.createdAt.getTime()) / 1000) },
  });
}

async function runCardAction(ctx: Ctx, input: InteractionInput): Promise<InteractionResult> {
  const parsed = parseCustomId(input.customId);
  if (!parsed) return { ok: false, message: 'Unknown action.' };
  const card = await ctx.db.approvalCard.findUnique({ where: { id: parsed.cardId } });
  const community = await ctx.db.community.findUnique({ where: { id: input.communityId } });
  if (!card || !community || card.workspaceId !== community.workspaceId) return { ok: false, message: 'This card no longer exists.' };
  const ws = await getWorkspace(ctx, community.workspaceId);
  if (!input.dashboardRole) {
    const roles = await memberRoles(ctx, ws, community, input.userId);
    if (!roles.manager) return { ok: false, message: managerRule(community.platform) };
  }
  const by = input.userId;
  const fields = input.fields ?? {};

  // Letting the bot file or post on its own is a setup change, like the same switches in Settings: admins only in the dashboard.
  if ((parsed.action === 'always_create' || parsed.action === 'auto_post') && input.dashboardRole === 'member') {
    return { ok: false, message: 'Only admins of this workspace can turn this on. Ask one of them.' };
  }

  // Actions offered after a card is decided.
  if (parsed.action === 'always_create' && card.kind === 'new_feedback') {
    const conn = await defaultConnection(ctx, ws.id);
    if (!conn) return { ok: false, message: 'No tracker connected.' };
    await setAlwaysCreate(ctx, conn.id, true, by);
    await updateCardView(ctx, card, (await feedbackCardView(ctx, card.refId)).view, []);
    return { ok: true, message: 'New feedback for this destination will now create issues automatically. Revoke it in settings.' };
  }
  if (parsed.action === 'auto_post' && card.kind === 'shipped_reply') {
    await updateSettings(ctx, ws.id, { autoPostShipped: true });
    await audit(ctx, ws.id, by, 'grant.auto_post.on');
    return { ok: true, message: '"It shipped" replies will now post automatically. Turn it off in settings.' };
  }

  if (parsed.action === 'undo') return undoDecision(ctx, card.id);

  if (card.status !== 'open') {
    // Only Discord shows a mention in a plain reply, and only of a Discord id.
    const mention = community.platform === 'discord' && /^\d{17,20}$/.test(card.decidedBy ?? '');
    return { ok: false, message: `Already handled${mention ? ` by <@${card.decidedBy}>` : ''}.` };
  }

  switch (card.kind) {
    case 'escalation': {
      // Save is for an old question, or one already answered elsewhere: the bot learns it, the thread stays quiet.
      if (parsed.action === 'answer' || parsed.action === 'save') {
        const text = fields.text?.trim();
        if (!text) return { ok: false, message: 'The answer was empty.' };
        const post = parsed.action === 'answer';
        if (!(await answerEscalation(ctx, card.refId, text, by, card.id, { post }))) return { ok: false, message: 'Already handled.' };
        return { ok: true, message: post ? 'Posted your answer in the thread. The bot will use it next time.' : 'Saved. Nothing was posted; the bot will use it next time.' };
      }
      if (parsed.action === 'dismiss') {
        if (!(await decideCard(ctx, card.id, 'dismissed', by))) return { ok: false, message: 'Already handled.' };
        // Copies of the question share this card, so they're ignored with it.
        await ctx.db.escalation.updateMany({ where: { workspaceId: card.workspaceId, OR: [{ id: card.refId }, { cardId: card.id, status: 'open' }] }, data: { status: 'dismissed' } });
        await updateCardView(ctx, card, { title: 'Ignored', description: 'No answer posted.', fields: [] }, UNDO);
        return { ok: true, message: 'Ignored. Nothing was posted.', undoable: true };
      }
      break;
    }
    case 'new_feedback': {
      const itemId = card.refId;
      if (parsed.action === 'skip') {
        if (!(await decideCard(ctx, card.id, 'skipped', by))) return { ok: false, message: 'Already handled.' };
        await ctx.db.feedbackItem.updateMany({ where: { id: itemId, status: { in: ['pending_approval', 'tracked'] } }, data: { status: 'skipped' } });
        const { view } = await feedbackCardView(ctx, itemId);
        await updateCardView(ctx, card, { ...view, title: `Skipped · ${view.title}` }, UNDO);
        await audit(ctx, ws.id, by, 'item.skipped', itemId);
        return { ok: true, message: 'Skipped. Later reports of the same thing will be attached quietly.', undoable: true };
      }
      if (parsed.action === 'done') {
        if (!fields.outcome?.trim()) return { ok: false, message: 'Say what was done: it goes to everyone who asked.' };
        if (fields.outcome.trim().length > limits.shippedReplyMaxChars) return { ok: false, message: `Keep it under ${limits.shippedReplyMaxChars} characters: it's sent as written.` };
        if (!(await decideCard(ctx, card.id, 'done', by))) return { ok: false, message: 'Already handled.' };
        if (!(await markDone(ctx, itemId, fields.outcome, by))) return { ok: false, message: 'Already handled.' };
        await updateCardView(ctx, card, { title: `✅ Done · ${(await feedbackCardView(ctx, itemId)).view.title}`, description: fields.outcome.trim(), fields: [] });
        return { ok: true, message: settingsOf(ws).autoPostShipped ? 'Done. Telling everyone who asked.' : 'Done. The replies wait for your OK in the Inbox.' };
      }
      if (parsed.action === 'decline') {
        if ((fields.reason ?? '').trim().length > limits.declineReasonMaxChars) return { ok: false, message: `Keep the reason under ${limits.declineReasonMaxChars} characters: it's sent as written.` };
        if (!(await decideCard(ctx, card.id, 'declined', by))) return { ok: false, message: 'Already handled.' };
        if (!(await declineItem(ctx, itemId, fields.reason ?? '', by))) return { ok: false, message: 'Already handled.' };
        await updateCardView(ctx, card, { title: `Declined · ${(await feedbackCardView(ctx, itemId)).view.title}`, description: fields.reason?.trim() || 'Nobody was told.', fields: [] });
        if (!fields.reason?.trim()) return { ok: true, message: 'Declined. Nobody was told.' };
        return { ok: true, message: settingsOf(ws).autoPostShipped ? 'Declined. Telling everyone who asked.' : 'Declined. The reply waits for your OK in the Inbox.' };
      }
      if (parsed.action === 'create' || parsed.action === 'edit_create' || parsed.action === 'link') {
        if (!(await defaultConnection(ctx, ws.id))) return { ok: false, message: 'Connect an issue tracker in the dashboard first.' };
        if (parsed.action === 'edit_create' && !fields.title?.trim()) return { ok: false, message: 'The issue title was empty.' };
        if (parsed.action === 'link' && !fields.ref?.trim()) return { ok: false, message: 'Paste the issue URL or ID.' };
        if (!(await decideCard(ctx, card.id, parsed.action, by))) return { ok: false, message: 'Already handled.' };
        try {
          const linked =
            parsed.action === 'link'
              ? await linkExistingIssue(ctx, itemId, fields.ref ?? '', by)
              : await createIssueForItem(ctx, itemId, { by, title: parsed.action === 'edit_create' ? fields.title.trim() : undefined, extraBody: parsed.action === 'edit_create' ? fields.body : undefined });
          if (!linked) {
            await reopenCard(ctx, card.id);
            return { ok: false, message: parsed.action === 'link' ? "Couldn't find that issue." : "Couldn't create the issue." };
          }
          await showIssueOnCard(ctx, itemId, linked, by);
          return { ok: true, message: `${parsed.action === 'link' ? 'Linked' : 'Created'} ${linked.identifier}.`, url: linked.url };
        } catch (err) {
          await reopenCard(ctx, card.id);
          await updateCardView(ctx, card, (await feedbackCardView(ctx, itemId)).view, await feedbackActions(ctx, ws.id));
          return { ok: false, message: `The tracker returned an error: ${quote(err instanceof Error ? err.message : String(err), 200)}` };
        }
      }
      break;
    }
    case 'done_suggestion': {
      const itemId = card.refId.split(':')[1] ?? '';
      const title = ((card.view ?? {}) as { title?: string }).title ?? '';
      if (parsed.action === 'done') {
        if (!fields.outcome?.trim()) return { ok: false, message: 'Say what was done: it goes to everyone who asked.' };
        if (fields.outcome.trim().length > limits.shippedReplyMaxChars) return { ok: false, message: `Keep it under ${limits.shippedReplyMaxChars} characters: it's sent as written.` };
        if (!(await decideCard(ctx, card.id, 'done', by))) return { ok: false, message: 'Already handled.' };
        if (!(await markDone(ctx, itemId, fields.outcome, by))) return { ok: false, message: 'That item is already done or closed.' };
        await updateCardView(ctx, card, { title: `✅ Done · ${title.replace(/^Is (#\d+) done\? /, '$1 ')}`, description: fields.outcome.trim(), fields: [] });
        return { ok: true, message: settingsOf(ws).autoPostShipped ? 'Done. Telling everyone who asked.' : 'Done. The replies wait for your OK in the Inbox.' };
      }
      if (parsed.action === 'not_this') {
        if (!(await decideCard(ctx, card.id, 'dismissed', by))) return { ok: false, message: 'Already handled.' };
        await updateCardView(ctx, card, { title: `Not this one · ${title}`, description: 'Nothing was posted.', fields: [] });
        return { ok: true, message: 'OK. Nothing was posted.' };
      }
      break;
    }
    case 'merge_suggestion': {
      if (parsed.action === 'merge' || parsed.action === 'separate') {
        if (!(await decideCard(ctx, card.id, parsed.action, by))) return { ok: false, message: 'Already handled.' };
        if (parsed.action === 'merge') {
          await mergeSuggestion(ctx, card.refId);
          await updateCardView(ctx, card, { title: '✅ Merged', description: 'Attached as another report.', fields: [] });
          return { ok: true, message: 'Merged.' };
        }
        const item = await separateSuggestion(ctx, card.refId);
        await updateCardView(ctx, card, { title: 'Kept separate', description: `Created #${item.number}.`, fields: [] });
        return { ok: true, message: `Created #${item.number}.` };
      }
      break;
    }
    case 'shipped_reply': {
      if (parsed.action === 'post' || parsed.action === 'edit') {
        if (parsed.action === 'edit' && !fields.text?.trim()) return { ok: false, message: 'The reply was empty.' };
        if (!(await decideCard(ctx, card.id, parsed.action, by))) return { ok: false, message: 'Already handled.' };
        const done = await approveNotice(ctx, card.refId, by, parsed.action === 'edit' ? fields.text : undefined);
        return done ? { ok: true, message: 'Posting now.' } : { ok: false, message: 'Already handled.' };
      }
      if (parsed.action === 'skip') {
        if (!(await decideCard(ctx, card.id, 'skipped', by))) return { ok: false, message: 'Already handled.' };
        await skipNotice(ctx, card.refId, by);
        await updateCardView(ctx, card, { title: 'Skipped', description: 'No reply posted in this thread.', fields: [] });
        return { ok: true, message: 'Skipped.' };
      }
      break;
    }
    case 'live_check': {
      if (parsed.action !== 'live' && parsed.action !== 'later') break;
      const message = await answerLiveCheck(ctx, card.id, card.refId.split(':')[0], parsed.action === 'live', by);
      return message ? { ok: true, message } : { ok: false, message: 'Already handled.' };
    }
    case 'plan_notice':
    case 'budget_notice':
    case 'setup_notice':
      if (parsed.action === 'dismiss') return dismissNotice(ctx, card, by);
      break;
    case 'chat_action':
      return runChatAction(ctx, card, parsed.action, by);
    case 'memory_conflict':
    case 'memory_review':
      return handleMemoryCheck(ctx, card, parsed.action, fields, by);
    default:
      break;
  }
  return { ok: false, message: 'That action is not available on this card.' };
}

/**
 * A notice (the plan, the daily budget, unfinished setup) leaves the Inbox once someone has read it. The dashboard
 * calls this directly for a workspace with no community yet, where there's no chat to click in.
 */
export async function dismissNotice(ctx: Ctx, card: ApprovalCard, by: string): Promise<InteractionResult> {
  if (card.kind !== 'plan_notice' && card.kind !== 'budget_notice' && card.kind !== 'setup_notice') return { ok: false, message: 'That action is not available on this card.' };
  if (!(await decideCard(ctx, card.id, 'dismissed', by))) return { ok: false, message: 'Already handled.' };
  const view = storedOpenCard(card)?.view;
  if (view) await updateCardView(ctx, card, { ...view, title: `Dismissed · ${view.title}` }, UNDO).catch(() => {});
  return { ok: true, message: 'Dismissed.', undoable: true };
}

/** Takes back a Skip or an Ignore: the card opens again as it was, in the chat and the inbox. */
async function undoDecision(ctx: Ctx, cardId: string): Promise<InteractionResult> {
  const card = await ctx.db.approvalCard.findUniqueOrThrow({ where: { id: cardId } });
  const open = storedOpenCard(card);
  if (!open || card.status !== 'done' || !['skipped', 'dismissed'].includes(card.decision ?? '')) return { ok: false, message: 'Nothing to undo.' };
  // Declined or marked done since it was skipped: reopening the card would bring back a closed item.
  if (card.kind === 'new_feedback' && (await ctx.db.feedbackItem.findUnique({ where: { id: card.refId }, select: { status: true } }))?.status !== 'skipped') {
    return { ok: false, message: 'Nothing to undo: it was declined or marked done since.' };
  }
  const reopened = await ctx.db.approvalCard.updateMany({ where: { id: card.id, status: 'done', decision: card.decision }, data: { status: 'open', decision: null, decidedBy: null, decidedAt: null } });
  if (reopened.count !== 1) return { ok: false, message: 'Nothing to undo.' };
  if (card.kind === 'new_feedback') await ctx.db.feedbackItem.updateMany({ where: { id: card.refId, status: 'skipped' }, data: { status: 'pending_approval' } });
  if (card.kind === 'escalation') await ctx.db.escalation.updateMany({ where: { workspaceId: card.workspaceId, OR: [{ id: card.refId }, { cardId: card.id }], status: 'dismissed' }, data: { status: 'open' } });
  await updateCardView(ctx, card, open.view, open.actions);
  return { ok: true, message: 'Undone. The card is open again.' };
}
