import { createHmac, timingSafeEqual } from 'node:crypto';
import { logger } from '../../config/logger';
import { handleCardAction, MODAL_ACTIONS, modalPrefill, parseCustomId } from '../../core/actions';
import { onReaction } from '../../core/answer';
import { COMMANDS, handleCommand } from '../../core/commands';
import { botIn, communityByExternal, managerRule } from '../../core/community';
import type { Ctx } from '../../core/context';
import { onMessage, onMessageEdited } from '../../core/intake';
import { getWorkspace, memberOf, memberRoles, onCommunityLeft } from '../../core/workspace';
import type { Community } from '../../generated/prisma/client';
import type { SlackMessageEvent } from './api';
import { messageKey } from './ids';
import { toPlatformMessage, mrkdwnToMarkdown } from './normalize';
import { SlackCommunity } from './platform';
import { renderText } from './render';

/**
 * Everything Slack sends the app, routed to core. The API's hook routes check the signature and
 * hand events, commands and card actions to the queue (`slack.event`, `slack.command`,
 * `slack.action`), since Slack wants an answer within 3 seconds. Opening a modal can't wait: its
 * trigger expires after 3 seconds, so `handleInteraction` opens it before replying.
 *
 * Replies here (command answers, button results) answer one person's own action, through the
 * `response_url` Slack gave with it or as an ephemeral message, like Discord's interaction
 * replies. Posts to the community go through the outbox.
 */

const PLATFORM = 'slack';
const plain = (text: string) => renderText(text, { allowedUserIds: [], names: new Map() });

/** Slack's request signature (v0): HMAC-SHA256 of `v0:<timestamp>:<body>`, and the timestamp within 5 minutes. */
export function verifySlackSignature(signingSecret: string, headers: { timestamp?: string; signature?: string }, rawBody: string, nowMs: number): boolean {
  const ts = Number(headers.timestamp);
  if (!headers.signature || !Number.isFinite(ts) || Math.abs(nowMs / 1_000 - ts) > 300) return false;
  const expected = `v0=${createHmac('sha256', signingSecret).update(`v0:${headers.timestamp}:${rawBody}`).digest('hex')}`;
  const given = Buffer.from(headers.signature);
  return given.length === expected.length && timingSafeEqual(given, Buffer.from(expected));
}

/** The bot in an active Slack workspace, with the raw client for replies that answer one person. */
async function slackIn(ctx: Ctx, teamId: string): Promise<{ community: Community; slack: SlackCommunity } | null> {
  const community = await communityByExternal(ctx, PLATFORM, teamId);
  if (community?.status !== 'active') return null;
  const slack = botIn(ctx, community);
  return slack instanceof SlackCommunity ? { community, slack } : null;
}

export interface SlackEventEnvelope {
  type: string;
  team_id?: string;
  event_id?: string;
  event?: Record<string, unknown> & { type: string };
}

/** Thumbs up and down in Slack's names, with any skin tone. */
function reactionEmoji(name: string): string | null {
  const base = name.split('::')[0];
  if (base === '+1' || base === 'thumbsup') return '👍';
  if (base === '-1' || base === 'thumbsdown') return '👎';
  return null;
}

