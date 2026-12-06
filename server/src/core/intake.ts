import { brand } from '../config/brand';
import { env } from '../config/env';
import { limits } from '../config/limits';
import { logger } from '../config/logger';
import type { Community, CommunityMessage, Prisma } from '../generated/prisma/client';
import type { CommunityPlatform, PlatformMessage } from '../ports';
import { hasUnreadAttachments, keptAttachments, messageText, readAttachments, triageText } from './attachments';
import { withinDailyBudget, withinImportBudget } from './budget';
import { liveForNewMessage } from './billing';
import { clarifiedRecently, isAcknowledgement } from './answer';
import { readConversation } from './conversation';
import { isMeToo, quietRemark, replyTarget } from './feedback';
import { queueOutbound } from './outbox';
import type { Ctx } from './context';
import { forType } from './communityTypes';
import { classifySchema, CLASSIFY_SYSTEM, forPlatform, untrusted, type Classification } from './prompts';
import { areaOfChannel } from './areas';
import { botIn, getCommunity, platformLabel } from './community';
import { retrieve } from './retrieval';
import { communityTypeOf, getWorkspace, memberRoles, settingsOf } from './workspace';
import { namesWalletSecret, removeWalletSecret, WALLET_SECRET_WARNING } from './walletSecrets';
import { inMembersLanguage } from './localize';
import { onTeamChatMessage } from './teamChat';

/** Parent channel of a message: the thread's parent when it lives in a thread or forum post. */
export async function resolveLocation(platform: CommunityPlatform, msg: PlatformMessage): Promise<{ channelId: string; threadId: string | null }> {
  if (!msg.threadId) return { channelId: msg.channelId, threadId: null };
  const thread = await platform.getChannel(msg.threadId);
  return { channelId: thread?.parentId ?? msg.channelId, threadId: msg.threadId };
}

/**
 * Gateway entry point. Validates scope, stores the message and queues
 * classification. Returns null when the message is out of scope.
 */
export async function onMessage(ctx: Ctx, community: Community, msg: PlatformMessage, opts: { imported?: boolean } = {}): Promise<CommunityMessage | null> {
  const platform = botIn(ctx, community);
  if (msg.authorIsBot || msg.authorId === platform.botUserId) return null;
  if (community.status !== 'active') return null;
  const ws = await getWorkspace(ctx, community.workspaceId);
  if (ws.status !== 'active') return null;
  const settings = settingsOf(ws);
  const { channelId, threadId } = await resolveLocation(platform, msg);

  const looked = await memberRoles(ctx, ws, community, msg.authorId);
  const roles = msg.authorRole === 'team' ? { ...looked, team: true } : looked;

  // What the team types in the approval channel is a chat with the bot (core/teamChat.ts): it answers,
  // and saves a fact only when told one. With TEAM_CHAT=off it learns silently, as before.
  if (community.approvalChannelId && channelId === community.approvalChannelId) {
    if (roles.team && !opts.imported && msg.content.trim().length > 0) {
      if (env.TEAM_CHAT !== 'off') await onTeamChatMessage(ctx, community, msg, channelId, threadId);
      else await ctx.queue.enqueue('memory.facts', {
        workspaceId: ws.id,
        text: msg.content,
        sourceUrl: platform.messageUrl(msg.channelId, msg.id),
        by: msg.authorId,
        direct: false,
      });
    }
    return null;
  }

  // A reply to one of the bot's messages is talking to it, like an @mention, and so is the answer to its "which platform?".
  const addressed =
    msg.mentionsBot ||
    (await repliesToBot(ctx, ws.id, msg.referenceMessageId)) ||
    (!opts.imported && (await clarifiedRecently(ctx, { workspaceId: ws.id, authorId: msg.authorId, channelId, threadId, postedAt: msg.postedAt }, { unanswered: true })));
  const inScope = settings.readChannelIds.includes(channelId) || addressed;
  if (!inScope) return null;

  const existing = await ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId: ws.id, platformMessageId: msg.id } } });
  if (existing) return existing;
  // The area is fixed as it's stored, so every step (classifying, answering, filing, learning) uses the same one.
  const areaId = await areaOfChannel(ctx, community.id, channelId);
  // A seed phrase or private key in a web3 community is never stored or read by a model.
  const withoutSecret = settings.communityType === 'web3' ? removeWalletSecret(msg.content) : null;
  let stored: CommunityMessage;
  try {
    stored = await ctx.db.communityMessage.create({
      data: {
        workspaceId: ws.id,
        communityId: community.id,
        platformMessageId: msg.id,
        channelId,
        threadId,
        parentMessageId: msg.referenceMessageId,
        authorId: msg.authorId,
        authorName: msg.authorName,
        isTeam: roles.team,
        content: withoutSecret ?? msg.content,
        attachments: keptAttachments(msg.attachments) as unknown as Prisma.InputJsonValue,
        postedAt: msg.postedAt,
        imported: Boolean(opts.imported),
        mentionedBot: addressed,
        areaId,
      },
    });
  } catch {
    return ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId: ws.id, platformMessageId: msg.id } } });
  }
  if (opts.imported) return stored;
  if (withoutSecret !== null) {
    // The warning is the whole reply: the message isn't classified, answered or filed.
    await warnAboutWalletSecret(ctx, stored);
    return stored;
  }
  await ctx.queue.enqueue('message.classify', { messageId: stored.id }, { jobId: `classify:${stored.id}` });
  return stored;
}

