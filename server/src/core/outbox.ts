import { createHash } from 'node:crypto';
import { limits } from '../config/limits';
import { logger } from '../config/logger';
import type { OutboundMessage, Prisma } from '../generated/prisma/client';
import { PlatformError, type CardButton, type CardView, type CommunityPlatform } from '../ports';
import { track } from './analytics';
import { platformOf } from './community';
import type { Ctx } from './context';
import { getWorkspace } from './workspace';

/**
 * The outbox is the only path to a post on any platform (rule 2). A row is keyed by an
 * idempotency key, so queueing the same post twice is a no-op. On Discord the sender passes a
 * nonce derived from that key so Discord itself drops a resend. Telegram has no nonce, so a post
 * whose send was cut off is marked `unknown` and never sent again.
 */

export interface OutboundInput {
  workspaceId: string;
  /** The community the post goes to. */
  communityId: string;
  key: string;
  purpose: string;
  channelId: string;
  threadId?: string | null;
  replyToMessageId?: string | null;
  /** When set with replyToMessageId and no threadId: start a thread on that message and post inside it. */
  createThreadName?: string | null;
  content: string;
  embeds?: CardView[];
  buttons?: CardButton[];
  allowedUserIds?: string[];
}

const MASS_MENTION = /@(everyone|here)/gi;
const ROLE_MENTION = /<@&\d+>/g;

/** Neutralises mass and role mentions. */
export function neutralizeMentions(text: string): string {
  return text.replace(MASS_MENTION, '@​$1').replace(ROLE_MENTION, '@role');
}

/** Neutralises mass and role mentions and keeps within the platform's length limit. */
export function sanitizeContent(text: string, maxChars: number): string {
  const cleaned = neutralizeMentions(text);
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}

export function nonceFor(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 25);
}

export async function queueOutbound(ctx: Ctx, input: OutboundInput): Promise<OutboundMessage> {
  const existing = await ctx.db.outboundMessage.findUnique({ where: { idempotencyKey: input.key } });
  if (existing) return existing;
  try {
    const row = await ctx.db.outboundMessage.create({
      data: {
        workspaceId: input.workspaceId,
        communityId: input.communityId,
        idempotencyKey: input.key,
        purpose: input.purpose,
        channelId: input.channelId,
        threadId: input.threadId ?? null,
        replyToMessageId: input.replyToMessageId ?? null,
        createThreadName: input.createThreadName ?? null,
        // Trimmed to the platform's limit when it's sent.
        content: neutralizeMentions(input.content),
        embeds: (input.embeds ?? []) as unknown as Prisma.InputJsonValue,
        components: (input.buttons ?? []) as unknown as Prisma.InputJsonValue,
        allowedUserIds: input.allowedUserIds ?? [],
        createdAt: ctx.clock.now(),
      },
    });
    await ctx.queue.enqueue('outbox.send', { outboundId: row.id }, { jobId: `outbox:${row.id}` });
    return row;
  } catch (err) {
    // Unique violation from a concurrent queue of the same key: the other row wins.
    const again = await ctx.db.outboundMessage.findUnique({ where: { idempotencyKey: input.key } });
    if (again) return again;
    throw err;
  }
}

/**
 * An acknowledgement given as a reaction on the member's message instead of a reply. `content`
 * holds the reply, which goes out instead when the bot can't react there (no permission, or a
 * Slack install from before the reactions scope).
 */
export const REACTION = 'feedback_react';
/** "Seen, the team has it." */
export const ACK_REACTION = '👀';

/** A force-reply prompt in a founder's private chat: their reply fills a card's form (Telegram). */
export const FORM_PROMPT = 'form_prompt';

/** Hook used by the crash-injection tests: throws after the platform accepted the post. */
export const outboxTestHooks: { afterPlatformSend?: (row: OutboundMessage) => void } = {};

