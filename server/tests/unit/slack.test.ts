import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SlackApi, toPlatformError } from '../../src/adapters/slack/api';
import { verifySlackSignature } from '../../src/adapters/slack/events';
import { channelKey, parseChannelKey, parseMessageKey, slackMessageUrl } from '../../src/adapters/slack/ids';
import { mrkdwnToMarkdown, toPlatformMessage } from '../../src/adapters/slack/normalize';
import { memberFromSlack } from '../../src/adapters/slack/platform';
import { renderButtons, renderCard, renderMessage, renderText } from '../../src/adapters/slack/render';
import { decryptCredential, encryptCredential } from '../../src/config/credentials';
import { checkMrkdwn, FAKE_SLACK_HOSTS } from '../../src/fakes/fakeSlack';
import { PlatformError } from '../../src/ports';

const none = { allowedUserIds: [], names: new Map<string, string>() };

describe('slack ids', () => {
  it('qualifies message ids by channel; a thread is the message it hangs off', () => {
    expect(parseMessageKey('C123:1730000000.000100')).toEqual({ channel: 'C123', ts: '1730000000.000100' });
    expect(parseMessageKey('-100123:42')).toBeNull();
    expect(channelKey('C123', '1730000000.000100')).toBe('C123:1730000000.000100');
    expect(parseChannelKey('C123')).toEqual({ channel: 'C123', threadTs: null });
    expect(parseChannelKey('C123:1730000000.000100')).toEqual({ channel: 'C123', threadTs: '1730000000.000100' });
    expect(parseChannelKey('123456789012345678')).toEqual({ channel: '123456789012345678', threadTs: null });
  });
  it('links messages, and thread replies with their thread', () => {
    expect(slackMessageUrl('acme', 'C1', 'C1:1730000000.000100')).toBe('https://acme.slack.com/archives/C1/p1730000000000100');
    expect(slackMessageUrl('acme', 'C1:1730000000.000100', 'C1:1730000005.000200')).toBe('https://acme.slack.com/archives/C1/p1730000005000200?thread_ts=1730000000.000100&cid=C1');
    expect(slackMessageUrl(undefined, 'C1', 'C1:1730000000.000100')).toBe('');
  });
});

describe('slack rendering (rule 3)', () => {
  it('escapes broadcasts and mentions, restoring only allowed ones', () => {
    const out = renderText('<!channel> hi <@U01AA> and <@U02BB> & <!subteam^S1> **bold** *it*', { allowedUserIds: ['U01AA'], names: new Map([['U02BB', 'Bo']]) });
    expect(out).toBe('&lt;!channel&gt; hi <@U01AA> and Bo &amp; &lt;!subteam^S1&gt; *bold* _it_');
    expect(() => checkMrkdwn(out)).not.toThrow();
  });
  it('keeps only http(s) links and escapes their labels', () => {
    expect(renderText('[docs](https://hopper.dev/a?b=1&c=2) [x](javascript:void) <https://raw.example>', none)).toBe('<https://hopper.dev/a?b=1&amp;c=2|docs> x https://raw.example');
  });
  it('turns the automated-reply footer into a context block', () => {
    const { text, blocks } = renderMessage('The default is 3.\n-# 🤖 Automated reply', none);
    expect(text).toBe('The default is 3.');
    expect(blocks).toEqual([
      { type: 'section', text: { type: 'mrkdwn', text: 'The default is 3.' } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: '🤖 Automated reply' }] },
    ]);
  });
  it('splits long text into sections under Slack’s limit', () => {
    const { blocks } = renderMessage('word '.repeat(1_500), none);
    expect(blocks.length).toBe(3);
    for (const b of blocks) expect(((b.text as { text: string }).text).length).toBeLessThanOrEqual(3_000);
  });
  it('renders cards with a linked title, fields, footer and buttons', () => {
    const blocks = renderCard({ title: '#1 Bug: <b>', description: 'from <@U9>', fields: [{ name: 'Reporter', value: 'Nina' }], footer: 'cm', url: 'https://linear.app/x' }, none);
    expect(blocks[0]).toEqual({ type: 'section', text: { type: 'mrkdwn', text: '*<https://linear.app/x|#1 Bug: &lt;b&gt;>*' } });
    expect(blocks.at(-1)).toEqual({ type: 'context', elements: [{ type: 'mrkdwn', text: 'cm' }] });
    const buttons = renderButtons([
      { customId: 'card1:create', label: 'Create issue', style: 'success' },
      { customId: 'x', label: 'Open', style: 'link', url: 'https://linear.app/x' },
    ]);
    expect(buttons[0]).toEqual({
      type: 'actions',
      elements: [
        { type: 'button', text: { type: 'plain_text', text: 'Create issue', emoji: true }, action_id: 'card1:create', value: 'card1:create', style: 'primary' },
        { type: 'button', text: { type: 'plain_text', text: 'Open', emoji: true }, url: 'https://linear.app/x', action_id: 'link:1' },
      ],
    });
  });
});

