import { limits } from '../config/limits';
import type { CommunityMessage, OutboundMessage } from '../generated/prisma/client';
import type { CommunityPlatform, PlatformMessage } from '../ports';
import { platformOf } from './community';
import type { Ctx } from './context';
import { removeWalletSecret } from './walletSecrets';
import { communityTypeOf } from './workspace';

/** Who wrote a message, as a transcript line names them. */
function whoOf(platform: CommunityPlatform, m: PlatformMessage): string {
  if (m.authorId === platform.botUserId) return 'This bot';
  return m.authorIsBot ? `${m.authorName} (a bot)` : m.authorName;
}

/**
 * One message as a transcript line. The bot's footer ("-# Automated reply") is dropped. A member's
 * reply names who it answers ("Mia (replying to Leo): …"), so a member explaining something to
 * another member reads as that, not as a question to the bot.
 */
function line(platform: CommunityPlatform, m: PlatformMessage, byId: Map<string, PlatformMessage>): string {
  const text = m.content
    .split('\n')
    .filter((l) => !l.startsWith('-# '))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
  const files = m.attachments.length ? ` [${m.attachments.length === 1 ? 'an attachment' : `${m.attachments.length} attachments`}]` : '';
  if (!text && !files) return '';
  const who = whoOf(platform, m);
  // On Slack every reply in a thread points at the message that started it, so it names no one.
  const ref = who !== 'This bot' && platform.capabilities.replies === 'message' ? m.referenceMessageId : null;
  const parent = ref ? byId.get(ref) : undefined;
  const to = ref ? ` (replying to ${parent ? whoOf(platform, parent) : 'an earlier message'})` : '';
  return `${who}${to}: ${text}${files}`;
}

/** The messages as "Name: text" lines, oldest first, marking the one being replied to. */
function transcript(platform: CommunityPlatform, recent: PlatformMessage[], parentId: string | null): string {
  const byId = new Map(recent.map((h) => [h.id, h]));
  const lines = recent.map((h) => {
    const said = line(platform, h, byId);
    return said && h.id === parentId ? `(the message being replied to) ${said}` : said;
  });
  return lines.filter(Boolean).join('\n').slice(-limits.contextMaxChars);
}

/**
 * The few messages just before a member's message, oldest first, as "Name: text" lines: what a
 * follow-up like "when will it be done?" or "is it on the play store?" refers to. Includes the
 * bot's own replies, and the message it replies to even when that one is older. Empty when the
 * channel was quiet or the platform can't be read.
 */
export async function readConversation(ctx: Ctx, m: CommunityMessage): Promise<string> {
  const { platform } = await platformOf(ctx, m.communityId);
  if (platform.capabilities.history !== 'remote') return storedConversation(ctx, platform, m);
  const channelId = m.threadId ?? m.channelId;
  const since = m.postedAt.getTime() - limits.contextWindowMinutes * 60_000;
  const history = await platform.listHistory(channelId, { before: m.platformMessageId, limit: limits.contextMessages }).catch(() => []);
  const recent = history.filter((h) => h.postedAt.getTime() >= since).reverse();
  if (m.parentMessageId && !recent.some((h) => h.id === m.parentMessageId)) {
    const parent = await platform.getMessage(channelId, m.parentMessageId).catch(() => null);
    if (parent) recent.unshift(parent);
  }
  // Fetched straight from the platform, so a web3 community's neighbours lose any seed phrase here (intake does it for stored ones).
  const web3 = (await communityTypeOf(ctx, m.workspaceId)) === 'web3';
  const safe = web3 ? recent.map((h) => ({ ...h, content: removeWalletSecret(h.content) ?? h.content })) : recent;
  return transcript(platform, safe, m.parentMessageId);
}

/**
 * The same transcript built from what the product stored, for platforms whose history can't be
 * read (Telegram) or only slowly (Slack): every message in a Read channel is stored, trivial and
 * team ones included, and the bot's own posts are in the outbox.
 */
async function storedConversation(ctx: Ctx, platform: CommunityPlatform, m: CommunityMessage): Promise<string> {
  const since = new Date(m.postedAt.getTime() - limits.contextWindowMinutes * 60_000);
  const where = { workspaceId: m.workspaceId, communityId: m.communityId, channelId: m.channelId, threadId: m.threadId };
  const [members, posts] = await Promise.all([
    ctx.db.communityMessage.findMany({ where: { ...where, deletedAt: null, id: { not: m.id }, postedAt: { gte: since, lt: m.postedAt } }, orderBy: { postedAt: 'desc' }, take: limits.contextMessages }),
    // The bot's posts where they landed: in this thread, or in the channel itself (Slack puts replies in threads).
    ctx.db.outboundMessage.findMany({ where: { workspaceId: m.workspaceId, communityId: m.communityId, sentThreadId: m.threadId ?? m.channelId, status: 'sent', sentAt: { gte: since, lt: m.postedAt } }, orderBy: { sentAt: 'desc' }, take: limits.contextMessages }),
  ]);
  const recent = [...members.map(fromStored), ...posts.map((o) => fromOutbox(platform, o))].sort((a, b) => a.postedAt.getTime() - b.postedAt.getTime()).slice(-limits.contextMessages);
  if (m.parentMessageId && !recent.some((h) => h.id === m.parentMessageId)) {
    const parent = await storedMessage(ctx, platform, m.workspaceId, m.parentMessageId);
    if (parent) recent.unshift(parent);
  }
  return transcript(platform, recent, m.parentMessageId);
}

function fromStored(c: CommunityMessage): PlatformMessage {
  return {
    id: c.platformMessageId,
    channelId: c.channelId,
    threadId: c.threadId,
    authorId: c.authorId,
    authorName: c.authorName,
    authorIsBot: false,
    content: c.content,
    postedAt: c.postedAt,
    mentionsBot: c.mentionedBot,
    referenceMessageId: c.parentMessageId,
    attachments: (c.attachments as unknown as PlatformMessage['attachments']) ?? [],
  };
}

function fromOutbox(platform: CommunityPlatform, o: OutboundMessage): PlatformMessage {
  return {
    id: o.platformMessageId ?? o.id,
    channelId: o.channelId,
    threadId: o.threadId,
    authorId: platform.botUserId,
    authorName: 'This bot',
    authorIsBot: true,
    content: o.content,
    postedAt: o.sentAt ?? o.createdAt,
    mentionsBot: false,
    referenceMessageId: o.replyToMessageId,
    attachments: [],
  };
}

/** A message the product stored by its platform id: a member's, or one of the bot's posts. */
async function storedMessage(ctx: Ctx, platform: CommunityPlatform, workspaceId: string, platformMessageId: string): Promise<PlatformMessage | null> {
  const member = await ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId, platformMessageId } } });
  if (member) return fromStored(member);
  const post = await ctx.db.outboundMessage.findFirst({ where: { workspaceId, platformMessageId } });
  return post ? fromOutbox(platform, post) : null;
}