export async function sendOutbound(ctx: Ctx, outboundId: string): Promise<OutboundMessage | null> {
  const row = await ctx.db.outboundMessage.findUnique({ where: { id: outboundId } });
  if (!row || row.status === 'sent' || row.status === 'dead' || row.status === 'unknown') return row;
  const ws = await getWorkspace(ctx, row.workspaceId);
  if (ws.status !== 'active') return row;
  const { community, platform } = await platformOf(ctx, row.communityId);
  if (community.status !== 'active' || community.workspaceId !== ws.id) return row;
  const nonce = nonceFor(row.idempotencyKey);
  // A reaction is never posted twice, so only a row that hasn't fallen back to text tries it.
  if (row.purpose === REACTION && row.replyToMessageId && row.attempts === 0) {
    const reacted = await reactInstead(ctx, row, row.replyToMessageId, platform);
    if (reacted) return reacted;
  }

  // Resolve where the message goes.
  let targetChannelId = row.threadId ?? row.channelId;
  let replyTo = row.replyToMessageId;
  let content = row.content;
  if (!row.threadId && row.createThreadName && row.replyToMessageId && platform.capabilities.threads) {
    try {
      targetChannelId = await platform.startThread(row.channelId, row.replyToMessageId, row.createThreadName);
      replyTo = null;
    } catch (err) {
      if (!(err instanceof PlatformError) || (err.code !== 'unknown_message' && err.code !== 'missing_access')) throw err;
      // The question was deleted or threads are not allowed: answer in the channel instead.
      targetChannelId = row.channelId;
    }
  }
  const channel = await platform.getChannel(targetChannelId);
  if (!channel) return markDead(ctx, row, 'channel no longer exists');
  if (channel.locked && channel.parentId) {
    content = `${content}\n\n(re: ${platform.messageUrl(targetChannelId, targetChannelId)})`;
    targetChannelId = channel.parentId;
    replyTo = null;
  }

  // A previous attempt was cut off mid-send. Without a way to look it up, sending again could post twice.
  if (row.status === 'sending' && platform.capabilities.sendRecovery === 'none') return markUnknown(ctx, row);
  // A previous attempt may have reached the platform before the process died.
  if (row.status === 'sending' || row.attempts > 0) {
    const found = await platform.findRecentByNonce(targetChannelId, nonce);
    if (found) return markSent(ctx, row, found.messageId, targetChannelId);
  }

  const claimed = await ctx.db.outboundMessage.updateMany({
    where: { id: row.id, version: row.version, status: { in: ['pending', 'failed', 'sending'] } },
    data: { status: 'sending', attempts: { increment: 1 }, version: { increment: 1 } },
  });
  if (claimed.count === 0) return ctx.db.outboundMessage.findUnique({ where: { id: row.id } });

  try {
    const result = await platform.send({
      channelId: targetChannelId,
      content: sanitizeContent(content, platform.capabilities.maxChars),
      replyToMessageId: replyTo,
      allowedUserIds: row.allowedUserIds,
      nonce,
      embeds: row.embeds as unknown as CardView[],
      buttons: row.components as unknown as CardButton[],
      forceReply: row.purpose === FORM_PROMPT,
    });
    outboxTestHooks.afterPlatformSend?.(row);
    // Where it landed: Slack puts a reply in the message's thread.
    return markSent(ctx, row, result.messageId, result.channelId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof PlatformError && (err.code === 'unknown_channel' || err.code === 'missing_access')) return markDead(ctx, row, message);
    // Only a refusal from the platform proves nothing was posted; anything else may have gone through.
    const refused = err instanceof PlatformError && err.code !== 'unconfirmed';
    if (platform.capabilities.sendRecovery === 'none' && !refused) return markUnknown(ctx, row);
    // The platform asked us to wait: try again then, without counting it as a failed attempt.
    if (err instanceof PlatformError && err.code === 'rate_limited' && err.retryAfterMs !== undefined) {
      const waiting = await ctx.db.outboundMessage.update({ where: { id: row.id }, data: { status: 'failed', attempts: row.attempts, lastError: message } });
      await ctx.queue.enqueue('outbox.send', { outboundId: row.id }, { delayMs: err.retryAfterMs, jobId: `outbox:${row.id}:wait${waiting.version}` });
      return waiting;
    }
    const attempts = row.attempts + 1;
    if (attempts >= limits.outboxMaxAttempts) return markDead(ctx, row, message);
    await ctx.db.outboundMessage.update({ where: { id: row.id }, data: { status: 'failed', lastError: message } });
    throw err;
  }
}

