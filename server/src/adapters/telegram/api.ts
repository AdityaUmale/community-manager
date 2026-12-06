import { PlatformError } from '../../ports';

/**
 * A thin client for the Telegram Bot API (https://core.telegram.org/bots/api). One bot token
 * serves every group, so one client serves every Telegram community. The token is part of each
 * request URL and of file download URLs, so neither is ever logged or stored.
 */

export interface TgUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
  is_forum?: boolean;
}

export interface TgEntity {
  type: string;
  offset: number;
  length: number;
  url?: string;
  user?: TgUser;
}

export interface TgPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TgDocument {
  file_id: string;
  file_unique_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TgMessage {
  message_id: number;
  message_thread_id?: number;
  is_topic_message?: boolean;
  from?: TgUser;
  sender_chat?: TgChat;
  chat: TgChat;
  date: number;
  edit_date?: number;
  text?: string;
  entities?: TgEntity[];
  caption?: string;
  caption_entities?: TgEntity[];
  photo?: TgPhotoSize[];
  document?: TgDocument;
  reply_to_message?: TgMessage;
  is_automatic_forward?: boolean;
  forum_topic_created?: { name: string; icon_color: number };
  forum_topic_edited?: { name?: string };
  migrate_to_chat_id?: number;
  migrate_from_chat_id?: number;
  /** Bot API 10.2: set on an ephemeral message, whose `message_id` is 0. */
  ephemeral_message_id?: number;
  /** For an ephemeral message, the one person who sees it. */
  receiver_user?: TgUser;
  new_chat_title?: string;
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  chat_instance: string;
  message?: TgMessage;
  data?: string;
}

export interface TgChatMember {
  status: 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';
  user: TgUser;
  can_promote_members?: boolean;
  is_anonymous?: boolean;
}

export interface TgChatMemberUpdated {
  chat: TgChat;
  from: TgUser;
  date: number;
  old_chat_member: TgChatMember;
  new_chat_member: TgChatMember;
}

export interface TgReaction {
  type: 'emoji' | 'custom_emoji' | 'paid';
  emoji?: string;
}

export interface TgMessageReaction {
  chat: TgChat;
  message_id: number;
  user?: TgUser;
  date: number;
  old_reaction: TgReaction[];
  new_reaction: TgReaction[];
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  callback_query?: TgCallbackQuery;
  my_chat_member?: TgChatMemberUpdated;
  chat_member?: TgChatMemberUpdated;
  message_reaction?: TgMessageReaction;
}

export interface TgInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

/** What `getMe` returns: a BotFullInfo since Bot API 10.5, which has no `last_name`. */
export interface TgMe {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
  can_join_groups: boolean;
  can_read_all_group_messages: boolean;
}

/** The updates the bot asks for. `message_reaction` and `chat_member` only arrive while the bot is an admin. */
export const ALLOWED_UPDATES = ['message', 'edited_message', 'callback_query', 'my_chat_member', 'chat_member', 'message_reaction'];

export class TelegramApi {
  private me: Promise<TgMe> | null = null;
  readonly botUserId: string;

  constructor(
    private token: string,
    private fetchFn: (url: string, init?: RequestInit) => Promise<Response> = fetch,
    private base = 'https://api.telegram.org',
  ) {
    // A bot token is "<bot id>:<secret>", so the bot's own id is known without a request.
    this.botUserId = token.split(':')[0];
  }

