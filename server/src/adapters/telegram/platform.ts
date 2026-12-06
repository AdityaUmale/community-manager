import {
  PlatformError,
  type CardButton,
  type CardView,
  type ChannelInfo,
  type CommunityPlatform,
  type CommunityRef,
  type MemberInfo,
  type PlatformCapabilities,
  type PlatformMessage,
  type SendRequest,
  type SendResult,
} from '../../ports';
import type { Binding } from '../platforms';
import type { TelegramApi } from './api';
import { isPrivateChat, messageKey, parseChannelKey, parseMessageKey, telegramMessageUrl } from './ids';
import { displayName } from './normalize';
import { mentionedIds, renderCard, renderKeyboard, renderText, visibleLength } from './render';

export const TELEGRAM_CAPABILITIES: PlatformCapabilities = {
  threads: false,
  history: 'none',
  forms: 'force_reply',
  approvals: 'founder_chat',
  botProfile: 'none',
  sendRecovery: 'none',
  maxChars: 4_096,
  channelRefs: false,
  label: 'Telegram',
  replies: 'message',
};

/** What the adapter keeps in `Community.meta` for a Telegram group. */
export interface TelegramMeta {
  /** Public groups have a username, and message links that work for anyone. */
  username?: string | null;
  isForum?: boolean;
  /** Forum topic names by topic id, learned as the bot sees them: the Bot API can't list topics. */
  topics?: Record<string, string>;
  /** The founder who linked the group; their private chat gets the approval cards. */
  founderId?: string;
  /** Admins as of the last refresh, so the dashboard can list a person's groups. */
  adminIds?: string[];
  adminsAt?: string;
  /** False when privacy mode hides ordinary messages from the bot and it isn't an admin. */
  readsAll?: boolean;
}

export function telegramMeta(meta: unknown): TelegramMeta {
  return meta && typeof meta === 'object' ? (meta as TelegramMeta) : {};
}

/** A member as the product sees them: the creator, or an admin who can add admins, manages the group; every admin is team. */
export function memberFromTelegram(m: { status: string; user: { id: number; first_name: string; last_name?: string; username?: string }; can_promote_members?: boolean }): MemberInfo | null {
  if (m.status === 'left' || m.status === 'kicked') return null;
  const creator = m.status === 'creator';
  const admin = m.status === 'administrator';
  return { userId: String(m.user.id), displayName: displayName(m.user), roleIds: [], canManageGuild: creator || (admin && Boolean(m.can_promote_members)), isTeam: creator || admin };
}

/** The bot in one Telegram group. Its private chats with the group's founders count as places it can post. */
export class TelegramCommunity implements CommunityPlatform {
  readonly capabilities = TELEGRAM_CAPABILITIES;
  readonly botUserId: string;
  private readonly chatId: string;
  private readonly meta: TelegramMeta;

  constructor(private api: TelegramApi, private community: CommunityRef) {
    this.botUserId = api.botUserId;
    this.chatId = community.externalId;
    this.meta = telegramMeta(community.meta);
  }

  /** The Bot API can't fetch a message by id. */
  async getMessage(): Promise<PlatformMessage | null> {
    return null;
  }

  async getMember(userId: string): Promise<MemberInfo | null> {
    if (!/^\d+$/.test(userId)) return null;
    const m = await this.api.getChatMember(this.chatId, userId);
    return m ? memberFromTelegram(m) : null;
  }

  async getChannel(channelId: string): Promise<ChannelInfo | null> {
    const ch = parseChannelKey(channelId);
    if (!ch) return null;
    if (isPrivateChat(ch.chatId)) return { id: channelId, name: 'private chat', kind: 'private', parentId: null, archived: false, locked: false };
    if (ch.chatId !== this.chatId) return null;
    return { id: channelId, name: this.channelName(ch.topicId), kind: 'text', parentId: null, archived: false, locked: false };
  }

  /** A topic's name, or the group's own: "General" in a forum group, its title otherwise. */
  private channelName(topicId: number | null): string {
    if (topicId) return this.meta.topics?.[String(topicId)] ?? `Topic ${topicId}`;
    if (this.meta.isForum) return 'General';
    return this.community.name ?? 'group';
  }

  async listHistory(): Promise<PlatformMessage[]> {
    return [];
  }

  async listActiveThreads(): Promise<ChannelInfo[]> {
    return [];
  }

  /** The group, and in a forum group each topic the bot has seen. */
  async listChannels(): Promise<ChannelInfo[]> {
    const main = await this.getChannel(this.chatId);
    const topics = Object.keys(this.meta.topics ?? {}).map((id) => `${this.chatId}/${id}`);
    const list = [main, ...(await Promise.all(topics.map((t) => this.getChannel(t))))];
    return list.filter((c): c is ChannelInfo => Boolean(c));
  }