/** One event from the Events API (job `slack.event`). Slack retries; every path is safe to run twice. */
export async function handleSlackEvent(ctx: Ctx, body: SlackEventEnvelope): Promise<void> {
  const event = body.event;
  if (body.type !== 'event_callback' || !event || !body.team_id) return;
  if (event.type === 'app_uninstalled') return onCommunityLeft(ctx, PLATFORM, body.team_id);
  if (event.type === 'tokens_revoked') {
    const bots = (event.tokens as { bot?: string[] } | undefined)?.bot ?? [];
    if (bots.length) await ctx.db.community.updateMany({ where: { platform: PLATFORM, externalId: body.team_id, status: 'active' }, data: { status: 'reconnect_needed' } });
    return;
  }
  const found = await slackIn(ctx, body.team_id);
  if (!found) return;
  const { community, slack } = found;

  if (event.type === 'reaction_added' || event.type === 'reaction_removed') {
    const item = event.item as { type?: string; channel?: string; ts?: string } | undefined;
    const emoji = reactionEmoji(String(event.reaction ?? ''));
    if (item?.type === 'message' && item.channel && item.ts && emoji) await onReaction(ctx, community.id, messageKey(item.channel, item.ts), emoji, event.type === 'reaction_added' ? 1 : -1);
    return;
  }
  if (event.type !== 'message') return;
  const e = event as unknown as SlackMessageEvent;
  if (e.subtype === 'message_changed' && e.message) {
    await onMessageEdited(ctx, community, messageKey(e.channel, e.message.ts), mrkdwnToMarkdown(e.message.text ?? ''));
    return;
  }
  if (e.subtype === 'message_deleted' && e.deleted_ts) {
    await ctx.db.communityMessage.updateMany({ where: { workspaceId: community.workspaceId, communityId: community.id, platformMessageId: messageKey(e.channel, e.deleted_ts) }, data: { deletedAt: ctx.clock.now() } });
    return;
  }
  if (!e.user || e.bot_id || e.user === slack.botUserId) return;
  const author = await memberOf(ctx, community, e.user).catch(() => null);
  const msg = toPlatformMessage(e, slack.botUserId, author?.displayName ?? 'someone');
  if (msg) await onMessage(ctx, community, msg);
}

export interface SlackCommandPayload {
  team_id: string;
  user_id: string;
  command: string;
  text?: string;
  response_url: string;
}