  async call<T>(method: string, params: Record<string, unknown> = {}, opts: { timeoutMs?: number } = {}): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      });
    } catch (err) {
      // Network errors can carry the request URL, and with it the token. The request may still have arrived.
      throw new PlatformError('unconfirmed', `Telegram ${method} failed: ${err instanceof Error ? err.name : 'network error'}`);
    }
    const body = (await res.json().catch(() => null)) as { ok: boolean; result?: T; error_code?: number; description?: string; parameters?: { retry_after?: number; migrate_to_chat_id?: number } } | null;
    if (body?.ok) return body.result as T;
    // Only Telegram's own error reply proves the call did nothing; a cut-off or proxy response doesn't.
    if (!body) throw new PlatformError('unconfirmed', `Telegram ${method}: unreadable response (HTTP ${res.status})`);
    throw toPlatformError(method, body?.error_code ?? res.status, body?.description ?? `HTTP ${res.status}`, body?.parameters?.retry_after);
  }

  getMe(): Promise<TgMe> {
    this.me ??= this.call<TgMe>('getMe').catch((err) => {
      this.me = null;
      throw err;
    });
    return this.me;
  }

  async username(): Promise<string> {
    return (await this.getMe()).username ?? '';
  }

  getUpdates(offset: number | undefined, timeoutSec: number): Promise<TgUpdate[]> {
    return this.call<TgUpdate[]>('getUpdates', { offset, timeout: timeoutSec, allowed_updates: ALLOWED_UPDATES }, { timeoutMs: (timeoutSec + 15) * 1_000 });
  }

  async getChatMember(chatId: string | number, userId: string | number): Promise<TgChatMember | null> {
    try {
      return await this.call<TgChatMember>('getChatMember', { chat_id: chatId, user_id: Number(userId) });
    } catch (err) {
      if (err instanceof PlatformError && (err.code === 'unknown_channel' || err.message.includes('user not found') || err.message.includes('PARTICIPANT_ID_INVALID'))) return null;
      throw err;
    }
  }

  getChatAdministrators(chatId: string | number): Promise<TgChatMember[]> {
    return this.call<TgChatMember[]>('getChatAdministrators', { chat_id: chatId });
  }

  async getChat(chatId: string | number): Promise<TgChat | null> {
    try {
      return await this.call<TgChat>('getChat', { chat_id: chatId });
    } catch (err) {
      if (err instanceof PlatformError && (err.code === 'unknown_channel' || err.code === 'missing_access')) return null;
      throw err;
    }
  }

  sendMessage(params: Record<string, unknown>): Promise<TgMessage> {
    return this.call<TgMessage>('sendMessage', { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...params });
  }

  async editMessageText(params: Record<string, unknown>): Promise<void> {
    try {
      await this.call('editMessageText', { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...params });
    } catch (err) {
      // Editing to the same text is an error on Telegram and a no-op for us.
      if (err instanceof PlatformError && err.message.includes('message is not modified')) return;
      throw err;
    }
  }

  async answerCallbackQuery(id: string, text: string): Promise<void> {
    await this.call('answerCallbackQuery', { callback_query_id: id, text: text.slice(0, 200) }).catch(() => undefined);
  }

  setMyCommands(commands: { command: string; description: string; is_ephemeral?: boolean }[], scope: { type: string }): Promise<boolean> {
    return this.call<boolean>('setMyCommands', { commands, scope });
  }

  /** Downloads a file by id, refusing anything over `maxBytes`. */
  async download(fileId: string, maxBytes: number): Promise<Uint8Array | null> {
    const file = await this.call<{ file_path?: string; file_size?: number }>('getFile', { file_id: fileId });
    if (!file.file_path || (file.file_size ?? 0) > maxBytes) return null;
    const res = await this.fetchFn(`${this.base}/file/bot${this.token}/${file.file_path}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const body = new Uint8Array(await res.arrayBuffer());
    return body.byteLength > 0 && body.byteLength <= maxBytes ? body : null;
  }
}

function toPlatformError(method: string, code: number, description: string, retryAfter?: number): PlatformError {
  const message = `Telegram ${method}: ${description}`;
  if (code === 429) return new PlatformError('rate_limited', message, (retryAfter ?? 5) * 1_000);
  // A server error doesn't prove the message wasn't sent.
  if (code >= 500) return new PlatformError('unconfirmed', message);
  if (code === 403) return new PlatformError('missing_access', message);
  if (code === 400 && /chat not found|group chat was upgraded|chat_id is empty/i.test(description)) return new PlatformError('unknown_channel', message);
  if (code === 400 && /message to (edit|reply) not found|message can't be edited|MESSAGE_ID_INVALID/i.test(description)) return new PlatformError('unknown_message', message);
  if (code === 400 && /TOPIC_CLOSED|topic closed/i.test(description)) return new PlatformError('thread_locked', message);
  if (code === 400 && /TOPIC_DELETED|message thread not found/i.test(description)) return new PlatformError('unknown_channel', message);
  return new PlatformError('other', message);
}