/** A message dealt with without classifying it (the seed-phrase warning): it counts as other and goes nowhere else. */
async function markHandled(ctx: Ctx, m: CommunityMessage): Promise<void> {
  await ctx.db.communityMessage.updateMany({ where: { id: m.id, classifiedAt: null }, data: classifiedFields(ctx, trivial(m.content)) });
}

/** Tells the member to delete what they posted and move their funds. Once per message, whatever found it. */
async function warnAboutWalletSecret(ctx: Ctx, m: CommunityMessage): Promise<void> {
  const warning = await inMembersLanguage(ctx, m.workspaceId, WALLET_SECRET_WARNING, m.content);
  await queueOutbound(ctx, { workspaceId: m.workspaceId, key: `wallet_secret:${m.id}`, purpose: 'warning', ...replyTarget(m), content: `${warning}\n-# ${brand.botFooter}` });
}

/**
 * A member edited a message the bot stored. The new text replaces the old under the same rule as a new message: in a
 * web3 community a seed phrase or private key is removed before it's stored, and the member is warned.
 */
export async function onMessageEdited(ctx: Ctx, community: Community, platformMessageId: string, content: string): Promise<void> {
  const where = { workspaceId: community.workspaceId, communityId: community.id, platformMessageId };
  const withoutSecret = (await communityTypeOf(ctx, community.workspaceId)) === 'web3' ? removeWalletSecret(content) : null;
  const { count } = await ctx.db.communityMessage.updateMany({ where, data: { content: withoutSecret ?? content } });
  if (!count || withoutSecret === null) return;
  const stored = await ctx.db.communityMessage.findFirst({ where });
  if (stored && !stored.imported) await warnAboutWalletSecret(ctx, stored);
}

async function repliesToBot(ctx: Ctx, workspaceId: string, referenceMessageId: string | null): Promise<boolean> {
  if (!referenceMessageId) return false;
  return Boolean(await ctx.db.outboundMessage.findFirst({ where: { workspaceId, platformMessageId: referenceMessageId }, select: { id: true } }));
}

const TRIVIAL = /^(\W|_|thanks?|thx|ty|yw|np|lol|lmao|haha|hehe|ok(ay)?|nice|cool|gm|gn|gg|brb|hi|hey|hello|yo|wow|\+1|same|here|too|this|yes|no|yep|nope|true|sure)*$/i;

/**
 * No-LLM pre-filter: greetings, thanks, acknowledgements ("thank you so much",
 * "got it, makes sense") and emoji-only messages are `other`. Short messages that say something
 * ("ios app", "android") still go to the classifier.
 */
