import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { oauthAccess, SLACK_HOSTS, SlackApi, type SlackMessageEvent } from '../../src/adapters/slack/api';
import { handleInteraction, modalView, verifySlackSignature, type SlackInteraction } from '../../src/adapters/slack/events';
import { SLACK_BOT_SCOPES, startInstall } from '../../src/adapters/slack/install';
import { mrkdwnToMarkdown, toPlatformMessage } from '../../src/adapters/slack/normalize';
import { SlackCommunity } from '../../src/adapters/slack/platform';
import { renderButtons, renderCard, renderMessage } from '../../src/adapters/slack/render';
import { MODAL_ACTIONS } from '../../src/core/actions';
import { COMMANDS } from '../../src/core/commands';
import type { Ctx } from '../../src/core/context';
import { FakeSlack } from '../../src/fakes/fakeSlack';
import { SLACK_SPEC, slackCallErrors } from '../../src/fakes/slackSpec';

/**
 * Contract tests against Slack's own documentation (tests/fixtures/platform-specs/slack-*.json,
 * read from docs.slack.dev): the calls the adapter makes, the scopes and URLs in the app manifest,
 * and the docs' example payloads run through the code that parses them. The simulator's FakeSlack
 * only proves our assumptions; these prove the assumptions are Slack's.
 */

const S = SLACK_SPEC.samples;
const L = SLACK_SPEC.limits as Record<string, number>;
const clone = <T>(x: T): T => structuredClone(x);
const SERVER = join(import.meta.dirname, '../..');

interface Call {
  method: string;
  url: string;
  args: Record<string, string>;
  contentType: string;
  authorization: string;
}

/** A fetch that records each call and answers with the docs' example response for that method. */
function recorder(answers: Record<string, (args: Record<string, string>) => unknown> = {}) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const method = url.replace(`${SLACK_HOSTS.api}/`, '');
    const args = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
    calls.push({ method, url, args, contentType: headers.get('content-type') ?? '', authorization: headers.get('authorization') ?? '' });
    const answer = answers[method]?.(args) ?? S.responses[method] ?? { ok: true };
    return Response.json(answer);
  };
  return { calls, fetchFn };
}

