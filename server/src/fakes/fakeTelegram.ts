import type { TgChat, TgChatMember, TgEntity, TgInlineButton, TgMessage, TgUpdate, TgUser } from '../adapters/telegram/api';
import { TG_SPEC, tgParamErrors, tgRequiredFlags } from './telegramSpec';

/**
 * An in-memory Telegram Bot API, served through `fetch`, so the simulator runs the real client,
 * renderer and update handler. It applies the rules the product depends on:
 *
 * - every call as the Bot API documents it (telegramSpec.ts): known parameters of the right
 *   types, and the required ones;
 * - HTML parse mode: only Telegram's tags, balanced, links only to http(s) or `tg://user?id=`;
 * - 4,096 visible characters per message and 64 bytes of callback data per button;
 * - no message ids shared across chats, no history, no nonce;
 * - a bot can only post where it is a member, or to someone who started a chat with it;
 * - pings: a `tg://user?id=` link, or a bare `@username` of a member.
 */

export interface TgSent {
  chatId: number;
  messageId: number;
  /** The HTML as sent. */
  html: string;
  /** The text a reader sees. */
  text: string;
  topicId: number | null;
  replyTo: number | null;
  keyboard: TgInlineButton[][];
  forceReply: boolean;
  /** People who got a notification from a mention. */
  pinged: number[];
  /** Ephemeral: only this user sees it. */
  ephemeralTo: number | null;
  edits: number;
}

interface FakeChat extends TgChat {
  members: Map<number, TgChatMember>;
  /** Topic names by id, for forum groups. */
  topics: Map<number, string>;
  nextMessageId: number;
}

const ALLOWED_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'code', 'pre', 'a', 'blockquote', 'tg-spoiler']);

/** Telegram's HTML parse mode, strictly: throws like the API would on bad markup. */
export function checkTelegramHtml(html: string): void {
  const stack: string[] = [];
  for (const m of html.matchAll(/<(\/?)([a-z-]+)([^>]*)>/gi)) {
    const [, close, tag, attrs] = m;
    if (!ALLOWED_TAGS.has(tag.toLowerCase())) throw new Error(`Bad Request: can't parse entities: unsupported start tag "${tag}"`);
    if (close) {
      if (stack.pop() !== tag) throw new Error(`Bad Request: can't parse entities: unmatched end tag "${tag}"`);
      continue;
    }
    if (tag === 'a') {
      const href = attrs.match(/href="([^"]*)"/)?.[1] ?? '';
      if (!/^(https?:\/\/|tg:\/\/user\?id=\d+$)/.test(href)) throw new Error(`Bad Request: can't parse entities: bad link "${href}"`);
    }
    stack.push(tag);
  }
  if (stack.length) throw new Error(`Bad Request: can't parse entities: unclosed tag "${stack.at(-1)}"`);
  if (html.replace(/<\/?[a-z-]+[^>]*>/gi, '').includes('<')) throw new Error("Bad Request: can't parse entities: stray <");
}

const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** The emoji Telegram lets a bot react with (ReactionTypeEmoji); anything else is REACTION_INVALID. */
const TG_REACTIONS = new Set(TG_SPEC.reactionEmoji);

/** A member as getChatMember returns it: an administrator carries every right the Bot API lists. */
function chatMember(user: TgUser, status: TgChatMember['status'], canPromote = false): TgChatMember {
  if (status === 'administrator') return { ...tgRequiredFlags('ChatMemberAdministrator'), status, user, can_be_edited: false, can_manage_chat: true, can_promote_members: canPromote } as TgChatMember;
  if (status === 'creator') return { status, user, is_anonymous: false };
  return { status, user };
}

