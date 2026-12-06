import type { PlatformAttachment, PlatformMessage } from '../../ports';
import type { SlackFile, SlackMessageEvent, SlackUser } from './api';
import { channelKey, messageKey } from './ids';

/** Subtypes that are a person saying something; every other subtype (joins, topic changes, bots) is skipped. */
const SPOKEN = new Set([undefined, 'file_share', 'thread_broadcast']);

export function displayName(u: SlackUser): string {
  return u.profile?.display_name || u.profile?.real_name || u.real_name || u.name || 'someone';
}

/**
 * Slack mrkdwn in the stored format (Discord markdown): `<@U1|name>` becomes `<@U1>`, a channel
 * link its `#name`, `<url|label>` a markdown link, Slack's `*bold*` Discord's `**bold**`, and the
 * escaped `&`, `<` and `>` plain characters again. Broadcasts (`<!here>`) stay as readable text.
 */
export function mrkdwnToMarkdown(text: string): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g, '<@$1>')
    // A private channel comes as `<#C…|>`, without its name.
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
    .replace(/<#[A-Z0-9]+\|?>/g, '#channel')
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^>]*))?>/g, (_, name?: string) => name ?? '@group')
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, '@$1')
    .replace(/<!date\^[^|>]*\|([^>]*)>/g, '$1')
    .replace(/<((?:https?|mailto):[^|>]+)\|([^>]+)>/g, '[$2]($1)')
    .replace(/<((?:https?|mailto):[^>]+)>/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, '$1**$2**')
    .replace(/(^|\W)~([^~\n]+)~(?=\W|$)/g, '$1~~$2~~')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function attachmentsOf(files: SlackFile[] = []): PlatformAttachment[] {
  // Files too large to read are kept too: the bot notes that the member attached them.
  return files
    .filter((f) => f.url_private)
    .map((f) => ({ url: `slack-file:${f.url_private}`, name: f.name ?? 'file', contentType: f.mimetype ?? null, size: f.size ?? 0 }));
}

/**
 * A channel message as the product sees it, or null for what isn't a person speaking: other
 * subtypes, bots (including this one), direct messages and empty messages.
 */
export function toPlatformMessage(e: SlackMessageEvent, botUserId: string, authorName: string): PlatformMessage | null {
  if (!SPOKEN.has(e.subtype) || !e.user || e.bot_id) return null;
  if (e.channel_type === 'im' || e.channel_type === 'mpim') return null;
  const text = e.text ?? '';
  const attachments = attachmentsOf(e.files);
  if (!text.trim() && !attachments.length) return null;
  // A reply in a thread lives in the thread; the message that starts one lives in the channel.
  const inThread = Boolean(e.thread_ts && e.thread_ts !== e.ts);
  const where = channelKey(e.channel, inThread ? e.thread_ts : null);
  return {
    id: messageKey(e.channel, e.ts),
    channelId: where,
    threadId: inThread ? where : null,
    authorId: e.user,
    authorName,
    authorIsBot: e.user === botUserId,
    content: mrkdwnToMarkdown(text),
    postedAt: new Date(Number(e.ts) * 1_000),
    mentionsBot: text.includes(`<@${botUserId}>`) || text.includes(`<@${botUserId}|`),
    // Slack has no reply to a message: a reply in a thread answers the message that started it.
    referenceMessageId: inThread ? messageKey(e.channel, e.thread_ts!) : null,
    attachments,
  };
}