/** Scopes, events, commands and URLs from deploy/slack-manifest.yml (a flat YAML file; no parser needed). */
function manifest() {
  const yml = readFileSync(join(SERVER, '../deploy/slack-manifest.yml'), 'utf8');
  const listAfter = (key: string, indent: number) => {
    const lines = yml.split('\n');
    const start = lines.findIndex((l) => l === `${' '.repeat(indent)}${key}:`);
    const out: string[] = [];
    for (const line of lines.slice(start + 1)) {
      const item = line.match(new RegExp(`^ {${indent + 2}}- (.+)$`));
      if (item) out.push(item[1].trim());
      else if (!/^\s*#/.test(line)) break;
    }
    return out;
  };
  const value = (key: string) => [...yml.matchAll(new RegExp(`^\\s*-?\\s*${key}: (.+)$`, 'gm'))].map((m) => m[1].replace(/^"(.*)"$/, '$1'));
  return {
    yml,
    botScopes: listAfter('bot', 4),
    userScopes: listAfter('user', 4),
    botEvents: listAfter('bot_events', 4),
    redirectUrls: listAfter('redirect_urls', 2).filter((u) => !u.startsWith('#')),
    commands: value('command'),
    commandUrls: value('url'),
    requestUrls: value('request_url'),
    descriptions: value('description'),
    usageHints: value('usage_hint'),
    name: value('name')[0],
    botName: value('display_name')[0],
  };
}

describe('Slack Web API calls match the method reference', () => {
  it('only calls documented methods, from every file in the adapter', () => {
    const dir = join(SERVER, 'src/adapters/slack');
    const used = new Set<string>();
    for (const file of readdirSync(dir)) {
      for (const m of readFileSync(join(dir, file), 'utf8').matchAll(/'((?:api|apps|auth|bots|chat|conversations|files|oauth|openid|reactions|team|users|views)\.[A-Za-z0-9.]+)'/g)) used.add(m[1]);
    }
    expect([...used].sort()).toEqual(['auth.test', 'chat.postEphemeral', 'chat.postMessage', 'chat.update', 'conversations.create', 'conversations.info', 'conversations.invite', 'conversations.join', 'conversations.list', 'oauth.v2.access', 'reactions.add', 'users.info', 'users.list', 'views.open']);
    for (const method of used) expect(SLACK_SPEC.methods[method], method).toBeDefined();
  });

  it('sends documented arguments, form-encoded, with a token that has a scope each method takes', async () => {
    const { calls, fetchFn } = recorder();
    const api = new SlackApi('xoxb-test', fetchFn, SLACK_HOSTS);
    const community = new SlackCommunity(api, { id: 'c1', workspaceId: 'w1', platform: 'slack', externalId: 'T1', name: 'Acme', meta: { botUserId: 'UBOT', installerId: 'U1' } } as never);
    await api.authTest();
    await api.userInfo('U1');
    await api.users();
    await api.channels();
    await api.channelInfo('C1');
    await api.createChannel('cm-approvals', true);
    await api.invite('G1', ['U1', 'U2']);
    await api.join('C1');
    const card = { title: 'Bug: export fails', description: 'It **fails**', fields: [{ name: 'Reporter', value: '<@U1>' }], footer: 'Folktender', url: 'https://linear.app/x/1' };
    await community.send({ channelId: 'C1', content: 'Thanks!\n-# automated', replyToMessageId: 'C1:1730000000.000100', allowedUserIds: ['U1'], embeds: [card], buttons: [{ label: 'Create issue', style: 'primary', customId: 'card1:create' }, { label: 'Open', style: 'link', url: 'https://x.test/' }] } as never);
    await community.editMessage('C1', 'C1:1730000001.000200', { content: 'edited' });
    await community.react('C1', 'C1:1730000000.000100', '👀');
    await api.postEphemeral('C1', 'U1', 'only you');
    await api.openView('123.456.abc', modalView('card1:answer', MODAL_ACTIONS.answer, {}, 'C1'));
    await oauthAccess(fetchFn, SLACK_HOSTS, { clientId: 'cid', clientSecret: 'sec', code: 'code1', redirectUri: 'https://folktender.com/api/slack/oauth/callback' });

    expect(new Set(calls.map((c) => c.method))).toEqual(new Set(['auth.test', 'users.info', 'users.list', 'conversations.list', 'conversations.info', 'conversations.create', 'conversations.invite', 'conversations.join', 'chat.postMessage', 'chat.update', 'reactions.add', 'chat.postEphemeral', 'views.open', 'oauth.v2.access']));
    for (const c of calls) {
      expect(c.url).toBe(`https://slack.com/api/${c.method}`);
      expect(slackCallErrors(c.method, c.args, c.contentType, SLACK_BOT_SCOPES), c.method).toEqual([]);
      // The token travels in the header, never in the body; oauth.v2.access takes the client's Basic credentials.
      expect(c.args.token).toBeUndefined();
      expect(c.authorization).toBe(c.method === 'oauth.v2.access' ? `Basic ${Buffer.from('cid:sec').toString('base64')}` : 'Bearer xoxb-test');
    }
    // Structured arguments go as JSON strings in the form, which every form-encoded method accepts.
    const post = calls.find((c) => c.method === 'chat.postMessage')!;
    expect(JSON.parse(post.args.blocks)).toBeInstanceOf(Array);
    expect(post.args).toMatchObject({ channel: 'C1', thread_ts: '1730000000.000100', unfurl_links: 'false', unfurl_media: 'false', link_names: 'false' });
    expect(calls.find((c) => c.method === 'reactions.add')!.args).toEqual({ channel: 'C1', timestamp: '1730000000.000100', name: 'eyes' });
    expect(calls.find((c) => c.method === 'conversations.list')!.args).toEqual({ types: 'public_channel,private_channel', exclude_archived: 'true', limit: '200' });
  });

  it('reads the fields the docs show in each method’s example response', async () => {
    const domain = new URL((S.responses['auth.test'] as { url: string }).url).hostname.split('.')[0];
    expect(domain).toBe('subarachnoid');

    const { fetchFn } = recorder();
    const access = await oauthAccess(fetchFn, SLACK_HOSTS, { clientId: 'cid', clientSecret: 'sec', code: 'c', redirectUri: 'https://x' });
    expect(access).toMatchObject({ access_token: expect.stringMatching(/^xoxb-/), bot_user_id: 'U0KRQLJ9H', app_id: 'A0KRD7HC3', team: { id: 'T9TK3CUKW', name: 'Slack Softball Team' }, authed_user: { id: 'U1234' } });
    expect(Boolean(access.is_enterprise_install)).toBe(false);

    let page = 0;
    const paged = recorder({
      'users.list': (args) => ({ ...clone(S.responses['users.list']), response_metadata: { next_cursor: page++ === 0 ? 'dXNlcjpVMEc5V0ZYTlo=' : '' }, ...(args.cursor ? {} : {}) }),
      'users.info': (args) => (args.user === 'UNOPE' ? S.errors['users.info'] : S.responses['users.info']),
      'conversations.create': (args) => (args.name === 'cm-approvals' ? S.errors['conversations.create'] : S.responses['conversations.create']),
    });
    const api = new SlackApi('xoxb-test', paged.fetchFn, SLACK_HOSTS);
    const community = new SlackCommunity(api, { id: 'c1', workspaceId: 'w1', platform: 'slack', externalId: 'T1', name: 'Acme', meta: { botUserId: 'UBOT' } } as never);

    // users.info: an admin manages the workspace; Slack's user_not_found is nobody.
    expect(await community.getMember('W012A3CDE')).toMatchObject({ userId: 'W012A3CDE', displayName: 'spengler', canManageGuild: true, isTeam: true });
    expect(await community.getMember('UNOPE')).toBeNull();
    // users.list follows response_metadata.next_cursor.
    const members = await community.listMembers();
    expect(paged.calls.filter((c) => c.method === 'users.list').map((c) => c.args.cursor)).toEqual([undefined, 'dXNlcjpVMEc5V0ZYTlo=']);
    expect(members.length).toBeGreaterThan(0);
    // conversations.info and .create: the channel's id, name and privacy; name_taken gets a number.
    expect(await community.getChannel('C012AB3CD')).toMatchObject({ id: 'C012AB3CD', name: 'general', kind: 'text', archived: false });
    expect(await community.createPrivateChannel('cm-approvals')).toBe('C0EAQDV4Z');
    expect(paged.calls.filter((c) => c.method === 'conversations.create').map((c) => c.args.name)).toEqual(['cm-approvals', 'cm-approvals-2']);
    // chat.postMessage: the channel and ts it answers with make the stored id.
    expect(await community.send({ channelId: 'C123ABC456', content: 'hi', allowedUserIds: [] } as never)).toEqual({ messageId: 'C123ABC456:1503435956.000247', channelId: 'C123ABC456' });
  });

  it('asks Slack’s install page for the manifest’s bot scopes, and nothing else', async () => {
    const ctx = { db: { linkCode: { create: async ({ data }: { data: { id: string } }) => data } }, clock: { now: () => new Date() } } as unknown as Ctx;
    const url = new URL(await startInstall(ctx, { clientId: 'cid', clientSecret: 'sec', redirectUri: 'https://folktender.com/api/slack/oauth/callback', hosts: SLACK_HOSTS }, 'user1'));
    expect(url.origin + url.pathname).toBe('https://slack.com/oauth/v2/authorize');
    expect([...url.searchParams.keys()].sort()).toEqual(['client_id', 'redirect_uri', 'scope', 'state']);
    expect(url.searchParams.get('scope')!.split(',').sort()).toEqual([...manifest().botScopes].sort());
  });
});

describe('The app manifest matches the code and Slack’s manifest reference', () => {
  const m = manifest();
  const M = SLACK_SPEC.limits.manifest;

  it('grants every scope the calls and events need, and the install asks for exactly those', () => {
    expect([...m.botScopes].sort()).toEqual([...SLACK_BOT_SCOPES].sort());
    for (const method of Object.keys(SLACK_SPEC.methods).filter((k) => !k.startsWith('openid.') && k !== 'oauth.v2.access')) {
      const needs = SLACK_SPEC.methods[method].botScopes;
      if (needs.length) expect(needs.some((s) => m.botScopes.includes(s)), `${method} needs one of ${needs.join(', ')}`).toBe(true);
    }
    for (const event of m.botEvents) {
      expect(SLACK_SPEC.eventScopes[event], `${event} is documented`).toBeDefined();
      const needs = SLACK_SPEC.eventScopes[event];
      if (needs.length) expect(needs.some((s) => m.botScopes.includes(s)), `${event} needs one of ${needs.join(', ')}`).toBe(true);
    }
    // Downloading a member's file (url_private) takes files:read.
    expect(m.botScopes).toContain('files:read');
    // Sign in with Slack is OpenID Connect: Better Auth asks for openid, profile and email.
    expect([...m.userScopes].sort()).toEqual(['email', 'openid', 'profile']);
  });

  it('subscribes to the events the handler reads', () => {
    const handler = readFileSync(join(SERVER, 'src/adapters/slack/events.ts'), 'utf8');
    for (const type of ['app_uninstalled', 'tokens_revoked', 'reaction_added', 'reaction_removed', 'message']) expect(handler).toContain(`'${type}'`);
    for (const event of ['message.channels', 'message.groups', 'reaction_added', 'reaction_removed', 'app_uninstalled', 'tokens_revoked']) expect(m.botEvents).toContain(event);
    expect(m.botEvents.length).toBeLessThanOrEqual(M.botEvents);
  });

  it('registers the product’s commands within Slack’s limits, at the hooks the API serves', () => {
    const app = readFileSync(join(SERVER, 'src/api/app.ts'), 'utf8');
    expect([...m.commands].sort()).toEqual(COMMANDS.map((c) => `/${c.name}`).sort());
    for (const c of m.commands) expect(c.length).toBeLessThanOrEqual(M.command);
    for (const d of m.descriptions) expect(d.length).toBeLessThanOrEqual(M.commandDescription);
    for (const h of m.usageHints) expect(h.length).toBeLessThanOrEqual(M.usageHint);
    expect(m.name.length).toBeLessThanOrEqual(M.name);
    expect(m.botName.length).toBeLessThanOrEqual(M.botDisplayName);
    for (const url of m.commandUrls) expect(url).toBe('APP_URL/api/hooks/slack/commands');
    expect([...m.requestUrls].sort()).toEqual(['APP_URL/api/hooks/slack/events', 'APP_URL/api/hooks/slack/interactions']);
    for (const path of ['/api/hooks/slack/commands', '/api/hooks/slack/events', '/api/hooks/slack/interactions', '/slack/oauth/callback']) expect(app).toContain(`'${path}'`);
    // "Add to Slack" lands on the API's callback; Sign in with Slack on Better Auth's (basePath /api/auth, provider slack).
    expect([...m.redirectUrls].sort()).toEqual(['APP_URL/api/auth/callback/slack', 'APP_URL/api/slack/oauth/callback']);
    expect(readFileSync(join(SERVER, 'src/api/auth.ts'), 'utf8')).toMatch(/basePath: '\/api\/auth'[\s\S]*slack: \{ clientId/);
  });
});

describe('Inbound requests from Slack, as the docs show them', () => {
  it('verifies the docs’ signed example, and refuses it tampered or over five minutes old', () => {
    const x = SLACK_SPEC.signatureExample;
    const at = Number(x.timestamp) * 1_000;
    expect(verifySlackSignature(x.signingSecret, { timestamp: x.timestamp, signature: x.signature }, x.body, at)).toBe(true);
    expect(verifySlackSignature(x.signingSecret, { timestamp: x.timestamp, signature: x.signature }, x.body, at + x.maxSkewSeconds * 1_000)).toBe(true);
    expect(verifySlackSignature(x.signingSecret, { timestamp: x.timestamp, signature: x.signature }, x.body, at + (x.maxSkewSeconds + 1) * 1_000)).toBe(false);
    expect(verifySlackSignature(x.signingSecret, { timestamp: x.timestamp, signature: x.signature }, `${x.body}&x=1`, at)).toBe(false);
    expect(verifySlackSignature('another-secret', { timestamp: x.timestamp, signature: x.signature }, x.body, at)).toBe(false);
  });

  it('reads the docs’ message events: plain, in a thread, with a file, and skips direct messages', () => {
    const plain = toPlatformMessage(S.events.message.event as unknown as SlackMessageEvent, 'UBOT', 'Nina');
    expect(plain).toMatchObject({ id: 'C123ABC456:1355517523.000005', channelId: 'C123ABC456', threadId: null, authorId: 'U123ABC456', content: 'Hello world', referenceMessageId: null });

    const broadcast = toPlatformMessage(S.events.thread_broadcast.event as unknown as SlackMessageEvent, 'UBOT', 'Nina');
    expect(broadcast).toMatchObject({ id: 'C123ABC456:1673464745.620769', threadId: 'C123ABC456:1673464730.703009', referenceMessageId: 'C123ABC456:1673464730.703009', content: 'broadcasting this reply' });

    // The docs' file_share example is a direct message (channel_type "im"), which the bot never reads.
    const fileEvent = S.events.file_share.event as unknown as SlackMessageEvent;
    expect(toPlatformMessage(fileEvent, 'UBOT', 'Nina')).toBeNull();
    const inChannel = toPlatformMessage({ ...fileEvent, channel: 'C123ABC456', channel_type: 'channel' }, 'UBOT', 'Nina');
    expect(inChannel?.attachments).toEqual([{ url: 'slack-file:https://files.slack.com/files-pri/T061EG9R6-F0RDC39U1/ghostrap.png', name: 'ghostrap.png', contentType: 'image/png', size: 196920 }]);
    // Files are on files.slack.com, a host the bot sends its token to; `bot_id: null` is a person.
    expect(SLACK_HOSTS.trusted.test(fileEvent.files![0].url_private!)).toBe(true);
    expect(inChannel?.authorId).toBe('U123ABC456');
  });

  it('finds what the handler reads in the docs’ other events', () => {
    const changed = S.events.message_changed.event as { subtype: string; channel: string; message: { ts: string; text: string } };
    expect([changed.subtype, changed.channel, changed.message.ts, changed.message.text]).toEqual(['message_changed', 'C123ABC456', '1355517523.000005', 'Hello, world!']);
    expect(S.events.message_deleted.event).toMatchObject({ subtype: 'message_deleted', channel: 'C123ABC456', deleted_ts: '1358878749.000002' });
    expect(S.events.reaction_added.event).toMatchObject({ reaction: 'thumbsup', item: { type: 'message', channel: 'C123ABC456', ts: '1360782400.498405' } });
    expect((S.events.tokens_revoked.event as { tokens: { bot: string[] } }).tokens.bot).toHaveLength(1);
    for (const e of Object.values(S.events).filter((x) => x.type === 'event_callback')) {
      expect(typeof e.team_id).toBe('string');
      expect(typeof e.event_id).toBe('string');
    }
    expect(S.events.url_verification).toMatchObject({ type: 'url_verification', challenge: expect.any(String) });
  });

  it('reads the docs’ slash command: who, where, what, and a response_url on Slack’s own host', () => {
    const form = new URLSearchParams(S.slashCommand);
    for (const key of ['team_id', 'user_id', 'command', 'text', 'response_url']) expect(form.get(key), key).toBeTruthy();
    expect(SLACK_HOSTS.trusted.test(form.get('response_url')!)).toBe(true);
    // With should_escape on, Slack sends mentions as <@U…> and private channels as <#C…|> (no name).
    expect(mrkdwnToMarkdown('ask <@U012ABCDEF> in <#C012ABCDE> or <#C987654321|> or <#C123456789|public-channel-01>')).toBe('ask <@U012ABCDEF> in #channel or #channel or #public-channel-01');
  });

  it('queues a button click from the docs’ block_actions payload', async () => {
    const jobs: { name: string; data: Record<string, unknown> }[] = [];
    const ctx = { queue: { enqueue: async (name: string, data: Record<string, unknown>) => void jobs.push({ name, data }) } } as unknown as Ctx;
    const payload = clone(S.interactions.block_actions) as { actions: { action_id: string }[] };
    payload.actions[0].action_id = 'card1:create';
    expect(await handleInteraction(ctx, payload as unknown as SlackInteraction)).toBeNull();
    expect(jobs).toEqual([{ name: 'slack.action', data: { teamId: 'T9TK3CUKW', userId: 'UA8RXUSPL', customId: 'card1:create', responseUrl: 'https://hooks.slack.com/actions/AABA1ABCD/1232321423432/D09sSasdasdAS9091209' } }]);
    expect(SLACK_HOSTS.trusted.test(jobs[0].data.responseUrl as string)).toBe(true);
  });

  it('reads a modal from the docs’ view_submission payload, whose user carries no team_id', async () => {
    const jobs: { name: string; data: Record<string, unknown> }[] = [];
    const ctx = { queue: { enqueue: async (name: string, data: Record<string, unknown>) => void jobs.push({ name, data }) } } as unknown as Ctx;
    const submit = (action: string, values: Record<string, string | null>) => {
      const payload = clone(S.interactions.view_submission) as { view: Record<string, unknown> };
      const sent = modalView(`card1:${action}`, MODAL_ACTIONS[action], {}, 'C1');
      // Slack returns the view as it was opened, with each input's value keyed by block_id, then action_id.
      Object.assign(payload.view, { callback_id: sent.callback_id, private_metadata: sent.private_metadata, state: { values: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { [id]: { type: 'plain_text_input', value } }])) } });
      return handleInteraction(ctx, payload as unknown as SlackInteraction);
    };
    expect((S.interactions.view_submission as { user: Record<string, unknown> }).user.team_id).toBeUndefined();
    expect(await submit('answer', { text: ' Use the v2 endpoint. ' })).toBeNull();
    expect(jobs.at(-1)).toEqual({ name: 'slack.action', data: { teamId: 'T1234567', userId: 'U1234567', customId: 'card1:answer', fields: { text: 'Use the v2 endpoint.' }, channel: 'C1' } });
    // A required input left empty is refused in Slack's format: errors keyed by the input's block_id.
    expect(await submit('answer', { text: null })).toEqual({ response_action: 'errors', errors: { text: 'Fill this in, please.' } });
    // An optional input left empty arrives as null and is fine: a decline without a reason.
    expect(await submit('decline', { reason: null })).toBeNull();
    expect(jobs.at(-1)?.data).toMatchObject({ customId: 'card1:decline', fields: { reason: '' } });
  });
});