export class FakeTelegram {
  readonly token = '7700000001:FAKE-TOKEN';
  readonly bot: TgUser = { id: 7700000001, is_bot: true, first_name: 'cm-bot', username: 'cm_test_bot' };
  readonly base = 'https://api.telegram.test';
  /** Privacy mode off, as setup tells the founder to do. */
  readsAll = true;
  chats = new Map<number, FakeChat>();
  users = new Map<number, TgUser>();
  /** Users who opened a private chat with the bot. */
  started = new Set<number>();
  sent: TgSent[] = [];
  callbackAnswers: { id: string; text: string }[] = [];
  /** The bot's reactions on members' messages. */
  reactions: { chatId: number; messageId: number; emoji: string }[] = [];
  commands: { scope: string; commands: { command: string; is_ephemeral?: boolean }[] }[] = [];
  files = new Map<string, { path: string; body: string }>();
  calls: string[] = [];
  private failures: { count: number; code: number; description: string; retryAfter?: number; network?: boolean }[] = [];
  private updateId = 1;
  private groupSeq = 1_000_000_000;

  constructor(private now: () => Date) {}

  /** Telegram's dates are Unix seconds. */
  private unixNow(): number {
    return Math.floor(this.now().getTime() / 1_000);
  }

  // ─── World ───────────────────────────────────────────────────

  user(id: number, firstName: string, username?: string): TgUser {
    const u: TgUser = { id, is_bot: false, first_name: firstName, ...(username ? { username } : {}) };
    this.users.set(id, u);
    return u;
  }

  /** A supergroup (id -100…), or a basic group (a plain negative id) with `basic`. */
  addGroup(title: string, opts: { forum?: boolean; username?: string; basic?: boolean } = {}): number {
    const id = opts.basic ? -(++this.groupSeq % 1_000_000) : -(1_000_000_000_000 + ++this.groupSeq);
    this.chats.set(id, { id, type: opts.basic ? 'group' : 'supergroup', title, ...(opts.username ? { username: opts.username } : {}), is_forum: Boolean(opts.forum), members: new Map(), topics: new Map(), nextMessageId: 1 });
    return id;
  }

  addTopic(chatId: number, name: string): number {
    const chat = this.chat(chatId);
    const id = chat.nextMessageId++;
    chat.topics.set(id, name);
    return id;
  }

  setMember(chatId: number, user: TgUser, status: TgChatMember['status'], opts: { canPromote?: boolean } = {}): void {
    this.chat(chatId).members.set(user.id, chatMember(user, status, Boolean(opts.canPromote)));
  }

  addBotTo(chatId: number, status: 'member' | 'administrator' = 'member'): void {
    this.setMember(chatId, this.bot, status);
  }

  /** Moves a group to a new supergroup id, as Telegram does when it upgrades one. */
  migrate(chatId: number): number {
    const old = this.chat(chatId);
    const id = -(1_000_000_000_000 + ++this.groupSeq);
    this.chats.set(id, { ...old, id, type: 'supergroup', members: new Map(old.members), topics: new Map(old.topics), nextMessageId: 1 });
    return id;
  }

  failNext(count: number, failure: { code?: number; description?: string; retryAfter?: number; network?: boolean } = {}): void {
    this.failures.push({ count, code: failure.code ?? 400, description: failure.description ?? 'Bad Request: injected failure', retryAfter: failure.retryAfter, network: failure.network });
  }

  private chat(id: number | string): FakeChat {
    const c = this.chats.get(Number(id));
    if (!c) throw new Error('Bad Request: chat not found');
    return c;
  }

  // ─── Updates the bot receives ────────────────────────────────

  private entities(text: string): TgEntity[] {
    const out: TgEntity[] = [];
    for (const m of text.matchAll(/(^|\s)(\/[a-z0-9_]+(?:@[A-Za-z0-9_]+)?)/g)) {
      if (m.index === 0 && m[1] === '') out.push({ type: 'bot_command', offset: 0, length: m[2].length });
    }
    for (const m of text.matchAll(/@[A-Za-z0-9_]{3,}/g)) {
      if (!(m.index && text[m.index - 1] === '/') && !out.some((e) => m.index! >= e.offset && m.index! < e.offset + e.length)) out.push({ type: 'mention', offset: m.index!, length: m[0].length });
    }
    return out;
  }