  async listAdmins(): Promise<MemberInfo[]> {
    const admins = await this.api.getChatAdministrators(this.chatId);
    return admins.filter((a) => !a.user.is_bot).map(memberFromTelegram).filter((m): m is MemberInfo => Boolean(m));
  }

  async createPrivateChannel(): Promise<string> {
    throw new PlatformError('missing_access', "Telegram bots can't create channels. Cards go to the founder's private chat with the bot.");
  }

  async startThread(): Promise<string> {
    throw new PlatformError('other', 'Telegram has no threads.');
  }

  /** Names for the people a message mentions, looked up in the group. */
  private async names(texts: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const id of mentionedIds(texts.join('\n'))) {
      const m = /^\d+$/.test(id) ? await this.api.getChatMember(this.chatId, id).catch(() => null) : null;
      if (m) names.set(id, displayName(m.user));
    }
    return names;
  }

  /**
   * The message as Telegram HTML. Names and zero-width spaces can make it longer than the text the
   * outbox trimmed, so the text is cut further until it fits.
   */
  private async html(req: { content?: string; embeds?: CardView[] }, allowedUserIds: string[]): Promise<string> {
    const texts = [req.content ?? '', ...(req.embeds ?? []).flatMap((e) => [e.description, ...e.fields.map((f) => f.value)])];
    const opts = { allowedUserIds, names: await this.names(texts) };
    const cards = (req.embeds ?? []).map((e) => renderCard(e, opts));
    let content = req.content ?? '';
    for (;;) {
      const html = [content ? renderText(content, opts) : '', ...cards].filter(Boolean).join('\n\n');
      const over = visibleLength(html) - this.capabilities.maxChars;
      if (over <= 0 || !content) return html;
      content = `${content.slice(0, Math.max(0, content.length - over - 1))}…`;
    }
  }

  async send(req: SendRequest): Promise<SendResult> {
    const ch = parseChannelKey(req.channelId);
    if (!ch) throw new PlatformError('unknown_channel', `Not a Telegram channel: ${req.channelId}`);
    const reply = req.replyToMessageId ? parseMessageKey(req.replyToMessageId) : null;
    const sent = await this.api.sendMessage({
      chat_id: ch.chatId,
      ...(ch.topicId ? { message_thread_id: ch.topicId } : {}),
      text: await this.html(req, req.allowedUserIds),
      ...(reply && reply.chatId === ch.chatId ? { reply_parameters: { message_id: reply.messageId, allow_sending_without_reply: true } } : {}),
      ...replyMarkup(req),
    });
    return { messageId: messageKey(ch.chatId, sent.message_id), channelId: req.channelId };
  }

  async react(_channelId: string, messageId: string, emoji: string): Promise<void> {
    const msg = parseMessageKey(messageId);
    if (!msg) throw new PlatformError('unknown_message', `Not a Telegram message: ${messageId}`);
    await this.api.call('setMessageReaction', { chat_id: msg.chatId, message_id: msg.messageId, reaction: [{ type: 'emoji', emoji }] });
  }

  /** Telegram has no nonce; the outbox marks an unconfirmed send as unknown instead of sending again. */
  async findRecentByNonce(): Promise<SendResult | null> {
    return null;
  }

  async editMessage(_channelId: string, messageId: string, req: { content?: string; embeds?: CardView[]; buttons?: CardButton[] }): Promise<void> {
    const msg = parseMessageKey(messageId);
    if (!msg) throw new PlatformError('unknown_message', `Not a Telegram message: ${messageId}`);
    await this.api.editMessageText({
      chat_id: msg.chatId,
      message_id: msg.messageId,
      text: await this.html(req, []),
      reply_markup: { inline_keyboard: renderKeyboard(req.buttons) },
    });
  }

  messageUrl(channelId: string, messageId: string): string {
    return telegramMessageUrl(channelId, messageId, this.meta.username);
  }

  async setBotProfile(): Promise<{ avatarUrl: string | null }> {
    throw new PlatformError('other', 'A Telegram bot has one name and logo in every group. Change them in BotFather.');
  }

  async downloadFile(ref: string, maxBytes: number): Promise<Uint8Array | null> {
    const fileId = ref.match(/^tg-file:(.+)$/)?.[1];
    return fileId ? this.api.download(fileId, maxBytes).catch(() => null) : null;
  }
}

/** A form prompt asks for a reply; a card gets its buttons; anything else has neither. */
function replyMarkup(req: SendRequest): { reply_markup?: Record<string, unknown> } {
  if (req.forceReply) return { reply_markup: { force_reply: true } };
  const keyboard = renderKeyboard(req.buttons);
  return keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {};
}

export const telegramBinding = (api: TelegramApi): Binding => (community) => new TelegramCommunity(api, community);