describe('Block Kit and modals stay inside Slack’s documented limits', () => {
  const none = { allowedUserIds: [], names: new Map<string, string>() };
  const textOf = (o: unknown) => (o as { text?: string } | undefined)?.text ?? '';

  function checkBlocks(blocks: Record<string, unknown>[]) {
    expect(blocks.length).toBeLessThanOrEqual(L.blocksPerMessage);
    for (const b of blocks) {
      if (b.type === 'section') expect(textOf(b.text).length).toBeGreaterThanOrEqual(1);
      if (b.type === 'section') expect(textOf(b.text).length).toBeLessThanOrEqual(3_000);
      if (b.type === 'header') expect(textOf(b.text).length).toBeGreaterThanOrEqual(1);
      if (b.type === 'header') expect(textOf(b.text).length).toBeLessThanOrEqual(L.headerText);
      if (b.type === 'context') {
        const els = b.elements as unknown[];
        expect(els.length).toBeGreaterThanOrEqual(1);
        expect(els.length).toBeLessThanOrEqual(L.contextElements);
        for (const e of els) expect(textOf(e).length).toBeGreaterThanOrEqual(1);
      }
      if (b.type === 'actions') {
        const els = b.elements as { text: { text: string }; action_id: string; value?: string; url?: string }[];
        expect(els.length).toBeLessThanOrEqual(L.actionsElements);
        expect(new Set(els.map((e) => e.action_id)).size).toBe(els.length);
        for (const e of els) {
          expect(e.text.text.length).toBeGreaterThanOrEqual(1);
          expect(e.text.text.length).toBeLessThanOrEqual(L.buttonText);
          expect(e.action_id.length).toBeLessThanOrEqual(L.actionId);
          expect((e.value ?? '').length).toBeLessThanOrEqual(L.buttonValue);
          expect((e.url ?? '').length).toBeLessThanOrEqual(L.buttonUrl);
        }
      }
    }
  }

  it('renders long, odd and empty input into valid blocks', () => {
    const long = 'word '.repeat(5_000);
    checkBlocks(renderMessage(`${long}\n-# \n-# ${'x'.repeat(4_000)}`, none).blocks);
    checkBlocks(renderMessage('-# only a footer', none).blocks);
    checkBlocks(renderCard({ title: 'T'.repeat(400), description: long, fields: Array.from({ length: 12 }, (_, i) => ({ name: `F${i}`.repeat(80), value: i % 2 ? '' : long })), footer: 'f'.repeat(500), url: 'https://x.test/' }, none));
    checkBlocks(renderCard({ title: '', description: '', fields: [] }, none));
    checkBlocks(renderButtons(Array.from({ length: 30 }, (_, i) => ({ label: 'L'.repeat(100), style: 'primary' as const, customId: `card${i}:act`.padEnd(300, 'x') }))));
  });

  it('opens every card form as a valid modal', () => {
    for (const [action, form] of Object.entries(MODAL_ACTIONS)) {
      const view = modalView(`clxyz0000000000000000abcd:${action}`, form, { text: 'p'.repeat(5_000), title: 't'.repeat(500), outcome: 'o' }, 'C0123456789') as Record<string, { text?: string } | unknown>;
      expect(textOf(view.title).length, action).toBeLessThanOrEqual(L.modalTitle);
      expect(textOf(view.submit).length).toBeLessThanOrEqual(L.modalSubmit);
      expect(textOf(view.close).length).toBeLessThanOrEqual(L.modalClose);
      expect(String(view.callback_id).length).toBeLessThanOrEqual(L.callbackId);
      expect(String(view.private_metadata).length).toBeLessThanOrEqual(L.privateMetadata);
      const blocks = view.blocks as { block_id: string; label: { text: string }; element: { action_id: string; initial_value?: string } }[];
      expect(blocks.length).toBeLessThanOrEqual(L.blocksPerModal);
      expect(new Set(blocks.map((b) => b.block_id)).size).toBe(blocks.length);
      for (const b of blocks) {
        expect(b.label.text.length).toBeLessThanOrEqual(L.inputLabel);
        expect(b.element.action_id.length).toBeLessThanOrEqual(L.actionId);
        expect((b.element.initial_value ?? '').length).toBeLessThanOrEqual(3_000);
      }
    }
  });
});