  /** Someone posts in a chat. Returns the update and the message. */
  message(chatId: number, from: TgUser, text: string, opts: { replyTo?: number; topic?: number; photo?: string; document?: { name: string; mime: string; body: string }; anonymous?: boolean; at?: Date } = {}): { update: TgUpdate; message: TgMessage } {
    const isPrivate = chatId > 0;
    const chat = isPrivate ? null : this.chat(chatId);
    if (isPrivate) this.started.add(from.id);
    const id = chat ? chat.nextMessageId++ : this.privateSeq(chatId);
    const topic = opts.topic && chat?.is_forum ? opts.topic : undefined;
    const message: TgMessage = {
      message_id: id,
      chat: chat ? { id: chat.id, type: chat.type, title: chat.title, ...(chat.username ? { username: chat.username } : {}), is_forum: chat.is_forum } : { id: chatId, type: 'private', first_name: from.first_name },
      from: opts.anonymous ? { id: 1087968824, is_bot: true, first_name: 'Group', username: 'GroupAnonymousBot' } : from,
      ...(opts.anonymous && chat ? { sender_chat: { id: chat.id, type: chat.type, title: chat.title } } : {}),
      date: Math.floor((opts.at ?? this.now()).getTime() / 1_000),
      ...(topic ? { message_thread_id: topic, is_topic_message: true } : {}),
    };
    const entities = this.entities(text);
    if (opts.photo || opts.document) {
      if (text) Object.assign(message, { caption: text, caption_entities: entities });
      if (opts.photo) {
        const fileId = `photo-${chatId}-${id}`;
        this.files.set(fileId, { path: `photos/${fileId}.jpg`, body: opts.photo });
        message.photo = [{ file_id: fileId, file_unique_id: fileId, width: 800, height: 600, file_size: Buffer.byteLength(opts.photo) }];
      }
      if (opts.document) {
        const fileId = `doc-${chatId}-${id}`;
        this.files.set(fileId, { path: `documents/${opts.document.name}`, body: opts.document.body });
        message.document = { file_id: fileId, file_unique_id: fileId, file_name: opts.document.name, mime_type: opts.document.mime, file_size: Buffer.byteLength(opts.document.body) };
      }
    } else Object.assign(message, { text, entities });
    if (opts.replyTo) message.reply_to_message = this.find(chatId, opts.replyTo) ?? undefined;
    else if (topic) message.reply_to_message = this.topicRoot(chatId, topic);
    this.log.set(`${chatId}:${id}`, message);
    return { update: { update_id: this.updateId++, message }, message };
  }

  /** Every message the bot saw or sent, by chat and id. */
  private log = new Map<string, TgMessage>();
  private privateIds = new Map<number, number>();
  private privateSeq(chatId: number): number {
    const next = (this.privateIds.get(chatId) ?? 0) + 1;
    this.privateIds.set(chatId, next);
    return next;
  }

  private find(chatId: number, messageId: number): TgMessage | null {
    return this.log.get(`${chatId}:${messageId}`) ?? null;
  }

  /** In a forum, every message in a topic replies to the topic's first service message. */
  private topicRoot(chatId: number, topic: number): TgMessage {
    const chat = this.chat(chatId);
    return { message_id: topic, chat: { id: chatId, type: chat.type }, date: this.unixNow(), forum_topic_created: { name: chat.topics.get(topic) ?? `Topic ${topic}`, icon_color: 0x6fb9f0 } };
  }

  edit(chatId: number, messageId: number, text: string): TgUpdate {
    const m = this.find(chatId, messageId);
    if (!m) throw new Error('no such message');
    const edited = { ...m, text, entities: this.entities(text), edit_date: this.unixNow() };
    this.log.set(`${chatId}:${messageId}`, edited);
    return { update_id: this.updateId++, edited_message: edited };
  }

