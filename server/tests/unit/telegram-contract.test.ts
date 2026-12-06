import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWED_UPDATES, TelegramApi, type TgUpdate } from '../../src/adapters/telegram/api';
import { entitiesToMarkdown, toPlatformMessage, topicOf } from '../../src/adapters/telegram/normalize';
import { memberFromTelegram, TelegramCommunity } from '../../src/adapters/telegram/platform';
import { registerCommands, startPoller } from '../../src/adapters/telegram/poller';
import { renderCard, renderKeyboard, renderText, visibleLength } from '../../src/adapters/telegram/render';
import { COMMANDS } from '../../src/core/commands';
import type { Ctx } from '../../src/core/context';
import { FakeTelegram } from '../../src/fakes/fakeTelegram';
import { TG_SPEC, tgParamErrors, tgRequiredFlags, tgTypeErrors } from '../../src/fakes/telegramSpec';

/**
 * Contract tests against the official Bot API reference (Bot API 10.5, vendored in
 * tests/fixtures/platform-specs): every method and parameter the bot sends, every update field it
 * reads, Telegram's limits, and its HTML parse mode. Sample updates are built from the reference's
 * own types and checked against them before the parser sees them. FakeTelegram is held to the same
 * reference, so the simulator can't drift from Telegram.
 */

const SERVER = join(import.meta.dirname, '../..');
const TOKEN = '7700000001:AAH-contract-test';
const none = { allowedUserIds: [], names: new Map<string, string>() };
const bot = { id: '7700000001', username: 'folktender_bot' };
const T = TG_SPEC.types;
const fieldsOf = (...types: string[]) => new Set(types.flatMap((t) => Object.keys(T[t].fields)));

// ─── Spec-shaped objects ────────────────────────────────────────

const group = { id: -1001234567890, type: 'supergroup' as const, title: 'Hopper', is_forum: true };
const nina = { id: 111, is_bot: false, first_name: 'Nina', username: 'nina_k' };
const owner = { id: 222, is_bot: false, first_name: 'Ada', last_name: 'L' };
const botUser = { id: 7700000001, is_bot: true, first_name: 'Folktender', username: 'folktender_bot' };
const at = 1_795_000_000;
const admin = (user: typeof nina, canPromote: boolean) => ({ ...tgRequiredFlags('ChatMemberAdministrator'), status: 'administrator', user, can_manage_chat: true, can_promote_members: canPromote });

/** A message in a forum topic: it "replies" to the topic's service message, which isn't a reply. */
const topicRoot = { message_id: 40, date: at - 100, chat: group, from: owner, message_thread_id: 40, forum_topic_created: { name: 'Bugs', icon_color: 7322096 } };