describe('FakeSlack speaks Slack’s shapes and refuses what Slack would', () => {
  /** Every key path in a value; arrays contribute their elements' keys. */
  const paths = (v: unknown, at = ''): string[] => {
    if (Array.isArray(v)) return v.flatMap((x) => paths(x, `${at}[]`));
    if (!v || typeof v !== 'object') return [];
    return Object.entries(v).flatMap(([k, x]) => [`${at}.${k}`, ...paths(x, `${at}.${k}`)]);
  };
  const within = (fake: unknown, ...docs: unknown[]) => {
    const known = new Set(docs.flatMap((d) => paths(d)));
    return paths(fake).filter((p) => !known.has(p));
  };

  const setup = () => {
    let now = new Date('2026-11-27T10:00:00Z');
    const slack = new FakeSlack(() => now);
    const team = slack.addTeam('Acme');
    const user = slack.addUser(team, 'Nina');
    const channel = slack.addChannel(team, 'help', { members: [user], botIn: true });
    return { slack, team, user, channel, tick: () => (now = new Date(now.getTime() + 1_000)) };
  };

  it('sends events and interactions with only fields the docs’ examples have', async () => {
    const { slack, team, user, channel } = setup();
    const ev = S.events;
    const { body, ts } = slack.message(team, channel, user, 'hello');
    expect(within(body, ev.message, ev.thread_broadcast)).toEqual([]);
    expect(within(slack.message(team, channel, user, 'reply', { threadTs: ts }).body, ev.message, ev.thread_broadcast)).toEqual([]);
    // The docs file this example under the message subtype file_share, though the example omits the field.
    expect(within(slack.message(team, channel, user, 'file', { files: [{ name: 'a.log', mimetype: 'text/plain', body: 'x' }] }).body, ev.message, ev.file_share, { event: { subtype: 'file_share' } })).toEqual([]);
    expect(within(slack.edit(team, channel, ts, 'edited'), ev.message_changed)).toEqual([]);
    expect(within(slack.remove(team, channel, ts), ev.message_deleted)).toEqual([]);
    expect(within(slack.uninstalled(team), ev.app_uninstalled)).toEqual([]);
    expect(within(slack.tokensRevoked(team), ev.tokens_revoked)).toEqual([]);
    const sent = { teamId: team, channel, ts, threadTs: null, text: 'x', blocks: [], pinged: [], broadcast: false, buttons: [{ label: 'Go', actionId: 'card1:go' }], edits: 0 };
    expect(within(slack.reaction(team, user, sent, '+1'), ev.reaction_added)).toEqual([]);
    expect(within(slack.click(team, user, sent, 'Go'), S.interactions.block_actions)).toEqual([]);
    expect(within(slack.command(team, user, '/cm-status'), Object.fromEntries(new URLSearchParams(S.slashCommand)))).toEqual([]);
  });

  it('answers with only fields the docs’ example responses have', async () => {
    const { slack, team, user } = setup();
    const code = slack.authorize(team, user);
    const access = await oauthAccess(slack.fetch, slack.hosts, { clientId: slack.clientId, clientSecret: slack.clientSecret, code, redirectUri: 'https://x' });
    expect(within(access, S.responses['oauth.v2.access'], { is_enterprise_install: false })).toEqual([]);
    expect(access.scope?.split(',').sort()).toEqual([...SLACK_BOT_SCOPES].sort());
    const api = new SlackApi(access.access_token, slack.fetch, slack.hosts);
    expect(within(await api.authTest(), S.responses['auth.test'], { bot_id: 'B1' })).toEqual([]);
    expect(within(await api.userInfo(user), (S.responses['users.info'] as { user: unknown }).user)).toEqual([]);
  });

  it('refuses undocumented arguments, the wrong content type and a missing scope', async () => {
    const { slack, team, user, channel } = setup();
    const access = await oauthAccess(slack.fetch, slack.hosts, { clientId: slack.clientId, clientSecret: slack.clientSecret, code: slack.authorize(team, user), redirectUri: 'https://x' });
    const call = (method: string, body: string, contentType = 'application/x-www-form-urlencoded') =>
      slack.fetch(`${slack.hosts.api}/${method}`, { method: 'POST', headers: { authorization: `Bearer ${access.access_token}`, 'content-type': contentType }, body }).then((r) => r.json() as Promise<{ ok: boolean; error?: string }>);
    expect(await call('chat.postMessage', `channel=${channel}&text=hi&unfurl=false`)).toMatchObject({ ok: false, error: expect.stringMatching(/^invalid_arg_name/) });
    expect(await call('users.info', JSON.stringify({ user }), 'application/json')).toMatchObject({ ok: false, error: expect.stringMatching(/^invalid_post_type/) });
    expect(await call('chat.postMessage', 'text=hi')).toMatchObject({ ok: false, error: expect.stringMatching(/^missing_argument/) });
    slack.reactionsScope = false;
    const { ts } = slack.message(team, channel, user, 'hello');
    expect(await call('reactions.add', `channel=${channel}&timestamp=${ts}&name=eyes`)).toEqual({ ok: false, error: 'missing_scope' });
    expect(await call('chat.postMessage', `channel=${channel}&text=hi`)).toMatchObject({ ok: true });
  });
});