/** The reaction, or null when the platform refused it and the reply should go out instead. */
async function reactInstead(ctx: Ctx, row: OutboundMessage, messageId: string, platform: CommunityPlatform): Promise<OutboundMessage | null> {
  try {
    await platform.react(row.threadId ?? row.channelId, messageId, ACK_REACTION);
  } catch (err) {
    // The member deleted the message: nothing to acknowledge, and nothing for the team to look at.
    if (err instanceof PlatformError && err.code === 'unknown_message') return ctx.db.outboundMessage.update({ where: { id: row.id }, data: { status: 'dead', lastError: 'the message was deleted' } });
    logger.info({ outboundId: row.id, err: err instanceof Error ? err.message : String(err) }, 'reaction refused; sending the acknowledgement as text');
    return null;
  }
  return ctx.db.outboundMessage.update({ where: { id: row.id }, data: { status: 'sent', sentAt: ctx.clock.now(), lastError: null } });
}

/** One event per post, whatever happens to it: the row's id makes a retry send the same one. */
const actorOf = (row: OutboundMessage) => ({ workspaceId: row.workspaceId, communityId: row.communityId, key: row.id });

/** A post that didn't arrive, or that nobody can confirm: never counted as delivered. */
function trackUndelivered(ctx: Ctx, row: OutboundMessage, status: 'dead' | 'unknown'): void {
  if (row.purpose === 'answer') track(ctx, 'answer_delivery_failed', { ...actorOf(row), props: { status } });
  if (row.purpose === 'shipped') track(ctx, 'shipped_notice_failed', { ...actorOf(row), props: { status } });
}

async function markSent(ctx: Ctx, row: OutboundMessage, messageId: string, channelId: string): Promise<OutboundMessage> {
  const sent = await ctx.db.outboundMessage.update({
    where: { id: row.id },
    data: { status: 'sent', platformMessageId: messageId, sentThreadId: channelId, sentAt: ctx.clock.now(), lastError: null },
  });
  await ctx.queue.enqueue('outbox.sent', { outboundId: row.id });
  const waited = (sent.sentAt ?? ctx.clock.now()).getTime() - row.createdAt.getTime();
  if (row.purpose === 'answer') track(ctx, 'answer_delivered', { ...actorOf(row), props: { latency_ms: waited } });
  if (row.purpose === 'shipped') track(ctx, 'shipped_notice_delivered', actorOf(row));
  return sent;
}

/** The send was cut off and the platform can't say whether it arrived: an inbox card asks the team to look. */
async function markUnknown(ctx: Ctx, row: OutboundMessage): Promise<OutboundMessage> {
  logger.warn({ outboundId: row.id }, 'outbound message unconfirmed; not sending again');
  const unknown = await ctx.db.outboundMessage.update({ where: { id: row.id }, data: { status: 'unknown', lastError: 'The send was cut off before the platform confirmed it' } });
  await ctx.queue.enqueue('outbox.unknown', { outboundId: row.id });
  trackUndelivered(ctx, row, 'unknown');
  return unknown;
}

async function markDead(ctx: Ctx, row: OutboundMessage, reason: string): Promise<OutboundMessage> {
  logger.warn({ outboundId: row.id, reason }, 'outbound message dead');
  const dead = await ctx.db.outboundMessage.update({ where: { id: row.id }, data: { status: 'dead', lastError: reason } });
  await ctx.queue.enqueue('outbox.dead', { outboundId: row.id });
  trackUndelivered(ctx, row, 'dead');
  return dead;
}