describe('The bot calls only documented Bot API methods, with documented parameters', () => {
  it('names only methods the reference has, in every file of the adapter', () => {
    const dir = join(SERVER, 'src/adapters/telegram');
    const used = new Set<string>();
    for (const file of readdirSync(dir)) {
      for (const m of readFileSync(join(dir, file), 'utf8').matchAll(/call(?:<[^>]*>)?\(\s*'([A-Za-z]+)'/g)) used.add(m[1]);
    }
    expect([...used].sort()).toEqual(['answerCallbackQuery', 'deleteWebhook', 'editMessageText', 'getChat', 'getChatAdministrators', 'getChatMember', 'getFile', 'getMe', 'getUpdates', 'sendMessage', 'setMessageReaction', 'setMyCommands']);
    for (const method of used) expect(TG_SPEC.methods[method], method).toBeDefined();
  });

  it('sends every request as JSON the reference accepts', async () => {
    const calls: { method: string; url: string; params: Record<string, unknown>; contentType: string }[] = [];
    const results: Record<string, unknown> = {
      getMe: { ...tgRequiredFlags('BotFullInfo'), ...botUser, can_join_groups: true, can_read_all_group_messages: true },
      getUpdates: [],
      getChatMember: { status: 'member', user: nina },
      getChatAdministrators: [{ status: 'creator', user: owner, is_anonymous: false }, admin(nina, true)],
      getChat: { id: group.id, type: 'supergroup', title: 'Hopper' },
      sendMessage: { message_id: 9, date: at, chat: group, from: botUser, text: 'x' },
      getFile: { file_id: 'f1', file_unique_id: 'u1', file_size: 3, file_path: 'documents/file_1.log' },
    };
    const fetchFn = async (url: string, init?: RequestInit) => {
      if (url.includes('/file/bot')) return new Response('log');
      const method = url.split('/').pop()!;
      calls.push({ method, url, params: JSON.parse(String(init?.body ?? '{}')), contentType: new Headers(init?.headers).get('content-type') ?? '' });
      // A long poll waits; answering at once would spin the poller on microtasks and starve the timers.
      if (method === 'getUpdates') await new Promise((r) => setTimeout(r, 5));
      return Response.json({ ok: true, result: method in results ? results[method] : true });
    };
    const api = new TelegramApi(TOKEN, fetchFn);
    const community = new TelegramCommunity(api, { id: 'c1', platform: 'telegram', externalId: String(group.id), name: 'Hopper', meta: { isForum: true, topics: { '40': 'Bugs' } } });

    await api.getMe();
    await api.getUpdates(12, 30);
    await api.getChat(group.id);
    await community.getMember('111');
    await community.listAdmins();
    const card = { title: 'Bug: export fails', description: 'It **fails** for <@111>', fields: [{ name: 'Reporter', value: '@nina_k' }], footer: 'Folktender', url: 'https://linear.app/x/1' };
    await community.send({ channelId: `${group.id}/40`, content: 'Thanks <@111>!', replyToMessageId: `${group.id}:41`, allowedUserIds: ['111'], nonce: 'n1', embeds: [card], buttons: [{ label: 'Create issue', style: 'primary', customId: 'clxyz0000000000000000abcd:create' }, { label: 'Open', style: 'link', url: 'https://linear.app/x/1' }] });
    await community.send({ channelId: '222', content: '**Answer the question**\nReply to this message.', allowedUserIds: [], nonce: 'n2', forceReply: true });
    await community.editMessage(String(group.id), `${group.id}:9`, { content: 'edited', buttons: [] });
    await community.react(String(group.id), `${group.id}:41`, '👀');
    await community.downloadFile('tg-file:f1', 1_000);
    await api.answerCallbackQuery('cq1', 'x'.repeat(500));
    await registerCommands(api);
    const poller = startPoller({} as Ctx, api, { timeoutSec: 1 });
    await new Promise((r) => setTimeout(r, 20));
    await poller.stop();

    const methods = new Set(calls.map((c) => c.method));
    expect(methods).toEqual(new Set(['getMe', 'getUpdates', 'getChat', 'getChatMember', 'getChatAdministrators', 'sendMessage', 'editMessageText', 'setMessageReaction', 'getFile', 'answerCallbackQuery', 'setMyCommands', 'deleteWebhook']));
    for (const c of calls) {
      expect(c.url).toBe(`https://api.telegram.org/bot${TOKEN}/${c.method}`);
      expect(c.contentType).toBe('application/json');
      expect(tgParamErrors(c.method, c.params), `${c.method} ${JSON.stringify(c.params)}`).toEqual([]);
    }
    const [topicSend, privateSend] = calls.filter((c) => c.method === 'sendMessage');
    expect(topicSend.params).toMatchObject({ chat_id: String(group.id), message_thread_id: 40, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_parameters: { message_id: 41, allow_sending_without_reply: true } });
    expect(privateSend.params.reply_markup).toEqual({ force_reply: true });
    expect(calls.find((c) => c.method === 'setMessageReaction')!.params.reaction).toEqual([{ type: 'emoji', emoji: '👀' }]);
    expect((calls.find((c) => c.method === 'answerCallbackQuery')!.params.text as string).length).toBeLessThanOrEqual(200);
  });

  it('asks for update types that exist, and registers commands Telegram accepts', async () => {
    const updateFields = fieldsOf('Update');
    for (const u of ALLOWED_UPDATES) expect(updateFields.has(u), u).toBe(true);
    // chat_member and message_reaction must be named in allowed_updates to arrive at all.
    expect(ALLOWED_UPDATES).toEqual(expect.arrayContaining(['chat_member', 'message_reaction']));

    const sent: { commands: { command: string; description: string }[]; scope: { type: string } }[] = [];
    await registerCommands({ setMyCommands: async (commands: never, scope: never) => void sent.push({ commands, scope }) } as unknown as TelegramApi);
    expect(sent.map((s) => s.scope.type)).toEqual(['all_group_chats', 'all_private_chats']);
    for (const s of sent) {
      expect(tgParamErrors('setMyCommands', s)).toEqual([]);
      for (const c of s.commands) {
        expect(c.command).toMatch(/^[a-z0-9_]{1,32}$/);
        expect(c.description.length).toBeGreaterThanOrEqual(1);
        expect(c.description.length).toBeLessThanOrEqual(256);
      }
    }
    expect(sent[0].commands.map((c) => c.command).sort()).toEqual(COMMANDS.map((c) => c.name.replace(/-/g, '_')).sort());
  });

  it('reacts with an emoji Telegram allows, and counts thumbs Telegram sends', () => {
    for (const e of ['👀', '👍', '👎']) expect(TG_SPEC.reactionEmoji).toContain(e);
  });

  it('keeps callback data within 64 bytes, and drops a button that would not fit', () => {
    const rows = renderKeyboard([
      { label: 'Create issue', style: 'primary', customId: 'clxyz0000000000000000abcd:edit_create' },
      { label: 'Too long', style: 'primary', customId: `${'x'.repeat(60)}:create` },
      { label: 'Docs', style: 'link', url: 'https://docs.example.com/' },
      { label: 'Bad link', style: 'link', url: 'javascript:alert(1)' },
    ]);
    const buttons = rows.flat();
    expect(buttons.map((b) => b.text)).toEqual(['Create issue', 'Docs']);
    for (const b of buttons) {
      expect(tgTypeErrors('InlineKeyboardButton', b)).toEqual([]);
      if (b.callback_data) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
    }
    // Setup's number buttons: "lc:<24-character code>:<n>".
    expect(Buffer.byteLength(`lc:${'A'.repeat(24)}:99`)).toBeLessThanOrEqual(64);
  });
});

describe('Updates as the reference defines them, read by the adapter', () => {
  /** Each sample is checked against the reference first, so the parser sees only real shapes. */
  const valid = (u: unknown): TgUpdate => {
    expect(tgTypeErrors('Update', u)).toEqual([]);
    return u as TgUpdate;
  };

  it('reads a member’s message with mentions, a text link and a person without a username, counting UTF-16 offsets', () => {
    const text = '🐛 @folktender_bot see docs, ask Ada';
    const u = valid({
      update_id: 1,
      message: {
        message_id: 41, date: at, chat: group, from: nina, text,
        entities: [
          { type: 'mention', offset: 3, length: 15 },
          { type: 'text_link', offset: 23, length: 4, url: 'https://docs.example.com/' },
          { type: 'text_mention', offset: 33, length: 3, user: owner },
        ],
      },
    });
    const m = toPlatformMessage(u.message!, bot)!;
    expect(m).toMatchObject({ id: `${group.id}:41`, channelId: String(group.id), authorId: '111', authorName: 'Nina', mentionsBot: true, referenceMessageId: null });
    expect(m.content).toBe('🐛 @folktender_bot see [docs](https://docs.example.com/), ask <@222>');
    expect(entitiesToMarkdown(text, [])).toBe(text);
  });

  it('treats a forum topic as a channel, and a reply in a plain group’s thread as a reply', () => {
    const inTopic = valid({ update_id: 2, message: { message_id: 42, date: at, chat: group, from: nina, text: 'crash on export', message_thread_id: 40, is_topic_message: true, reply_to_message: topicRoot } });
    expect(topicOf(inTopic.message!)).toBe(40);
    expect(toPlatformMessage(inTopic.message!, bot)).toMatchObject({ channelId: `${group.id}/40`, referenceMessageId: null });

    const plain = { id: -1009876543210, type: 'supergroup', title: 'Plain' };
    const parent = { message_id: 50, date: at - 5, chat: plain, from: owner, text: 'what broke?' };
    const reply = valid({ update_id: 3, message: { message_id: 51, date: at, chat: plain, from: nina, text: 'export', message_thread_id: 50, reply_to_message: parent } });
    expect(topicOf(reply.message!)).toBeNull();
    expect(toPlatformMessage(reply.message!, bot)).toMatchObject({ channelId: '-1009876543210', referenceMessageId: '-1009876543210:50' });
  });

  it('reads captions, photos and documents', () => {
    const u = valid({
      update_id: 4,
      message: {
        message_id: 43, date: at, chat: group, from: nina, caption: 'screenshot @folktender_bot', caption_entities: [{ type: 'mention', offset: 11, length: 15 }],
        photo: [{ file_id: 'small', file_unique_id: 's', width: 90, height: 60, file_size: 1_000 }, { file_id: 'big', file_unique_id: 'b', width: 1280, height: 853, file_size: 90_000 }],
        document: { file_id: 'doc', file_unique_id: 'd', file_name: 'app.log', mime_type: 'text/plain', file_size: 2_000 },
      },
    });
    const m = toPlatformMessage(u.message!, bot)!;
    expect(m.mentionsBot).toBe(true);
    expect(m.attachments.map((a) => a.url)).toEqual(['tg-file:big', 'tg-file:doc']);
  });

  it('marks anonymous admins and the linked channel as the team', () => {
    const anon = valid({ update_id: 5, message: { message_id: 44, date: at, chat: group, from: { id: 1087968824, is_bot: true, first_name: 'Group', username: 'GroupAnonymousBot' }, sender_chat: group, text: 'v2 is out' } });
    expect(toPlatformMessage(anon.message!, bot)).toMatchObject({ authorId: `chat:${group.id}`, authorRole: 'team', authorIsBot: false });
    const channel = { id: -1005555555555, type: 'channel', title: 'Hopper News' };
    const fwd = valid({ update_id: 6, message: { message_id: 45, date: at, chat: group, from: { id: 777000, is_bot: false, first_name: 'Telegram' }, sender_chat: channel, is_automatic_forward: true, text: 'Release notes' } });
    expect(toPlatformMessage(fwd.message!, bot)).toMatchObject({ authorId: 'chat:-1005555555555', authorName: 'Hopper News', authorRole: 'team' });
  });

  it('skips an ephemeral command, whose message_id is 0, and service messages', () => {
    const eph = valid({ update_id: 7, message: { message_id: 0, ephemeral_message_id: 3, date: at, chat: group, from: nina, text: '/cm_status@folktender_bot', entities: [{ type: 'bot_command', offset: 0, length: 25 }] } });
    expect(toPlatformMessage(eph.message!, bot)).toBeNull();
    const migrated = valid({ update_id: 8, message: { message_id: 46, date: at, chat: { id: -4001234, type: 'group', title: 'Old' }, from: owner, migrate_to_chat_id: -1001234567891 } });
    expect(toPlatformMessage(migrated.message!, bot)).toBeNull();
    expect(valid({ update_id: 9, edited_message: { message_id: 41, date: at, edit_date: at + 9, chat: group, from: nina, text: 'edited' } }).edited_message?.edit_date).toBe(at + 9);
  });

  it('reads button presses, from a message the bot can see or one it no longer can', () => {
    const shown = valid({ update_id: 10, callback_query: { id: '4382bfdwdsb323b2d9', from: owner, chat_instance: '-8237433', data: 'card1:approve', message: { message_id: 9, date: at, chat: { id: 222, type: 'private', first_name: 'Ada' }, from: botUser, text: 'card', reply_markup: { inline_keyboard: [[{ text: 'Approve', callback_data: 'card1:approve' }]] } } } });
    expect(shown.callback_query?.message?.chat.id).toBe(222);
    // An inaccessible message has date 0 and only its chat and id: still enough to find the card.
    const old = valid({ update_id: 11, callback_query: { id: '4382bfdwdsb323b2da', from: owner, chat_instance: '-8237433', data: 'card1:approve', message: { chat: { id: 222, type: 'private' }, message_id: 9, date: 0 } } });
    expect(old.callback_query?.message?.chat.id).toBe(222);
  });

  it('reads the bot’s own membership, admins, and reactions', () => {
    const promoted = valid({ update_id: 12, my_chat_member: { chat: group, from: owner, date: at, old_chat_member: { status: 'member', user: botUser }, new_chat_member: admin(botUser as never, false) } });
    expect(promoted.my_chat_member?.new_chat_member.status).toBe('administrator');
    const kicked = valid({ update_id: 13, my_chat_member: { chat: group, from: owner, date: at, old_chat_member: { status: 'member', user: botUser }, new_chat_member: { status: 'kicked', user: botUser, until_date: 0 } } });
    expect(kicked.my_chat_member?.new_chat_member.status).toBe('kicked');
    const left = valid({ update_id: 14, chat_member: { chat: group, from: owner, date: at, old_chat_member: admin(nina, true), new_chat_member: { status: 'left', user: nina } } });
    expect(memberFromTelegram(left.chat_member!.old_chat_member)).toMatchObject({ userId: '111', canManageGuild: true, isTeam: true });
    expect(memberFromTelegram(left.chat_member!.new_chat_member)).toBeNull();
    expect(memberFromTelegram({ status: 'creator', user: owner, is_anonymous: false } as never)).toMatchObject({ canManageGuild: true });
    expect(memberFromTelegram(admin(nina, false) as never)).toMatchObject({ canManageGuild: false, isTeam: true });

    const reacted = valid({ update_id: 15, message_reaction: { chat: group, message_id: 9, user: nina, date: at, old_reaction: [], new_reaction: [{ type: 'emoji', emoji: '👍' }, { type: 'custom_emoji', custom_emoji_id: '5368324170671202286' }] } });
    expect(reacted.message_reaction?.new_reaction).toHaveLength(2);
    // Anonymous reactions come from a chat, without a user; the handler skips them.
    const anonymous = valid({ update_id: 16, message_reaction: { chat: group, message_id: 9, actor_chat: group, date: at, old_reaction: [], new_reaction: [{ type: 'emoji', emoji: '👎' }] } });
    expect(anonymous.message_reaction?.user).toBeUndefined();
  });

  it('declares only fields the reference has on the adapter’s types', () => {
    const declared: Record<string, string[]> = {};
    const api = readFileSync(join(SERVER, 'src/adapters/telegram/api.ts'), 'utf8');
    for (const [, name, body] of api.matchAll(/export interface (Tg\w+)[^{]*\{([\s\S]*?)\n\}/g)) declared[name] = [...body.matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]);
    const specFor: Record<string, string[]> = {
      TgUser: ['User'], TgChat: ['Chat'], TgEntity: ['MessageEntity'], TgPhotoSize: ['PhotoSize'], TgDocument: ['Document'], TgMessage: ['Message'], TgCallbackQuery: ['CallbackQuery'],
      TgChatMember: ['ChatMemberOwner', 'ChatMemberAdministrator', 'ChatMemberMember', 'ChatMemberRestricted', 'ChatMemberLeft', 'ChatMemberBanned'], TgChatMemberUpdated: ['ChatMemberUpdated'],
      TgReaction: ['ReactionTypeEmoji', 'ReactionTypeCustomEmoji', 'ReactionTypePaid'], TgMessageReaction: ['MessageReactionUpdated'], TgUpdate: ['Update'], TgInlineButton: ['InlineKeyboardButton'], TgMe: ['BotFullInfo'],
    };
    expect(Object.keys(declared).sort()).toEqual(Object.keys(specFor).sort());
    for (const [name, fields] of Object.entries(declared)) {
      const known = fieldsOf(...specFor[name]);
      expect(fields.filter((f) => !known.has(f)), name).toEqual([]);
    }
  });
});

describe('HTML parse mode, as the reference defines it', () => {
  const TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'a', 'code', 'pre', 'blockquote', 'tg-spoiler', 'span', 'tg-emoji', 'tg-time']);
  /** Tags must be supported and nest; only &lt; &gt; &amp; &quot; and numeric entities; links to http(s) or a user. */
  function htmlErrors(html: string): string[] {
    const errors: string[] = [];
    const open: string[] = [];
    for (const [, close, tag, attrs] of html.matchAll(/<(\/?)([a-z-]+)([^>]*)>/g)) {
      if (!TAGS.has(tag)) errors.push(`unsupported <${tag}>`);
      if (close) {
        if (open.pop() !== tag) errors.push(`</${tag}> closes the wrong tag`);
      } else {
        open.push(tag);
        if (tag === 'a' && !/^ href="(https?:\/\/[^"]+|tg:\/\/user\?id=\d+)"$/.test(attrs)) errors.push(`bad link${attrs}`);
      }
    }
    if (open.length) errors.push(`unclosed <${open.join('>, <')}>`);
    const text = html.replace(/<\/?[a-z-]+[^>]*>/g, '');
    if (/[<>]/.test(text)) errors.push('a bare < or >');
    for (const [entity] of text.matchAll(/&[^;\s]*;?/g)) if (!/^&(lt|gt|amp|quot|#\d+|#x[0-9a-f]+);$/i.test(entity)) errors.push(`entity ${entity}`);
    return errors;
  }

  const hostile = [
    '**a __b** c__',
    '~~a **b~~ c**',
    '__a ~~b__ c~~',
    '**bold `code` bold** and `<b>` and &amp; & <i>',
    '<a href="javascript:alert(1)">x</a> [x](javascript:alert(1)) [ok](https://example.com/?a=1&b="2")',
    '> quote **with\n> bold** across lines\n-# small __under\nline__',
    '# heading <@111> @everyone @nina_k',
    '\u0000 0 \u0000 ** ** __ ~~',
    '[a](https://x.test/) **[b](https://y.test/)**',
  ];

  it('always produces markup Telegram parses', () => {
    const opts = { allowedUserIds: ['111'], names: new Map([['111', 'Nina <script>']]) };
    for (const input of hostile) expect(htmlErrors(renderText(input, opts)), input).toEqual([]);
    for (const input of hostile) expect(htmlErrors(renderCard({ title: input, description: input, fields: [{ name: input, value: input }], footer: input, url: 'https://x.test/' }, opts)), input).toEqual([]);
  });

  it('keeps formatting that nests, and drops only formatting whose markers cross', () => {
    expect(renderText('**bold** __under__ ~~gone~~', none)).toBe('<b>bold</b> <u>under</u> <s>gone</s>');
    expect(renderText('**a __b** c__', none)).toBe('**a __b** c__');
  });

  it('fits 4,096 characters after entity parsing', () => {
    const big = `${'@a <b>&amp; '.repeat(800)}`;
    const html = renderCard({ title: big, description: big, fields: Array.from({ length: 8 }, () => ({ name: big, value: big })), footer: big }, none);
    expect(visibleLength(html)).toBeLessThanOrEqual(4_096);
    expect(htmlErrors(html)).toEqual([]);
  });
});