  /** Someone taps an inline button on one of the bot's messages. */
  press(from: TgUser, sent: TgSent, label: string): TgUpdate {
    const button = sent.keyboard.flat().find((b) => b.text === label);
    if (!button?.callback_data) throw new Error(`no button "${label}" on the message; it has ${sent.keyboard.flat().map((b) => b.text).join(', ')}`);
    const message = this.find(sent.chatId, sent.messageId)!;
    return { update_id: this.updateId++, callback_query: { id: `cq-${this.updateId}`, from, message, chat_instance: `ci${sent.chatId}`, data: button.callback_data } };
  }

  /** The bot's own membership changed: added, promoted, or removed. */
  botMembership(chatId: number, from: TgUser, status: TgChatMember['status']): TgUpdate {
    const chat = this.chat(chatId);
    const old = chat.members.get(this.bot.id) ?? chatMember(this.bot, 'left');
    if (status === 'left' || status === 'kicked') chat.members.delete(this.bot.id);
    else this.setMember(chatId, this.bot, status as 'member' | 'administrator');
    const current = { ...chatMember(this.bot, status), ...(status === 'kicked' ? { until_date: 0 } : {}) };
    return { update_id: this.updateId++, my_chat_member: { chat: { id: chat.id, type: chat.type, title: chat.title }, from, date: this.unixNow(), old_chat_member: old, new_chat_member: current } };
  }

  reaction(chatId: number, from: TgUser, messageId: number, before: string[], after: string[]): TgUpdate {
    const chat = this.chat(chatId);
    const r = (list: string[]) => list.map((emoji) => ({ type: 'emoji' as const, emoji }));
    return { update_id: this.updateId++, message_reaction: { chat: { id: chat.id, type: chat.type }, message_id: messageId, user: from, date: this.unixNow(), old_reaction: r(before), new_reaction: r(after) } };
  }

  /** The service message Telegram posts in the old group when it becomes a supergroup. */
  migrationNotice(oldId: number, newId: number, from: TgUser): TgUpdate {
    const chat = this.chat(oldId);
    return { update_id: this.updateId++, message: { message_id: chat.nextMessageId++, chat: { id: oldId, type: 'group', title: chat.title }, from, date: this.unixNow(), migrate_to_chat_id: newId } };
  }

  // ─── What the bot sent ───────────────────────────────────────

  inChat(chatId: number): TgSent[] {
    return this.sent.filter((s) => s.chatId === chatId && s.ephemeralTo === null);
  }

  last(chatId: number): TgSent {
    const list = this.inChat(chatId);
    if (!list.length) throw new Error(`the bot sent nothing to ${chatId}`);
    return list[list.length - 1];
  }

  // ─── The Bot API ─────────────────────────────────────────────