describe('slack normalization', () => {
  it('turns mrkdwn into the stored format', () => {
    expect(mrkdwnToMarkdown('hi <@U1|nina> in <#C1|help>: <https://a.dev|docs> *bold* ~gone~ &lt;tag&gt; &amp; <!here>')).toBe('hi <@U1> in #help: [docs](https://a.dev) **bold** ~~gone~~ <tag> & @here');
  });
  it('reads people, threads and files; skips bots, joins and direct messages', () => {
    const base = { type: 'message' as const, channel: 'C1', channel_type: 'channel', user: 'U1', text: 'hi <@UBOT> help', ts: '1730000005.000200' };
    const root = toPlatformMessage(base, 'UBOT', 'Nina')!;
    expect(root).toMatchObject({ id: 'C1:1730000005.000200', channelId: 'C1', threadId: null, mentionsBot: true, referenceMessageId: null });
    const reply = toPlatformMessage({ ...base, thread_ts: '1730000000.000100' }, 'UBOT', 'Nina')!;
    expect(reply).toMatchObject({ channelId: 'C1:1730000000.000100', threadId: 'C1:1730000000.000100', referenceMessageId: 'C1:1730000000.000100' });
    const file = toPlatformMessage({ ...base, subtype: 'file_share', text: '', files: [{ id: 'F1', name: 'shot.png', mimetype: 'image/png', size: 10, url_private: 'https://files.slack.com/x' }] }, 'UBOT', 'Nina')!;
    expect(file.attachments).toEqual([{ url: 'slack-file:https://files.slack.com/x', name: 'shot.png', contentType: 'image/png', size: 10 }]);
    expect(toPlatformMessage({ ...base, bot_id: 'B1' }, 'UBOT', 'x')).toBeNull();
    expect(toPlatformMessage({ ...base, subtype: 'channel_join' }, 'UBOT', 'x')).toBeNull();
    expect(toPlatformMessage({ ...base, channel_type: 'im' }, 'UBOT', 'x')).toBeNull();
  });
  it('makes owners, admins and the installer managers', () => {
    expect(memberFromSlack({ id: 'U1', is_admin: true }, 'U9')).toMatchObject({ canManageGuild: true, isTeam: true });
    expect(memberFromSlack({ id: 'U9' }, 'U9')).toMatchObject({ canManageGuild: true });
    expect(memberFromSlack({ id: 'U2' }, 'U9')).toMatchObject({ canManageGuild: false, isTeam: false });
    expect(memberFromSlack({ id: 'U3', deleted: true, is_admin: true }, 'U9')).toBeNull();
  });
});

describe('slack requests', () => {
  const secret = 'shh';
  const sign = (ts: string, body: string) => `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}`;
  it('accepts a fresh, correctly signed request only', () => {
    const now = 1_730_000_000_000;
    const ts = String(now / 1_000);
    expect(verifySlackSignature(secret, { timestamp: ts, signature: sign(ts, 'a=1') }, 'a=1', now)).toBe(true);
    expect(verifySlackSignature(secret, { timestamp: ts, signature: sign(ts, 'a=1') }, 'a=2', now)).toBe(false);
    expect(verifySlackSignature(secret, { timestamp: ts, signature: sign(ts, 'a=1') }, 'a=1', now + 301_000)).toBe(false);
    expect(verifySlackSignature(secret, { timestamp: ts }, 'a=1', now)).toBe(false);
  });
  it('maps Slack errors, and a timeout or cut-off reply to unconfirmed', async () => {
    expect(toPlatformError('chat.postMessage', 'not_in_channel').code).toBe('missing_access');
    expect(toPlatformError('chat.update', 'message_not_found').code).toBe('unknown_message');
    expect(toPlatformError('conversations.info', 'channel_not_found').code).toBe('unknown_channel');
    // Slack's docs: after fatal_error or internal_error the post may have gone out.
    expect(toPlatformError('chat.postMessage', 'fatal_error').code).toBe('unconfirmed');
    expect(toPlatformError('chat.postMessage', 'internal_error').code).toBe('unconfirmed');
    const timeout = new SlackApi('xoxb-1', async () => {
      throw new TypeError('fetch failed');
    }, FAKE_SLACK_HOSTS);
    await expect(timeout.postMessage({ channel: 'C1', text: 'x' })).rejects.toMatchObject({ code: 'unconfirmed' });
    const cut = new SlackApi('xoxb-1', async () => new Response('<html>', { status: 502 }), FAKE_SLACK_HOSTS);
    await expect(cut.postMessage({ channel: 'C1', text: 'x' })).rejects.toMatchObject({ code: 'unconfirmed' });
    const limited = new SlackApi('xoxb-1', async () => new Response('', { status: 429, headers: { 'retry-after': '7' } }), FAKE_SLACK_HOSTS);
    const err = await limited.postMessage({ channel: 'C1', text: 'x' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlatformError);
    expect(err).toMatchObject({ code: 'rate_limited', retryAfterMs: 7_000 });
  });
  it("only sends the token to Slack's own hosts", async () => {
    const seen: string[] = [];
    const api = new SlackApi('xoxb-1', async (url) => {
      seen.push(url);
      return new Response('ok');
    }, FAKE_SLACK_HOSTS);
    expect(await api.download('https://evil.example/file', 100)).toBeNull();
    await expect(api.respond('https://evil.example/hook', { text: 'x' })).rejects.toThrow();
    expect(seen).toEqual([]);
  });
});

describe('stored credentials', () => {
  it('round-trips and refuses another key or a tampered value', () => {
    const stored = encryptCredential('xoxb-secret', 'key-a');
    expect(stored).not.toContain('xoxb');
    expect(decryptCredential(stored, 'key-a')).toBe('xoxb-secret');
    expect(() => decryptCredential(stored, 'key-b')).toThrow();
    const parts = stored.split('.');
    parts[3] = Buffer.from('xoxb-other').toString('base64url');
    expect(() => decryptCredential(parts.join('.'), 'key-a')).toThrow();
  });
});
