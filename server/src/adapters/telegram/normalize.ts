import { limits } from '../../config/limits';
import type { PlatformAttachment, PlatformMessage } from '../../ports';
import type { TgEntity, TgMessage, TgUser } from './api';
import { channelKey, messageKey } from './ids';

/** The bot account that posts for an admin who chose to stay anonymous. */
export const ANONYMOUS_ADMIN_BOT = 1087968824;

export function displayName(u: Pick<TgUser, 'first_name' | 'last_name' | 'username'>): string {
  return [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || 'someone';
}

/**
 * Telegram text with its entities, in the stored format (Discord markdown): a mention of a
 * person without a username becomes `<@id>`, a text link `[label](url)`. Offsets count UTF-16
 * code units, as JavaScript strings do.
 */
export function entitiesToMarkdown(text: string, entities: TgEntity[] = []): string {
  let out = '';
  let at = 0;
  for (const e of [...entities].sort((a, b) => a.offset - b.offset)) {
    if (e.offset < at) continue;
    const part = text.slice(e.offset, e.offset + e.length);
    if (e.type === 'text_mention' && e.user) out += text.slice(at, e.offset) + `<@${e.user.id}>`;
    else if (e.type === 'text_link' && e.url && /^https?:\/\//i.test(e.url)) out += text.slice(at, e.offset) + `[${part.replace(/[[\]]/g, '')}](${e.url})`;
    else continue;
    at = e.offset + e.length;
  }
  return out + text.slice(at);
}

/** Does the text @mention this bot, by username or by a mention of its account? */
function mentions(text: string, entities: TgEntity[] = [], bot: { id: string; username: string }): boolean {
  return entities.some((e) => {
    if (e.type === 'text_mention') return String(e.user?.id) === bot.id;
    if (e.type !== 'mention' && e.type !== 'bot_command') return false;
    const part = text.slice(e.offset, e.offset + e.length).toLowerCase();
    return Boolean(bot.username) && part.endsWith(`@${bot.username.toLowerCase()}`);
  });
}

/** The largest photo size under the attachment limit, and documents as they are. */
function attachmentsOf(msg: TgMessage): PlatformAttachment[] {
  const out: PlatformAttachment[] = [];
  const photo = [...(msg.photo ?? [])].sort((a, b) => (b.file_size ?? 0) - (a.file_size ?? 0)).find((p) => (p.file_size ?? 0) <= limits.attachmentMaxBytes);
  if (photo) out.push({ url: `tg-file:${photo.file_id}`, name: 'photo.jpg', contentType: 'image/jpeg', size: photo.file_size ?? 0 });
  if (msg.document) out.push({ url: `tg-file:${msg.document.file_id}`, name: msg.document.file_name ?? 'file', contentType: msg.document.mime_type ?? null, size: msg.document.file_size ?? 0 });
  return out;
}

/** The forum topic a message is in, or null for the group's General topic and ordinary groups. */
export function topicOf(msg: TgMessage): number | null {
  return msg.is_topic_message && msg.message_thread_id ? msg.message_thread_id : null;
}

/**
 * The message a member replied to. In a forum topic every message "replies" to the topic's first
 * service message; that isn't a reply.
 */
function repliedTo(msg: TgMessage): TgMessage | null {
  const parent = msg.reply_to_message;
  if (!parent) return null;
  if (parent.forum_topic_created || (topicOf(msg) && parent.message_id === msg.message_thread_id)) return null;
  return parent;
}

/**
 * A group message as the product sees it, or null for what isn't a member speaking: service
 * messages (joins, topic changes, migrations), ephemeral messages and empty ones.
 */
export function toPlatformMessage(msg: TgMessage, bot: { id: string; username: string }): PlatformMessage | null {
  if (!msg.message_id || msg.ephemeral_message_id) return null;
  const text = msg.text ?? msg.caption ?? '';
  const entities = msg.text ? msg.entities : msg.caption_entities;
  const attachments = attachmentsOf(msg);
  if (!text.trim() && !attachments.length) return null;
  const chat = msg.chat;
  // Anonymous admins post as the group itself; a linked channel's posts arrive as automatic forwards.
  const asGroup = msg.sender_chat && msg.sender_chat.id === chat.id;
  const fromChannel = msg.sender_chat && msg.is_automatic_forward;
  const sender = msg.sender_chat && (asGroup || fromChannel || msg.sender_chat.type === 'channel') ? msg.sender_chat : null;
  const parent = repliedTo(msg);
  let authorName = 'someone';
  if (sender) authorName = sender.title ?? 'the group';
  else if (msg.from) authorName = displayName(msg.from);
  return {
    id: messageKey(chat.id, msg.message_id),
    channelId: channelKey(chat.id, topicOf(msg)),
    threadId: null,
    authorId: sender ? `chat:${sender.id}` : String(msg.from?.id ?? 0),
    authorName,
    authorIsBot: sender ? false : Boolean(msg.from?.is_bot),
    content: entitiesToMarkdown(text, entities),
    postedAt: new Date(msg.date * 1_000),
    mentionsBot: mentions(text, entities, bot),
    referenceMessageId: parent ? messageKey(chat.id, parent.message_id) : null,
    attachments,
    ...(asGroup || fromChannel ? { authorRole: 'team' as const } : {}),
  };
}