  readonly fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const file = url.match(/\/file\/bot[^/]+\/(.+)$/);
    if (file) {
      const f = [...this.files.values()].find((x) => x.path === file[1]);
      return f ? new Response(f.body) : new Response('not found', { status: 404 });
    }
    const method = url.split('/').pop() ?? '';
    if (!url.includes(`/bot${this.token}/`)) return this.reply({ ok: false, error_code: 401, description: 'Unauthorized' });
    this.calls.push(method);
    const p = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
    if (method in TG_SPEC.methods) {
      // Telegram itself ignores parameters it doesn't know; the fake refuses them, so a typo can't pass.
      const problems = tgParamErrors(method, p);
      if (problems.length) return this.reply({ ok: false, error_code: 400, description: `Bad Request: ${problems.join('; ')}` });
    }
    try {
      return this.reply({ ok: true, result: this.dispatch(method, p) });
    } catch (err) {
      if (err instanceof NetworkFailure) throw new TypeError('fetch failed');
      const description = err instanceof Error ? err.message : String(err);
      const code = Number(description.match(/^\[(\d+)\]/)?.[1] ?? 400);
      const retry = description.match(/retry after (\d+)/)?.[1];
      return this.reply({ ok: false, error_code: code, description: description.replace(/^\[\d+\] /, ''), ...(retry ? { parameters: { retry_after: Number(retry) } } : {}) });
    }
  };

  private reply(body: unknown): Response {
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }

  private member(chatId: number | string, userId: number): TgChatMember {
    const chat = this.chat(chatId);
    const m = chat.members.get(userId);
    if (!m) {
      const user = this.users.get(userId);
      if (!user) throw new Error('Bad Request: user not found');
      return chatMember(user, 'left');
    }
    return m;
  }

  private dispatch(method: string, p: Record<string, unknown>): unknown {
    switch (method) {
      case 'getMe':
        return { ...tgRequiredFlags('BotFullInfo'), ...this.bot, can_join_groups: true, can_read_all_group_messages: this.readsAll };
      case 'deleteWebhook':
      case 'setMyCommands':
        if (method === 'setMyCommands') this.commands.push({ scope: (p.scope as { type: string }).type, commands: p.commands as { command: string }[] });
        return true;
      case 'getUpdates':
        return [];
      case 'getChatMember':
        return this.member(p.chat_id as number, Number(p.user_id));
      case 'getChatAdministrators':
        return [...this.chat(p.chat_id as number).members.values()].filter((m) => m.status === 'creator' || m.status === 'administrator');
      case 'getChat': {
        const id = Number(p.chat_id);
        if (id > 0) {
          if (!this.started.has(id)) throw new Error('Bad Request: chat not found');
          return { id, type: 'private', first_name: this.users.get(id)?.first_name };
        }
        const { members: _m, topics: _t, nextMessageId: _n, ...chat } = this.chat(id);
        return chat;
      }
      case 'sendMessage':
        return this.sendMessage(p);
      case 'editMessageText':
        return this.editMessageText(p);
      case 'setMessageReaction': {
        const reaction = (p.reaction as { type: string; emoji: string }[] | undefined)?.[0];
        if (!this.chats.has(Number(p.chat_id))) throw new Error('Bad Request: chat not found');
        if (!reaction || !TG_REACTIONS.has(reaction.emoji)) throw new Error('Bad Request: REACTION_INVALID');
        this.reactions.push({ chatId: Number(p.chat_id), messageId: Number(p.message_id), emoji: reaction.emoji });
        return true;
      }
      case 'answerCallbackQuery':
        this.callbackAnswers.push({ id: String(p.callback_query_id), text: String(p.text ?? '') });
        return true;
      case 'getFile': {
        const f = this.files.get(String(p.file_id));
        if (!f) throw new Error('Bad Request: invalid file_id');
        return { file_id: p.file_id, file_unique_id: p.file_id, file_path: f.path, file_size: Buffer.byteLength(f.body) };
      }
      default:
        throw new Error(`[404] Not Found: method ${method}`);
    }
  }

  /** Throws an injected refusal now; an injected network failure is returned, to throw after the message went out. */
  private consumeFailure(): boolean {
    const f = this.failures[0];
    if (!f) return false;
    f.count--;
    if (f.count <= 0) this.failures.shift();
    if (f.network) return true;
    throw new Error(`[${f.code}] ${f.description}${f.retryAfter ? ` (retry after ${f.retryAfter})` : ''}`);
  }

  private sendMessage(p: Record<string, unknown>): TgMessage {
    const chatId = Number(p.chat_id);
    const html = String(p.text ?? '');
    const ephemeral = p.ephemeral_message_parameters as { receiver_user_id: number } | undefined;
    if (chatId > 0) {
      if (!this.started.has(chatId)) throw new Error("[403] Forbidden: bot can't initiate conversation with a user");
    } else {
      const chat = this.chat(chatId);
      const me = chat.members.get(this.bot.id);
      if (!me || me.status === 'left' || me.status === 'kicked') throw new Error('[403] Forbidden: bot is not a member of the group chat');
      if (p.message_thread_id && !chat.topics.has(Number(p.message_thread_id))) throw new Error('Bad Request: message thread not found');
    }
    const lostResponse = this.consumeFailure();
    if (!html.trim()) throw new Error('Bad Request: message text is empty');
    checkTelegramHtml(html);
    const text = unescape(html.replace(/<[^>]+>/g, ''));
    if (text.length > 4_096) throw new Error('Bad Request: message is too long');
    const markup = p.reply_markup as { inline_keyboard?: TgInlineButton[][]; force_reply?: boolean } | undefined;
    for (const b of markup?.inline_keyboard?.flat() ?? []) {
      if (b.callback_data && Buffer.byteLength(b.callback_data) > 64) throw new Error('Bad Request: BUTTON_DATA_INVALID');
    }
    const reply = p.reply_parameters as { message_id?: number; allow_sending_without_reply?: boolean } | undefined;
    const replyTarget = reply?.message_id ? this.find(chatId, reply.message_id) : null;
    if (reply?.message_id && !replyTarget && !reply.allow_sending_without_reply) throw new Error('Bad Request: message to be replied not found');
    const pinged = new Set<number>([...html.matchAll(/href="tg:\/\/user\?id=(\d+)"/g)].map((m) => Number(m[1])));
    if (chatId < 0) {
      for (const m of text.matchAll(/@([A-Za-z0-9_]{3,})/g)) {
        const hit = [...this.chat(chatId).members.values()].find((x) => x.user.username?.toLowerCase() === m[1].toLowerCase());
        if (hit) pinged.add(hit.user.id);
      }
    }
    const chat = chatId < 0 ? this.chat(chatId) : null;
    const id = chat ? chat.nextMessageId++ : this.privateSeq(chatId);
    const message: TgMessage = {
      message_id: ephemeral ? 0 : id,
      ...(ephemeral ? { ephemeral_message_id: id, receiver_user: this.users.get(ephemeral.receiver_user_id) ?? { id: ephemeral.receiver_user_id, is_bot: false, first_name: 'someone' } } : {}),
      chat: chat ? { id: chatId, type: chat.type, title: chat.title } : { id: chatId, type: 'private' },
      from: this.bot,
      date: this.unixNow(),
      text,
      ...(p.message_thread_id ? { message_thread_id: Number(p.message_thread_id), is_topic_message: true } : {}),
      ...(replyTarget ? { reply_to_message: replyTarget } : {}),
    };
    if (!ephemeral) this.log.set(`${chatId}:${id}`, message);
    this.sent.push({
      chatId,
      messageId: message.message_id,
      html,
      text,
      topicId: p.message_thread_id ? Number(p.message_thread_id) : null,
      replyTo: replyTarget?.message_id ?? null,
      keyboard: markup?.inline_keyboard ?? [],
      forceReply: Boolean(markup?.force_reply),
      pinged: [...pinged],
      ephemeralTo: ephemeral?.receiver_user_id ?? null,
      edits: 0,
    });
    // Posted, but the response never reached the bot.
    if (lostResponse) throw new NetworkFailure();
    return message;
  }

  private editMessageText(p: Record<string, unknown>): true {
    const chatId = Number(p.chat_id);
    const record = this.sent.find((s) => s.chatId === chatId && s.messageId === Number(p.message_id));
    if (!record) throw new Error('Bad Request: message to edit not found');
    const html = String(p.text ?? '');
    checkTelegramHtml(html);
    const text = unescape(html.replace(/<[^>]+>/g, ''));
    if (text.length > 4_096) throw new Error('Bad Request: MESSAGE_TOO_LONG');
    const markup = p.reply_markup as { inline_keyboard?: TgInlineButton[][] } | undefined;
    if (record.html === html && JSON.stringify(record.keyboard) === JSON.stringify(markup?.inline_keyboard ?? [])) throw new Error('Bad Request: message is not modified');
    record.html = html;
    record.text = text;
    record.keyboard = markup?.inline_keyboard ?? [];
    record.edits++;
    const logged = this.find(chatId, record.messageId);
    if (logged) logged.text = text;
    return true;
  }
}

class NetworkFailure extends Error {}
