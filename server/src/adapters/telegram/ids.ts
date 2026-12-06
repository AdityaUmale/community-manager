/**
 * Telegram ids as the rest of the product sees them.
 *
 * - A message id is unique only within its chat, so stored ids are `<chat id>:<message id>`,
 *   unique within a workspace like Discord's (decision P5).
 * - A channel is a chat, or one forum topic in it: `<chat id>` or `<chat id>/<topic id>`
 *   (decision P6). A private chat with the bot is its user id, a positive number; groups are negative.
 */

export function messageKey(chatId: number | string, messageId: number | string): string {
  return `${chatId}:${messageId}`;
}

export function parseMessageKey(key: string): { chatId: string; messageId: number } | null {
  const m = key.match(/^(-?\d+):(\d+)$/);
  return m ? { chatId: m[1], messageId: Number(m[2]) } : null;
}

export function channelKey(chatId: number | string, topicId?: number | null): string {
  return topicId ? `${chatId}/${topicId}` : String(chatId);
}

export function parseChannelKey(key: string): { chatId: string; topicId: number | null } | null {
  const m = key.match(/^(-?\d+)(?:\/(\d+))?$/);
  return m ? { chatId: m[1], topicId: m[2] ? Number(m[2]) : null } : null;
}

/** A private chat with one person: user ids are positive, group ids negative. */
export function isPrivateChat(chatId: string): boolean {
  return /^\d+$/.test(chatId);
}

/** Moves a channel key to a group's new chat id after Telegram upgraded it to a supergroup. */
export function migrateChannelKey(key: string, from: string, to: string): string {
  const parsed = parseChannelKey(key);
  return parsed && parsed.chatId === from ? channelKey(to, parsed.topicId) : key;
}

/**
 * A link to a message for members of the group: `t.me/<username>/…` for a public group,
 * `t.me/c/<id>/…` for a private supergroup. Basic groups and private chats have no links ('').
 */
export function telegramMessageUrl(channel: string, message: string, username?: string | null): string {
  const ch = parseChannelKey(channel);
  const msg = parseMessageKey(message);
  if (!ch || !msg) return '';
  const path = ch.topicId ? `${ch.topicId}/${msg.messageId}` : String(msg.messageId);
  if (username) return `https://t.me/${username}/${path}`;
  if (!ch.chatId.startsWith('-100')) return '';
  return `https://t.me/c/${ch.chatId.slice(4)}/${path}`;
}