describe('FakeTelegram speaks the reference’s shapes and refuses what it doesn’t define', () => {
  const setup = () => {
    const now = new Date('2026-11-27T10:00:00Z');
    const tg = new FakeTelegram(() => now);
    const ada = tg.user(222, 'Ada', 'ada');
    const ninaU = tg.user(111, 'Nina', 'nina_k');
    const chat = tg.addGroup('Hopper', { forum: true, username: 'hopper' });
    const topic = tg.addTopic(chat, 'Bugs');
    tg.setMember(chat, ada, 'creator');
    tg.setMember(chat, ninaU, 'administrator', { canPromote: true });
    tg.addBotTo(chat, 'administrator');
    return { tg, ada, nina: ninaU, chat, topic };
  };
  const call = async (tg: FakeTelegram, method: string, params: Record<string, unknown> = {}) =>
    (await (await tg.fetch(`${tg.base}/bot${tg.token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params) })).json()) as { ok: boolean; result?: unknown; description?: string };

  it('sends updates the reference allows', async () => {
    const { tg, ada, nina, chat, topic } = setup();
    const first = tg.message(chat, nina, 'hello @cm_test_bot');
    const updates: TgUpdate[] = [
      first.update,
      tg.message(chat, nina, 'in a topic', { topic }).update,
      tg.message(chat, nina, 'with a photo', { photo: 'jpeg' }).update,
      tg.message(chat, nina, 'with a log', { document: { name: 'a.log', mime: 'text/plain', body: 'x' } }).update,
      tg.message(chat, ada, 'anonymous', { anonymous: true }).update,
      tg.message(222, ada, '/start abc').update,
      tg.edit(chat, first.message.message_id, 'edited'),
      tg.botMembership(chat, ada, 'administrator'),
      tg.botMembership(chat, ada, 'kicked'),
      tg.reaction(chat, nina, 1, [], ['👍']),
      tg.migrationNotice(chat, tg.migrate(chat), ada),
    ];
    await call(tg, 'sendMessage', { chat_id: 222, text: 'pick', reply_markup: { inline_keyboard: [[{ text: '1', callback_data: 'lc:x:1' }]] } });
    updates.push(tg.press(ada, tg.last(222), '1'));
    for (const u of updates) expect(tgTypeErrors('Update', u), JSON.stringify(u)).toEqual([]);
  });

  it('answers with results the reference allows', async () => {
    const { tg, nina, chat } = setup();
    expect(tgTypeErrors('BotFullInfo', (await call(tg, 'getMe')).result)).toEqual([]);
    expect(tgTypeErrors('ChatMember', (await call(tg, 'getChatMember', { chat_id: chat, user_id: nina.id })).result)).toEqual([]);
    expect(tgTypeErrors('Array of ChatMember', (await call(tg, 'getChatAdministrators', { chat_id: chat })).result)).toEqual([]);
    const sent = await call(tg, 'sendMessage', { chat_id: chat, text: 'hi', parse_mode: 'HTML' });
    expect(tgTypeErrors('Message', sent.result)).toEqual([]);
    const eph = await call(tg, 'sendMessage', { chat_id: chat, text: 'only you', ephemeral_message_parameters: { receiver_user_id: nina.id } });
    expect(tgTypeErrors('Message', eph.result)).toEqual([]);
    expect(eph.result).toMatchObject({ message_id: 0, ephemeral_message_id: expect.any(Number), receiver_user: { id: nina.id } });
    tg.message(chat, nina, 'doc', { document: { name: 'a.log', mime: 'text/plain', body: 'x' } });
    const fileId = [...tg.files.keys()][0];
    expect(tgTypeErrors('File', (await call(tg, 'getFile', { file_id: fileId })).result)).toEqual([]);
  });

  it('refuses parameters, shapes and reactions the reference doesn’t define', async () => {
    const { tg, chat } = setup();
    expect(await call(tg, 'sendMessage', { chat_id: chat, text: 'hi', disable_web_page_preview: true })).toMatchObject({ ok: false, description: expect.stringContaining('not a parameter of sendMessage') });
    expect(await call(tg, 'sendMessage', { chat_id: chat })).toMatchObject({ ok: false, description: expect.stringContaining('sendMessage.text: required') });
    expect(await call(tg, 'sendMessage', { chat_id: chat, text: 'hi', reply_parameters: { message_id: '3' } })).toMatchObject({ ok: false, description: expect.stringContaining('expected an integer') });
    expect(await call(tg, 'setMyCommands', { commands: [{ command: 'x', description: 'y', hidden: true }] })).toMatchObject({ ok: false });
    expect(await call(tg, 'setMessageReaction', { chat_id: chat, message_id: 1, reaction: [{ type: 'emoji', emoji: '🦀' }] })).toMatchObject({ ok: false, description: expect.stringContaining('REACTION_INVALID') });
  });
});