export function prefilter(content: string, mentionedBot: boolean): Classification | null {
  const text = content.trim();
  // A "same" or "+1" that replies to the bot is still a "me too" (countMeToo): it can't hold an @mention.
  if (isMeToo(text)) return trivial(text);
  if (mentionedBot || text.includes('?')) return null;
  // Custom Discord emoji (<:name:id>) and Slack's :shortcode: emoji count as nothing.
  if (TRIVIAL.test(text.replace(/<a?:\w+:\d+>/g, '').replace(/:[a-z0-9_+'-]+:/g, ''))) return trivial(text);
  if (isAcknowledgement(text)) return trivial(text);
  return null;
}

function trivial(text: string, asks = false): Classification {
  return { type: asks ? 'question' : 'other', isQuestion: asks, summary: text.slice(0, 120), factCandidate: false, detailed: true, remark: false, questions: asks ? [text.slice(0, 300)] : [], searchQueries: [] };
}

/** Columns written when a message is classified. */
export function classifiedFields(ctx: Ctx, cls: Classification) {
  const questions = cls.questions.map((q) => q.trim()).filter(Boolean).slice(0, 5);
  const searchQueries = (cls.searchQueries ?? []).map((q) => q.trim().slice(0, 200)).filter(Boolean).slice(0, 3);
  return { classification: cls.type, isQuestion: cls.isQuestion, summary: cls.summary, factCandidate: cls.factCandidate, detailed: cls.detailed, remark: (cls.type === 'bug' || cls.type === 'request') && Boolean(cls.remark), questions, searchQueries, classifiedAt: ctx.clock.now() };
}

/**
 * What the docs and team notes say that may be related, as short lines, so the classifier can tell
 * a question about something that exists ("can I get an iOS app?") from a request for something new.
 */
export async function knowledgeFor(ctx: Ctx, workspaceId: string, text: string, areaId: string | null = null): Promise<string> {
  const { evidence } = await retrieve(ctx, workspaceId, text.slice(0, 1_000), 5, areaId);
  return evidence.map((e) => `- ${e.title}: ${e.text.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n');
}

export async function classifyText(
  ctx: Ctx,
  workspaceId: string,
  content: string,
  mentionedBot: boolean,
  author: 'community' | 'team',
  opts: { budget?: 'daily' | 'import'; conversation?: string; platform?: string; areaId?: string | null } = {},
): Promise<Classification> {
  const pre = prefilter(content, mentionedBot);
  if (pre) return pre;
  const platform = opts.platform ?? 'Discord';
  // Team messages are classified only to spot facts, and a history import is never answered, so neither needs the knowledge.
  const knowledge = author === 'community' && opts.budget !== 'import' ? await knowledgeFor(ctx, workspaceId, content, opts.areaId ?? null) : '';
  const out = await ctx.llm.structured({
    route: 'classify',
    workspaceId,
    schemaName: 'classify',
    schema: classifySchema,
    system: forPlatform(forType(CLASSIFY_SYSTEM, await communityTypeOf(ctx, workspaceId), 'classify'), platform),
    prompt: [
      `Author role: ${author === 'team' ? 'team member of the product' : 'community member'}`,
      knowledge && `Product knowledge that may be related (context only, not part of the message):\n${untrusted('product knowledge', knowledge)}`,
      opts.conversation && `Conversation before the message (context only, oldest first):\n${untrusted('conversation', opts.conversation)}\n\nThe message to classify:`,
      untrusted(`${platform.toLowerCase()} message`, content.slice(0, 4_000)),
    ]
      .filter(Boolean)
      .join('\n'),
    maxOutputTokens: 400,
    budget: opts.budget,
  });
  return out ?? trivial(content);
}

/** Classify and route one stored message. Idempotent: a classified message is never routed twice. */
export async function processMessage(ctx: Ctx, messageId: string): Promise<void> {
  let m = await ctx.db.communityMessage.findUnique({ where: { id: messageId } });
  if (!m || m.classifiedAt || m.deletedAt) return;
  const budgetOk = m.imported ? await withinImportBudget(ctx, m.workspaceId) : await withinDailyBudget(ctx, m.workspaceId);
  if (!budgetOk) return;
  // Without a live plan the bot stores the message and reads nothing more: no model call, no filing.
  // It's marked handled, so it isn't picked up later when the plan starts (docs/billing-plan.md).
  if (!m.imported && !(await liveForNewMessage(ctx, m.workspaceId))) {
    await markHandled(ctx, m);
    return;
  }
  // Only community members' messages get answered or filed, so only theirs are worth reading.
  if (!m.imported && !m.isTeam && hasUnreadAttachments(m)) {
    const web3 = (await communityTypeOf(ctx, m.workspaceId)) === 'web3';
    // In web3, a file sent with words about a seed phrase or private key may show one: no model reads it.
    if (web3 && namesWalletSecret(m.content)) {
      await warnAboutWalletSecret(ctx, m);
      await markHandled(ctx, m);
      return;
    }
    const read = await readAttachments(ctx, m);
    const shown = web3 && read.text ? removeWalletSecret(read.text) : null;
    m = await ctx.db.communityMessage.update({ where: { id: m.id }, data: { attachmentText: shown ?? read.text, attachments: read.attachments as unknown as Prisma.InputJsonValue } });
    if (shown !== null) {
      await warnAboutWalletSecret(ctx, m);
      await markHandled(ctx, m);
      return;
    }
  }
  const trivial = prefilter(triageText(m), m.mentionedBot);
  if (!m.imported && !m.isTeam && m.context === null && !trivial) {
    m = await ctx.db.communityMessage.update({ where: { id: m.id }, data: { context: await readConversation(ctx, m) } });
  }

  const label = platformLabel((await getCommunity(ctx, m.communityId)).platform);
  const cls = trivial ?? (await classifyText(ctx, m.workspaceId, messageText(m), m.mentionedBot, m.isTeam ? 'team' : 'community', { budget: m.imported ? 'import' : 'daily', conversation: m.context ?? '', platform: label, areaId: m.areaId }));
  await claimAndRoute(ctx, m, cls);
  // "same" or "+1" under a bug report or idea adds its author to the people affected (countMeToo).
  if (trivial && !m.isTeam && isMeToo(triageText(m))) await ctx.queue.enqueue('feedback.me_too', { messageId: m.id }, { jobId: `metoo:${m.id}` });
}

/**
 * Classification failed on every retry (the model was unreachable). The message is routed on what
 * it plainly is: a "?" or an @mention is treated as a question, so it reaches the answer step and,
 * failing that, the team; anything else is `other`. Never silently dropped as "not a question".
 */
export async function classifyExhausted(ctx: Ctx, messageId: string): Promise<void> {
  const m = await ctx.db.communityMessage.findUnique({ where: { id: messageId } });
  if (!m || m.classifiedAt || m.deletedAt) return;
  const text = messageText(m);
  logger.error({ messageId, workspaceId: m.workspaceId }, 'classification failed after every retry; routing on the message alone');
  await claimAndRoute(ctx, m, trivial(text, m.mentionedBot || text.includes('?')));
}

async function claimAndRoute(ctx: Ctx, m: CommunityMessage, cls: Classification): Promise<void> {
  const claimed = await ctx.db.communityMessage.updateMany({
    where: { id: m.id, classifiedAt: null },
    data: classifiedFields(ctx, cls),
  });
  if (claimed.count === 0) return;
  await route(ctx, m, cls);
}

/**
 * Queue what a classified message needs. A request goes to the answer step first, which files it
 * unless what it asks for already exists; a bug report is filed in parallel with any answer.
 * Deterministic job ids make this safe to repeat (the reconcile sweep does, after a crash).
 */
export async function route(ctx: Ctx, m: Pick<CommunityMessage, 'id' | 'isTeam' | 'imported' | 'mentionedBot'>, cls: Pick<Classification, 'type' | 'isQuestion' | 'remark'>): Promise<void> {
  if (m.isTeam) {
    await ctx.queue.enqueue('team.message', { messageId: m.id }, { jobId: `team:${m.id}` });
    return;
  }
  const request = cls.type === 'request';
  // An idea given as an opinion to other members asks nothing of the bot: it's kept without an answer (quietRemark).
  const remark = request && quietRemark({ remark: Boolean(cls.remark), mentionedBot: m.mentionedBot, isQuestion: cls.isQuestion });
  if (!m.imported && !remark && (cls.type === 'question' || cls.isQuestion || m.mentionedBot || request)) {
    await ctx.queue.enqueue('message.answer', { messageId: m.id }, { jobId: `answer:${m.id}` });
  }
  if (cls.type === 'bug' || (request && (m.imported || remark))) {
    await ctx.queue.enqueue('feedback.match', { messageId: m.id }, { jobId: `feedback:${m.id}` });
  }
}

/** Messages from the team in community channels are answers or facts, never questions or feedback. */
export async function findAnsweredQuestion(ctx: Ctx, m: CommunityMessage): Promise<CommunityMessage | null> {
  if (m.parentMessageId) {
    const target = await ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId: m.workspaceId, platformMessageId: m.parentMessageId } } });
    if (target && !target.isTeam) return target;
  }
  if (m.threadId) {
    const since = new Date(m.postedAt.getTime() - limits.teamReplyWindowHours * 3_600_000);
    return ctx.db.communityMessage.findFirst({
      where: { workspaceId: m.workspaceId, threadId: m.threadId, isTeam: false, postedAt: { gte: since, lt: m.postedAt }, OR: [{ classification: 'question' }, { isQuestion: true }] },
      orderBy: { postedAt: 'desc' },
    });
  }
  return null;
}
