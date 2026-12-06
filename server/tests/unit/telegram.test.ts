import { describe, expect, it } from 'vitest';
import { channelKey, migrateChannelKey, parseChannelKey, parseMessageKey, telegramMessageUrl } from '../../src/adapters/telegram/ids';
import { entitiesToMarkdown, toPlatformMessage } from '../../src/adapters/telegram/normalize';
import { memberFromTelegram } from '../../src/adapters/telegram/platform';
import { renderCard, renderKeyboard, renderText } from '../../src/adapters/telegram/render';
import type { TgMessage } from '../../src/adapters/telegram/api';
import { checkTelegramHtml } from '../../src/fakes/fakeTelegram';

const none = { allowedUserIds: [], names: new Map<string, string>() };
const bot = { id: '77', username: 'cm_bot' };
const group = { id: -1001234567890, type: 'supergroup' as const, title: 'Hopper' };

describe('telegram ids', () => {
  it('qualifies message ids by chat and topics by group', () => {
    expect(parseMessageKey('-1001234567890:42')).toEqual({ chatId: '-1001234567890', messageId: 42 });
    expect(channelKey(-100123, 7)).toBe('-100123/7');
    expect(parseChannelKey('-100123/7')).toEqual({ chatId: '-100123', topicId: 7 });
    expect(parseChannelKey('9001')).toEqual({ chatId: '9001', topicId: null });
  });
  it('moves channel keys to an upgraded group', () => {
    expect(migrateChannelKey('-555/3', '-555', '-100999')).toBe('-100999/3');
    expect(migrateChannelKey('-777', '-555', '-100999')).toBe('-777');
  });
  it('links supergroup and public messages, not basic groups', () => {
    expect(telegramMessageUrl('-1001234567890', '-1001234567890:42')).toBe('https://t.me/c/1234567890/42');
    expect(telegramMessageUrl('-1001234567890/7', '-1001234567890:42')).toBe('https://t.me/c/1234567890/7/42');
    expect(telegramMessageUrl('-1001234567890', '-1001234567890:42', 'hopper')).toBe('https://t.me/hopper/42');
    expect(telegramMessageUrl('-555', '-555:42')).toBe('');
  });
});

describe('renderText', () => {
  it('escapes everything a member or the model wrote', () => {
    const html = renderText('<b>hi</b> & <script>x</script> 1 < 2', none);
    expect(html).toBe('&lt;b&gt;hi&lt;/b&gt; &amp; &lt;script&gt;x&lt;/script&gt; 1 &lt; 2');
    checkTelegramHtml(html);
  });
  it('pings only allowed ids, by name', () => {
    const html = renderText('<@1> and <@2> and <@chat:-100>', { allowedUserIds: ['1'], names: new Map([['1', 'Ana'], ['2', 'Ben <x>']]) });
    expect(html).toBe('<a href="tg://user?id=1">Ana</a> and Ben &lt;x&gt; and someone');
  });
  it('breaks every @username, which Telegram would ping', () => {
    expect(renderText('ask @raj_dev or mail a@b.co', none)).toBe('ask @​raj_dev or mail a@​b.co');
  });
  it('turns markdown into tags and only http(s) links into links', () => {
    const html = renderText('**Bold** [docs](https://x.dev/a?b=1&c=2) [bad](javascript:void) `a<b`\n> quoted\n> more\n-# 🤖 Automated reply', none);
    expect(html).toBe('<b>Bold</b> <a href="https://x.dev/a?b=1&amp;c=2">docs</a> bad <code>a&lt;b</code>\n<blockquote>quoted\nmore</blockquote>\n<i>🤖 Automated reply</i>');
    checkTelegramHtml(html);
  });
  it("can't be tricked by placeholders or unbalanced markdown", () => {
    const html = renderText('\u00000\u0000 **open `code** x`', none);
    checkTelegramHtml(html);
  });
});

describe('cards', () => {
  it('render as one valid message with buttons two to a row', () => {
    const html = renderCard({ title: '#1 🐞 Bug: <x>', description: '> quote\n— Ana · [link](https://t.me/c/1/2)', fields: [{ name: 'Reporters', value: '2' }], footer: 'Answer it' }, none);
    checkTelegramHtml(html);
    expect(html.startsWith('<b>#1 🐞 Bug: &lt;x&gt;</b>')).toBe(true);
    const rows = renderKeyboard([
      { customId: 'c:create', label: 'Create', style: 'primary' },
      { customId: 'c:skip', label: 'Skip', style: 'secondary' },
      { customId: 'x'.repeat(70), label: 'Too long', style: 'secondary' },
      { customId: '', label: 'Open', style: 'link', url: 'https://example.com' },
    ]);
    expect(rows).toEqual([[{ text: 'Create', callback_data: 'c:create' }, { text: 'Skip', callback_data: 'c:skip' }], [{ text: 'Open', url: 'https://example.com' }]]);
  });
});