/** A slash command (job `slack.command`). The answer goes back only to the person who ran it. */
export async function handleSlackCommand(ctx: Ctx, p: SlackCommandPayload): Promise<void> {
  const found = await slackIn(ctx, p.team_id);
  if (!found) return;
  const name = p.command.replace(/^\//, '');
  const spec = COMMANDS.find((c) => c.name === name);
  let reply = 'Unknown command.';
  if (spec) {
    const options: Record<string, string | number | undefined> = {};
    const option = spec.options[0];
    const text = (p.text ?? '').trim();
    if (option) options[option.name] = option.type === 4 ? Number(text.replace(/^#/, '')) : mrkdwnToMarkdown(text);
    reply = await handleCommand(ctx, { communityId: found.community.id, userId: p.user_id, name, options });
  }
  await answer(found.slack, () => found.slack.api.respond(p.response_url, { text: plain(reply) }));
}

/**
 * Sends a reply to one person. A failure is logged, not thrown: a retried job would run the
 * command or action again, and `/cm-optout` run twice undoes itself.
 */
async function answer(slack: SlackCommunity, send: () => Promise<void>): Promise<void> {
  await send().catch((err) => logger.warn({ err: String(err), bot: slack.botUserId }, 'slack reply failed'));
}

export interface SlackActionJob {
  teamId: string;
  userId: string;
  customId: string;
  fields?: Record<string, string>;
  /** Where to answer: the click's `response_url`, or else an ephemeral message in this channel. */
  responseUrl?: string;
  channel?: string;
}

/** A card button or a submitted modal (job `slack.action`). */
export async function handleSlackAction(ctx: Ctx, job: SlackActionJob): Promise<void> {
  const found = await slackIn(ctx, job.teamId);
  if (!found) return;
  const result = await handleCardAction(ctx, { communityId: found.community.id, userId: job.userId, customId: job.customId, fields: job.fields });
  // Replies can quote stored text (a fact, an issue title), so they're escaped like any post (rule 3).
  const text = plain(result.url ? `${result.message} [Open](${result.url})` : result.message);
  const { responseUrl, channel } = job;
  if (responseUrl) await answer(found.slack, () => found.slack.api.respond(responseUrl, { text }));
  else if (channel) await answer(found.slack, () => found.slack.api.postEphemeral(channel, job.userId, text));
}

interface BlockActionsPayload {
  type: 'block_actions';
  team?: { id: string };
  user: { id: string; team_id?: string };
  trigger_id: string;
  response_url?: string;
  channel?: { id: string };
  actions?: { action_id: string; value?: string }[];
}

interface ViewSubmissionPayload {
  type: 'view_submission';
  team?: { id: string };
  user: { id: string; team_id?: string };
  view: { callback_id: string; private_metadata?: string; state?: { values?: Record<string, Record<string, { value?: string | null }>> } };
}

export type SlackInteraction = BlockActionsPayload | ViewSubmissionPayload | { type: string; team?: { id: string }; user?: { id: string; team_id?: string } };

/** A card action's form as a Slack modal. The callback id carries the card and action. */
export function modalView(customId: string, form: (typeof MODAL_ACTIONS)[string], prefill: Record<string, string>, channel: string | undefined): Record<string, unknown> {
  return {
    type: 'modal',
    callback_id: customId,
    private_metadata: JSON.stringify({ channel }),
    title: { type: 'plain_text', text: form.title.slice(0, 24) },
    submit: { type: 'plain_text', text: 'Submit' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: form.inputs.map((input) => ({
      type: 'input',
      block_id: input.id,
      optional: Boolean(input.optional),
      label: { type: 'plain_text', text: input.label.slice(0, 2_000) },
      element: { type: 'plain_text_input', action_id: input.id, multiline: input.long, ...(prefill[input.id] ? { initial_value: prefill[input.id].slice(0, 3_000) } : {}) },
    })),
  };
}

/**
 * A button click or modal submission, answered within Slack's 3 seconds. Returns the HTTP reply's
 * body: nothing, or a modal's validation errors. Slow work goes to the queue.
 */
export async function handleInteraction(ctx: Ctx, payload: SlackInteraction): Promise<Record<string, unknown> | null> {
  const teamId = payload.team?.id ?? payload.user?.team_id;
  if (!teamId || !payload.user) return null;

  if (payload.type === 'block_actions') {
    const p = payload as BlockActionsPayload;
    const action = p.actions?.[0];
    if (!action || action.action_id.startsWith('link:')) return null;
    const parsed = parseCustomId(action.action_id);
    const form = parsed ? MODAL_ACTIONS[parsed.action] : undefined;
    if (!parsed || !form) {
      await ctx.queue.enqueue('slack.action', { teamId, userId: p.user.id, customId: action.action_id, responseUrl: p.response_url } satisfies SlackActionJob);
      return null;
    }
    const found = await slackIn(ctx, teamId);
    if (!found) return null;
    // Only someone who may act on the card sees its draft text.
    const roles = await memberRoles(ctx, await getWorkspace(ctx, found.community.workspaceId), found.community, p.user.id);
    if (!roles.manager) {
      if (p.response_url) void found.slack.api.respond(p.response_url, { text: plain(managerRule(PLATFORM)) }).catch(() => undefined);
      return null;
    }
    const prefill: Record<string, string> = {};
    for (const input of form.inputs) if (input.prefill) prefill[input.id] = await modalPrefill(ctx, found.community.workspaceId, parsed.cardId, input.prefill);
    await found.slack.api.openView(p.trigger_id, modalView(action.action_id, form, prefill, p.channel?.id));
    return null;
  }

  if (payload.type === 'view_submission') {
    const p = payload as ViewSubmissionPayload;
    const parsed = parseCustomId(p.view.callback_id);
    const form = parsed ? MODAL_ACTIONS[parsed.action] : undefined;
    if (!form) return null;
    const fields: Record<string, string> = {};
    for (const input of form.inputs) fields[input.id] = (p.view.state?.values?.[input.id]?.[input.id]?.value ?? '').trim();
    // Slack sends an optional input left empty as `value: null`; only a required one is missing.
    const missing = form.inputs.find((i) => !i.optional && !fields[i.id]);
    if (missing) return { response_action: 'errors', errors: { [missing.id]: 'Fill this in, please.' } };
    let channel: string | undefined;
    try {
      channel = (JSON.parse(p.view.private_metadata ?? '{}') as { channel?: string }).channel;
    } catch {
      channel = undefined;
    }
    await ctx.queue.enqueue('slack.action', { teamId, userId: p.user.id, customId: p.view.callback_id, fields, channel } satisfies SlackActionJob);
    return null;
  }
  logger.debug({ type: payload.type }, 'slack interaction ignored');
  return null;
}