describe('toPlatformMessage', () => {
  const base = { message_id: 42, chat: group, date: 1_700_000_000, from: { id: 5, is_bot: false, first_name: 'Ana', last_name: 'Lee' } } satisfies TgMessage;
  it('qualifies ids and reads mentions of the bot', () => {
    const pm = toPlatformMessage({ ...base, text: 'hey @cm_bot help', entities: [{ type: 'mention', offset: 4, length: 7 }] }, bot)!;
    expect(pm).toMatchObject({ id: '-1001234567890:42', channelId: '-1001234567890', threadId: null, authorId: '5', authorName: 'Ana Lee', mentionsBot: true });
  });
  it('treats a topic as a channel and its first message as no reply', () => {
    const pm = toPlatformMessage({ ...base, text: 'hi there friends', message_thread_id: 7, is_topic_message: true, reply_to_message: { message_id: 7, chat: group, date: 0, forum_topic_created: { name: 'Help' } } }, bot)!;
    expect(pm.channelId).toBe('-1001234567890/7');
    expect(pm.referenceMessageId).toBeNull();
  });
  it('marks anonymous admins and the linked channel as team', () => {
    const anon = toPlatformMessage({ ...base, from: { id: 1087968824, is_bot: true, first_name: 'Group' }, sender_chat: group, text: 'release is out' }, bot)!;
    expect(anon).toMatchObject({ authorId: `chat:${group.id}`, authorIsBot: false, authorRole: 'team' });
  });
  it('skips service and ephemeral messages, keeps captions and photos', () => {
    expect(toPlatformMessage({ ...base, forum_topic_created: { name: 'x' } }, bot)).toBeNull();
    expect(toPlatformMessage({ ...base, message_id: 0, ephemeral_message_id: 3, text: '/cm_status' }, bot)).toBeNull();
    const photo = toPlatformMessage({ ...base, caption: 'broken', photo: [{ file_id: 'small', file_unique_id: 's', width: 1, height: 1, file_size: 10 }, { file_id: 'big', file_unique_id: 'b', width: 9, height: 9, file_size: 900 }] }, bot)!;
    expect(photo.content).toBe('broken');
    expect(photo.attachments).toEqual([{ url: 'tg-file:big', name: 'photo.jpg', contentType: 'image/jpeg', size: 900 }]);
  });
  it('keeps text mentions and links in the stored format', () => {
    expect(entitiesToMarkdown('thanks Ana see docs', [{ type: 'text_mention', offset: 7, length: 3, user: { id: 9, is_bot: false, first_name: 'Ana' } }, { type: 'text_link', offset: 15, length: 4, url: 'https://x.dev' }])).toBe('thanks <@9> see [docs](https://x.dev)');
  });
});

describe('memberFromTelegram', () => {
  const user = { id: 1, first_name: 'A' };
  it('lets the creator and admins who can add admins manage; every admin is team', () => {
    expect(memberFromTelegram({ status: 'creator', user })).toMatchObject({ canManageGuild: true, isTeam: true });
    expect(memberFromTelegram({ status: 'administrator', user, can_promote_members: true })).toMatchObject({ canManageGuild: true, isTeam: true });
    expect(memberFromTelegram({ status: 'administrator', user })).toMatchObject({ canManageGuild: false, isTeam: true });
    expect(memberFromTelegram({ status: 'member', user })).toMatchObject({ canManageGuild: false, isTeam: false });
    expect(memberFromTelegram({ status: 'left', user })).toBeNull();
  });
});

describe('Telegram length limit', () => {
  it('keeps the largest card inside 4,096 visible characters', async () => {
    const { visibleLength } = await import('../../src/adapters/telegram/render');
    const long = '@a '.repeat(2_000);
    const html = renderCard({ title: 'T'.repeat(400), description: long, fields: Array.from({ length: 10 }, (_, i) => ({ name: `F${i}`.repeat(40), value: long })), footer: long }, none);
    checkTelegramHtml(html);
    expect(visibleLength(html)).toBeLessThanOrEqual(4_096);
  });
});

describe('TelegramApi errors', () => {
  it("counts a response it can't read as unconfirmed, and Telegram's own refusal as a refusal", async () => {
    const { TelegramApi } = await import('../../src/adapters/telegram/api');
    const reply = (body: string, status = 200) => async () => new Response(body, { status });
    await expect(new TelegramApi('1:x', reply('<html>bad gateway</html>', 502)).sendMessage({ chat_id: 1, text: 'hi' })).rejects.toMatchObject({ code: 'unconfirmed' });
    await expect(new TelegramApi('1:x', reply('{"ok":false,"error_code":500,"description":"Internal Server Error"}', 500)).sendMessage({ chat_id: 1, text: 'hi' })).rejects.toMatchObject({ code: 'unconfirmed' });
    await expect(new TelegramApi('1:x', reply('{"ok":false,"error_code":400,"description":"Bad Request: chat not found"}', 400)).sendMessage({ chat_id: 1, text: 'hi' })).rejects.toMatchObject({ code: 'unknown_channel' });
    await expect(new TelegramApi('1:x', reply('{"ok":false,"error_code":429,"description":"Too Many Requests","parameters":{"retry_after":7}}', 429)).sendMessage({ chat_id: 1, text: 'hi' })).rejects.toMatchObject({ code: 'rate_limited', retryAfterMs: 7_000 });
  });
});
