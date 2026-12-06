import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/api/app';
import type { Email } from '../../src/adapters/email/smtp';
import { actorText, INVITE_EMAILS_PER_DAY, inviteEmail } from '../../src/core/team';
import { getWorkspace, onCommunityJoined, onCommunityLeft, settingsOf } from '../../src/core/workspace';
import { env } from '../../src/config/env';
import { PlatformError } from '../../src/ports';
import { Sim, type GuildFixture } from '../../src/sim/harness';

let sim: Sim;
let g: GuildFixture;
let other: GuildFixture;
const as = (id: string) => ({ 'x-test-discord-id': id });

beforeEach(async () => {
  sim = await Sim.create('offline');
  g = await sim.guild('Hopper', {}, 'g-api');
  other = await sim.guild('Other', {}, 'g-other');
  sim.user(g, 'u-member', 'member');
});

describe('API auth and workspace scoping', () => {
  it('still loads /me when Discord refuses the stored sign-in', async () => {
    const app = createApp({ ctx: sim.ctx, userGuilds: async () => { throw new Error('Discord guild list failed (401)'); } });
    const me = await request(app).get('/api/me').set(as(sim.founder)).expect(200);
    expect(me.body).toMatchObject({ guilds: [], discordError: 'expired' });
    const down = createApp({ ctx: sim.ctx, userGuilds: async () => { throw new Error('Discord guild list failed (502)'); } });
    expect((await request(down).get('/api/me').set(as(sim.founder)).expect(200)).body).toMatchObject({ discordError: 'unavailable' });
  });
  it('requires a session', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).get('/api/me').expect(401);
    await request(app).get(`/api/w/${g.workspaceId}`).expect(401);
  });
  it('denies members without Manage Server', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).get(`/api/w/${g.workspaceId}`).set(as('u-member')).expect(403);
  });
  it('denies a founder of another guild', async () => {
    sim.discord.addMember('g-other', 'u-other-founder', 'o', { manage: true });
    const app = createApp({ ctx: sim.ctx });
    await request(app).get(`/api/w/${g.workspaceId}`).set(as('u-other-founder')).expect(403);
  });
  it('404s unknown workspaces', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).get('/api/w/00000000-0000-0000-0000-000000000000').set(as(sim.founder)).expect(404);
  });
  it('lets the founder read and patch settings, validated', async () => {
    const app = createApp({ ctx: sim.ctx });
    const res = await request(app).get(`/api/w/${g.workspaceId}`).set(as(sim.founder)).expect(200);
    expect(res.body.workspace.guildId).toBe('g-api');
    await request(app).patch(`/api/w/${g.workspaceId}/settings`).set(as(sim.founder)).send({ dailyBudgetUsd: 'lots' }).expect(400);
    const ok = await request(app).patch(`/api/w/${g.workspaceId}/settings`).set(as(sim.founder)).send({ dailyBudgetUsd: 5 }).expect(200);
    expect(ok.body.settings.dailyBudgetUsd).toBe(5);
    // A save that leaves fields out leaves them as they were: picking the Slack team doesn't untick channels or auto-post.
    await request(app).patch(`/api/w/${g.workspaceId}/settings`).set(as(sim.founder)).send({ readChannelIds: [g.help], answerChannelIds: [g.help], autoPostShipped: true }).expect(200);
    const partial = await request(app).patch(`/api/w/${g.workspaceId}/settings`).set(as(sim.founder)).send({ teamUserIds: ['U1'] }).expect(200);
    expect(partial.body.settings).toMatchObject({ readChannelIds: [g.help], answerChannelIds: [g.help], autoPostShipped: true, teamUserIds: ['U1'], dailyBudgetUsd: 5 });
    // A channel picked twice is kept once.
    const twice = await request(app).patch(`/api/w/${g.workspaceId}/settings`).set(as(sim.founder)).send({ readChannelIds: [g.help, g.help, g.feedback] }).expect(200);
    expect(twice.body.settings.readChannelIds).toEqual([g.help, g.feedback]);
  });

  it("shows the server's current name and icon as the workspace's", async () => {
    const app = createApp({ ctx: sim.ctx });
    const detail = async () => (await request(app).get(`/api/w/${g.workspaceId}`).set(as(sim.founder)).expect(200)).body.workspace;
    expect(await detail()).toMatchObject({ guildName: 'Hopper', iconUrl: null });
    // The server is renamed and gets an icon: the workspace named after it follows.
    const icon = 'https://cdn.discordapp.com/icons/g-api/abc.png?size=128';
    await onCommunityJoined(sim.ctx, 'discord', 'g-api', 'Hopper HQ', { meta: { iconUrl: icon } });
    expect(await detail()).toMatchObject({ guildName: 'Hopper HQ', iconUrl: icon });
    const me = await request(app).get('/api/me').set(as(sim.founder)).expect(200);
    expect(me.body.workspaces.find((w: { id: string }) => w.id === g.workspaceId)).toMatchObject({ name: 'Hopper HQ', iconUrl: icon });
    // The icon removed: back to initials. A workspace given its own name keeps it.
    await sim.db.workspace.update({ where: { id: g.workspaceId }, data: { guildName: 'Hopper Labs' } });
    await onCommunityJoined(sim.ctx, 'discord', 'g-api', 'Hopper Chat', { meta: { iconUrl: null } });
    expect(await detail()).toMatchObject({ guildName: 'Hopper Labs', iconUrl: null });
  });

  it('explains bad input in words, and answers 4xx instead of failing', async () => {
    const app = createApp({ ctx: sim.ctx });
    const ws = `/api/w/${g.workspaceId}`;
    const err = async (res: request.Test, status: number) => (await res.expect(status)).body.error as string;
    expect(await err(request(app).patch(`${ws}/settings`).set(as(sim.founder)).send({ dailyBudgetUsd: 5000 }), 400)).toBe('Daily AI spending limit must be 1,000 or less.');
    expect(await err(request(app).patch(`${ws}/settings`).set(as(sim.founder)).send({ teamRoleIds: ['abc'] }), 400)).toMatch(/^Team roles: role IDs are 17 to 20 digits/);
    expect(await err(request(app).put(`${ws}/profile`).set(as(sim.founder)).send({ links: Array.from({ length: 13 }, (_, i) => ({ label: `L${i}`, url: `https://x.example/${i}` })) }), 400)).toBe('Key links: at most 12 can be added.');
    expect(await err(request(app).patch(`${ws}/people/someone`).set(as(sim.founder)).send({ role: 'owner' }), 400)).toBe('Role must be one of: admin, member.');
    expect(await err(request(app).get(`${ws}/feedback?status=bogus`).set(as(sim.founder)), 400)).toMatch(/^Status must be one of/);
    await request(app).get(`${ws}/feedback?kind=bug`).set(as(sim.founder)).expect(200);
    expect(await err(request(app).post(`${ws}/memories`).set(as(sim.founder)).set('content-type', 'application/json').send('not json'), 400)).toMatch(/couldn’t be read/);
    await request(app).get(`/api/telegram/setup/${encodeURIComponent('\u0000\u0000')}`).set(as(sim.founder)).expect(404);
    expect(await err(request(app).post(`${ws}/answers/00000000-0000-0000-0000-000000000000/correct`).set(as(sim.founder)).send({ text: 'hello there' }), 404)).toMatch(/That answer is gone/);
    await request(app).patch(`${ws}/memories/not-an-id`).set(as(sim.founder)).send({ content: 'hello there' }).expect(404);
    await request(app).delete(`${ws}/memories/not-an-id`).set(as(sim.founder)).expect(404);
  });

  it("doesn't let an edit overwrite a newer change to a fact, or bring back a deleted one", async () => {
    const app = createApp({ ctx: sim.ctx });
    const ws = `/api/w/${g.workspaceId}`;
    const mem = await sim.db.memory.create({ data: { workspaceId: g.workspaceId, kind: 'team_fact', content: 'Dark mode ships in May.', updatedAt: sim.clock.now() } });
    const opened = mem.updatedAt.toISOString();
    sim.clock.advance(60_000);
    await request(app).patch(`${ws}/memories/${mem.id}`).set(as(sim.founder)).send({ content: 'Dark mode ships in June.', question: '   ', expectedUpdatedAt: opened }).expect(200);
    const saved = await sim.db.memory.findUniqueOrThrow({ where: { id: mem.id } });
    expect(saved).toMatchObject({ content: 'Dark mode ships in June.', question: null });
    // A second tab that opened the fact before that save is turned down.
    const stale = await request(app).patch(`${ws}/memories/${mem.id}`).set(as(sim.founder)).send({ content: 'Dark mode ships in July.', expectedUpdatedAt: opened }).expect(409);
    expect(stale.body.error).toMatch(/Someone changed this fact/);
    await request(app).delete(`${ws}/memories/${mem.id}`).set(as(sim.founder)).expect(200);
    await request(app).delete(`${ws}/memories/${mem.id}`).set(as(sim.founder)).expect(404);
    const gone = await request(app).patch(`${ws}/memories/${mem.id}`).set(as(sim.founder)).send({ content: 'Dark mode ships in August.' }).expect(404);
    expect(gone.body.error).toMatch(/This fact was deleted/);
    expect((await sim.db.memory.findUniqueOrThrow({ where: { id: mem.id } })).content).toBe('Dark mode ships in June.');
  });
  it('scopes every mutation to the workspace', async () => {
    const app = createApp({ ctx: sim.ctx });
    const u = sim.user(other, 'u-x', 'x');
    await sim.say(other, u, other.feedback, 'Bug: the dashboard crashes with an error on login');
    const card = await sim.card(other, 'new_feedback');
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: other.workspaceId } });
    const mem = await sim.db.memory.count();
    // Founder of g can't act on other's card or item through g's workspace path.
    const action = await request(app).post(`/api/w/${g.workspaceId}/cards/${card.id}/action`).set(as(sim.founder)).send({ action: 'skip' });
    expect(action.status).toBe(409);
    await request(app).get(`/api/w/${g.workspaceId}/feedback/${item.id}`).set(as(sim.founder)).expect(404);
    await request(app).post(`/api/w/${g.workspaceId}/feedback/${item.id}/ship`).set(as(sim.founder)).expect(404);
    expect((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: card.id } })).status).toBe('open');
    expect(await sim.db.memory.count()).toBe(mem);
    // A fact held for its review date can only be confirmed through its own workspace.
    const held = await sim.db.memory.create({ data: { workspaceId: other.workspaceId, kind: 'team_fact', content: 'Dark mode ships next week.', needsReview: true, reviewBy: new Date(sim.clock.now().getTime() - 60_000) } });
    await request(app).post(`/api/w/${g.workspaceId}/memories/${held.id}/confirm`).set(as(sim.founder)).expect(409);
    expect((await sim.db.memory.findUniqueOrThrow({ where: { id: held.id } })).needsReview).toBe(true);
  });
  it('lists Discord roles for picking team roles, only for its own communities', async () => {
    const app = createApp({ ctx: sim.ctx });
    sim.discord.addRole('g-api', '200000000000000001', 'Moderators');
    const mine = await sim.db.community.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    const theirs = await sim.db.community.findFirstOrThrow({ where: { workspaceId: other.workspaceId } });
    const res = await request(app).get(`/api/w/${g.workspaceId}/communities/${mine.id}/roles`).set(as(sim.founder)).expect(200);
    expect(res.body.roles).toEqual([{ id: '200000000000000001', name: 'Moderators' }]);
    await request(app).get(`/api/w/${g.workspaceId}/communities/${theirs.id}/roles`).set(as(sim.founder)).expect(404);
  });
  it('tests and disconnects only its own trackers, and keeps a default', async () => {
    const app = createApp({ ctx: sim.ctx });
    const theirs = await sim.connect(other, 'linear', 'auto');
    await request(app).post(`/api/w/${g.workspaceId}/connections/${theirs.id}/test`).set(as(sim.founder)).expect(404);
    await request(app).delete(`/api/w/${g.workspaceId}/connections/${theirs.id}`).set(as(sim.founder)).expect(404);
    expect(await sim.db.trackerConnection.count({ where: { id: theirs.id } })).toBe(1);

    const linear = await sim.connect(g, 'linear', 'auto');
    const github = await sim.connect(g, 'github', 'auto');
    await sim.db.trackerConnection.update({ where: { id: github.id }, data: { isDefault: false } });
    await sim.db.trackerConnection.update({ where: { id: linear.id }, data: { isDefault: true } });
    expect((await request(app).post(`/api/w/${g.workspaceId}/connections/${linear.id}/test`).set(as(sim.founder)).expect(200)).body.ok).toBe(true);
    await request(app).delete(`/api/w/${g.workspaceId}/connections/${linear.id}`).set(as(sim.founder)).expect(200);
    expect(await sim.db.trackerConnection.count({ where: { id: linear.id } })).toBe(0);
    expect((await sim.db.trackerConnection.findUniqueOrThrow({ where: { id: github.id } })).isDefault).toBe(true);
  });
  it('inbox actions behave like Discord buttons', async () => {
    const app = createApp({ ctx: sim.ctx });
    const u = sim.user(g, 'u-r', 'r');
    await sim.say(g, u, g.feedback, 'Bug: the dashboard crashes with an error on login');
    const inbox = await request(app).get(`/api/w/${g.workspaceId}/inbox`).set(as(sim.founder)).expect(200);
    expect(inbox.body.cards).toHaveLength(1);
    const cardId = inbox.body.cards[0].id;
    await request(app).post(`/api/w/${g.workspaceId}/cards/${cardId}/action`).set(as(sim.founder)).send({ action: 'skip' }).expect(200);
    await request(app).post(`/api/w/${g.workspaceId}/cards/${cardId}/action`).set(as(sim.founder)).send({ action: 'skip' }).expect(409);
  });
  it('delete-all requires typing the server name', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).post(`/api/w/${g.workspaceId}/delete-all`).set(as(sim.founder)).send({ confirm: 'nope' }).expect(400);
    await request(app).post(`/api/w/${g.workspaceId}/delete-all`).set(as(sim.founder)).send({ confirm: 'Hopper' }).expect(200);
  });
  it('rejects an OAuth callback for a connection the workspace never started', async () => {
    const app = createApp({ ctx: sim.ctx, composio: { startConnect: async () => ({ redirectUrl: 'x', connectionId: 'c1' }), connectionStatus: async () => 'active' } });
    await request(app).get(`/api/oauth/composio/callback?ws=${g.workspaceId}&provider=linear&connected_account_id=attacker`).expect(400);
    expect(await sim.db.trackerConnection.count({ where: { workspaceId: g.workspaceId } })).toBe(0);
    await request(app).post(`/api/w/${g.workspaceId}/connect/linear`).set(as(sim.founder)).expect(200);
    await request(app).get(`/api/oauth/composio/callback?ws=${g.workspaceId}&provider=linear&connected_account_id=c1`).expect(302);
    expect(await sim.db.trackerConnection.count({ where: { workspaceId: g.workspaceId } })).toBe(1);
  });
  it('reconnecting replaces the account on the same connection, so filed issues keep being checked', async () => {
    const app = createApp({ ctx: sim.ctx, composio: { startConnect: async () => ({ redirectUrl: 'x', connectionId: 'c-new' }), connectionStatus: async () => 'active' } });
    const conn = await sim.connect(g, 'linear', 'auto');
    const theirs = await sim.connect(other, 'linear', 'auto');
    await request(app).post(`/api/w/${g.workspaceId}/connect/linear`).set(as(sim.founder)).send({ replaces: theirs.id }).expect(404);
    await request(app).post(`/api/w/${g.workspaceId}/connect/github`).set(as(sim.founder)).send({ replaces: conn.id }).expect(404);
    await request(app).post(`/api/w/${g.workspaceId}/connect/linear`).set(as(sim.founder)).send({ replaces: conn.id }).expect(200);
    await request(app).get(`/api/oauth/composio/callback?ws=${g.workspaceId}&provider=linear&connected_account_id=c-new`).expect(302);
    expect(await sim.db.trackerConnection.count({ where: { workspaceId: g.workspaceId } })).toBe(1);
    expect((await sim.db.trackerConnection.findUniqueOrThrow({ where: { id: conn.id } })).composioConnectionId).toBe('c-new');
  });
});

describe('pasted docs', () => {
  it('adds pasted docs, keeps their text out of the overview, and removes them', async () => {
    const app = createApp({ ctx: sim.ctx });
    const path = `/api/w/${g.workspaceId}/sources`;
    await request(app).post(path).set(as(sim.founder)).send({ kind: 'text', content: '   ' }).expect(400);
    const added = await request(app).post(path).set(as(sim.founder)).send({ kind: 'text', content: '# Refunds\n## Window\nFull refund within 14 days.' }).expect(200);
    expect(added.body.source.content).toBeUndefined();
    expect(added.body.source.title).toBe('Refunds');
    const overview = await request(app).get(`/api/w/${g.workspaceId}`).set(as(sim.founder)).expect(200);
    expect(overview.body.sources).toHaveLength(1);
    expect(overview.body.sources[0]).not.toHaveProperty('content');
    // Another workspace's founder can't remove it through their own workspace path.
    sim.discord.addMember('g-other', 'u-other-founder', 'o', { manage: true });
    await request(app).delete(`/api/w/${other.workspaceId}/sources/${added.body.source.id}`).set(as('u-other-founder')).expect(404);
    await request(app).delete(`${path}/${added.body.source.id}`).set(as(sim.founder)).expect(200);
    expect(await sim.db.source.count({ where: { workspaceId: g.workspaceId } })).toBe(0);
  });
});

describe('bot profile', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  it('sets the bot name and logo for this server only, and the bot introduces itself by it', async () => {
    const app = createApp({ ctx: sim.ctx });
    const path = `/api/w/${g.workspaceId}/bot-profile`;
    await request(app).put(path).set(as('u-member')).send({ name: 'Maus Helper' }).expect(403);
    await request(app).put(path).set(as(sim.founder)).send({ avatar: 'data:text/html;base64,PGI+' }).expect(400);
    await request(app).put(path).set(as(sim.founder)).send({ name: 'x'.repeat(33) }).expect(400);

    const res = await request(app).put(path).set(as(sim.founder)).send({ name: 'Maus Helper', avatar: png }).expect(200);
    expect(res.body.settings.botName).toBe('Maus Helper');
    expect(res.body.settings.botAvatarUrl).toMatch(/^https:/);
    expect(sim.discord.botProfiles.get('g-api')).toEqual({ nick: 'Maus Helper', avatar: png });
    expect(sim.discord.botProfiles.has('g-other')).toBe(false);

    const u = sim.user(g, 'u-q', 'q');
    await sim.say(g, u, g.help, `<@${sim.discord.botUserId}> who are you?`, { mentionsBot: true });
    expect(sim.publicIn(g).at(-1)?.content).toMatch(/Maus Helper/);

    // A name change alone keeps the logo, a logo change alone keeps the name; null goes back to Discord's default.
    const renamed = await request(app).put(path).set(as(sim.founder)).send({ name: 'Maus' }).expect(200);
    expect(renamed.body.settings.botAvatarUrl).toMatch(/^https:/);
    await request(app).put(path).set(as(sim.founder)).send({ avatar: png }).expect(200);
    expect(sim.discord.botProfiles.get('g-api')?.nick).toBe('Maus');
    const reset = await request(app).put(path).set(as(sim.founder)).send({ name: null, avatar: null }).expect(200);
    expect(reset.body.settings).toMatchObject({ botName: null, botAvatarUrl: null });

    // Discord drops the per-server profile when the bot leaves, so re-adding it forgets the stored one.
    await request(app).put(path).set(as(sim.founder)).send({ name: 'Maus' }).expect(200);
    await onCommunityLeft(sim.ctx, 'discord', 'g-api');
    await onCommunityJoined(sim.ctx, 'discord', 'g-api', 'Hopper');
    expect(settingsOf(await getWorkspace(sim.ctx, g.workspaceId)).botName).toBeNull();
  });
  it('explains a missing Discord permission instead of failing', async () => {
    sim.discord.setBotProfile = async () => {
      throw new PlatformError('missing_access', 'Missing Permissions');
    };
    const app = createApp({ ctx: sim.ctx });
    const res = await request(app).put(`/api/w/${g.workspaceId}/bot-profile`).set(as(sim.founder)).send({ name: 'Maus Helper' }).expect(400);
    expect(res.body.error).toMatch(/Change Nickname permission/);
    const logoOnly = await request(app).put(`/api/w/${g.workspaceId}/bot-profile`).set(as(sim.founder)).send({ avatar: 'data:image/png;base64,iVBORw0KGgo=' }).expect(400);
    expect(logoOnly.body.error).toMatch(/^Discord refused the change/);
    expect((await request(app).get(`/api/w/${g.workspaceId}`).set(as(sim.founder))).body.settings.botName).toBeNull();
  });
});

describe('health', () => {
  it('reports each check and returns 503 when one fails', async () => {
    const up = createApp({ ctx: sim.ctx, health: { redis: async () => true, gateway: async () => true } });
    const ok = await request(up).get('/health').expect(200);
    expect(ok.body.checks).toEqual({ db: true, redis: true, gateway: true });
    const down = createApp({ ctx: sim.ctx, health: { redis: async () => true, gateway: async () => false } });
    const bad = await request(down).get('/health').expect(503);
    expect(bad.body.ok).toBe(false);
  });
});

describe('Telegram in the dashboard', () => {
  const asTg = (id: number) => ({ 'x-test-telegram-id': String(id) });
  // The founder's dashboard sign-in, which the setup flow linked to their Telegram account; it set the workspace up, so it's the admin.
  const tgFounder = () => ({ 'x-test-telegram-id': String(sim.founderTg.id), 'x-test-user-id': 'dash-founder' });

  it('lets the Telegram founder open their workspace, and nobody else', async () => {
    const t = await sim.telegramGroup('Hopper TG');
    const member = sim.tgUser(t, 301, 'Member');
    const app = createApp({ ctx: sim.ctx });
    const res = await request(app).get(`/api/w/${t.workspaceId}`).set(tgFounder()).expect(200);
    expect(res.body.communities).toEqual([expect.objectContaining({ platform: 'telegram', name: 'Hopper TG', readsAll: true })]);
    expect(res.body.workspace.approvalPlatform).toBe('telegram');
    await request(app).get(`/api/w/${t.workspaceId}`).set(asTg(member.id)).expect(403);
    await request(app).get(`/api/w/${t.workspaceId}`).set(as(sim.founder)).expect(403);
    const me = await request(app).get('/api/me').set(tgFounder()).expect(200);
    expect(me.body.telegramGroups).toEqual([expect.objectContaining({ name: 'Hopper TG', workspaceId: t.workspaceId })]);
    const none = await request(app).get('/api/me').set(asTg(member.id)).expect(200);
    expect(none.body.telegramGroups).toEqual([]);
  });

  it("lists every community's channels and acts as the person's account on its platform", async () => {
    const t = await sim.telegramGroup('Hopper TG', { workspaceId: g.workspaceId });
    const app = createApp({ ctx: sim.ctx });
    const channels = await request(app).get(`/api/w/${g.workspaceId}/channels`).set(tgFounder()).expect(200);
    const platforms = new Set(channels.body.channels.map((c: { community: { platform: string } }) => c.community.platform));
    expect(platforms).toEqual(new Set(['discord', 'telegram']));
    expect(channels.body.channels).toContainEqual(expect.objectContaining({ id: t.main, name: 'Hopper TG' }));
    // A Telegram founder skips a card from the dashboard: the decision is recorded as their dashboard sign-in.
    await sim.say(g, sim.user(g, 'u-r', 'r'), g.feedback, 'Bug: the dashboard crashes with an error on login');
    const card = await sim.card(g, 'new_feedback');
    await request(app).post(`/api/w/${g.workspaceId}/cards/${card.id}/action`).set(tgFounder()).send({ action: 'skip' }).expect(200);
    expect((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: card.id } })).decidedBy).toBe('user:dash-founder');
    // The bot's per-server name is Discord's; it still works from a mixed workspace.
    await request(app).put(`/api/w/${g.workspaceId}/bot-profile`).set(tgFounder()).send({ name: 'Hops' }).expect(200);
  });

  it('hands out setup links only to signed-in managers, and reports progress to their owner', async () => {
    const off = createApp({ ctx: sim.ctx });
    await request(off).post('/api/telegram/setup').set(as(sim.founder)).send({}).expect(503);
    const app = createApp({ ctx: sim.ctx, telegramBotUsername: async () => 'cm_test_bot' });
    await request(app).post('/api/telegram/setup').send({}).expect(401);
    await request(app).post('/api/telegram/setup').set(as('u-member')).send({ workspaceId: g.workspaceId }).expect(403);
    const res = await request(app).post('/api/telegram/setup').set(as(sim.founder)).send({ workspaceId: g.workspaceId }).expect(200);
    expect(res.body.openUrl).toBe(`https://t.me/cm_test_bot?start=${res.body.code}`);
    expect(res.body.groupUrl).toBe(`https://t.me/cm_test_bot?startgroup=${res.body.code}`);
    const status = await request(app).get(`/api/telegram/setup/${res.body.code}`).set(as(sim.founder)).expect(200);
    expect(status.body).toMatchObject({ linked: false, done: false, expired: false });
    await request(app).get(`/api/telegram/setup/${res.body.code}`).set(as('u-member')).expect(404);
  });
});

describe('the team list', () => {
  // A teammate who signed in with Google: no chat account at all.
  const ana = { 'x-test-user-id': 'dash-ana', 'x-test-user-name': 'Ana' };
  const ws = () => `/api/w/${g.workspaceId}`;
  const invite = async (app: ReturnType<typeof createApp>, role: 'admin' | 'member' = 'member') => {
    const res = await request(app).post(`${ws()}/invites`).set(as(sim.founder)).send({ role }).expect(200);
    return String(res.body.url).split('/invite/')[1];
  };

  it('makes the first manager to open a workspace its admin; other managers then need an invite', async () => {
    const app = createApp({ ctx: sim.ctx });
    // The first page load sends several requests at once; each one claims, and all of them get in.
    const first = await Promise.all([ws(), `${ws()}/inbox`, `${ws()}/people`, `${ws()}/memories`].map((path) => request(app).get(path).set(as(sim.founder))));
    expect(first.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect((await request(app).get(ws()).set(as(sim.founder)).expect(200)).body.role).toBe('admin');
    expect(await sim.db.workspaceMember.count({ where: { workspaceId: g.workspaceId } })).toBe(1);
    sim.discord.addMember('g-api', 'u-cofounder', 'c', { manage: true });
    const denied = await request(app).get(ws()).set(as('u-cofounder')).expect(403);
    expect(denied.body.error).toMatch(/not on this workspace's team/);
    // Their home page lists the server as added, not as one they can open.
    const app2 = createApp({ ctx: sim.ctx, userGuilds: async () => [{ id: 'g-api', name: 'Hopper', canManage: true }] });
    const me = await request(app2).get('/api/me').set(as('u-cofounder')).expect(200);
    expect(me.body.workspaces).toEqual([]);
    expect(me.body.guilds).toEqual([expect.objectContaining({ workspaceId: g.workspaceId, canOpen: false })]);
  });

  it('gives a new workspace to one of two managers who open it at the same moment', async () => {
    const app = createApp({ ctx: sim.ctx });
    sim.discord.addMember('g-api', 'u-cofounder', 'c', { manage: true });
    const both = await Promise.all([as(sim.founder), as('u-cofounder')].map((who) => request(app).get(ws()).set(who)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await sim.db.workspaceMember.count({ where: { workspaceId: g.workspaceId, role: 'admin' } })).toBe(1);
  });

  it('closes a workspace whose bot was removed everywhere, and its invite links', async () => {
    const app = createApp({ ctx: sim.ctx });
    const token = await invite(app);
    await onCommunityLeft(sim.ctx, 'discord', 'g-api');
    await request(app).get(ws()).set(as(sim.founder)).expect(404);
    await request(app).get(`/api/invites/${token}`).expect(404);
  });

  it('wipes unused invite links with the data, and keeps the team', async () => {
    const app = createApp({ ctx: sim.ctx });
    const token = await invite(app);
    await request(app).post(`${ws()}/delete-all`).set(as(sim.founder)).send({ confirm: 'Hopper' }).expect(200);
    await request(app).post(`/api/invites/${token}/accept`).set(ana).expect(404);
    expect((await request(app).get(ws()).set(as(sim.founder)).expect(200)).body.role).toBe('admin');
  });

  it('adds one person per invite link, with the role picked, and nobody signs in twice with it', async () => {
    const app = createApp({ ctx: sim.ctx });
    const token = await invite(app);
    const preview = await request(app).get(`/api/invites/${token}`).expect(200);
    expect(preview.body).toEqual({ workspaceId: g.workspaceId, workspaceName: 'Hopper', role: 'member', state: 'valid', invitedBy: 'Test user' });
    await request(app).get(ws()).set(ana).expect(403);
    await request(app).post(`/api/invites/${token}/accept`).expect(401);
    expect((await request(app).post(`/api/invites/${token}/accept`).set(ana).expect(200)).body.workspaceId).toBe(g.workspaceId);
    expect((await request(app).get(ws()).set(ana).expect(200)).body.role).toBe('member');
    // Opening the link again is harmless for Ana and useless for anyone else.
    await request(app).post(`/api/invites/${token}/accept`).set(ana).expect(200);
    await request(app).post(`/api/invites/${token}/accept`).set({ 'x-test-user-id': 'dash-eve' }).expect(410);
    expect((await request(app).get(`/api/invites/${token}`).expect(200)).body.state).toBe('used');
    const me = await request(app).get('/api/me').set(ana).expect(200);
    expect(me.body.workspaces).toEqual([expect.objectContaining({ id: g.workspaceId, name: 'Hopper', role: 'member', platforms: ['discord'] })]);
    expect(me.body.user).toMatchObject({ userId: 'dash-ana', name: 'Ana', signIns: [] });
  });

  it('lets one person accept a link in several tabs at once, and says a link cancelled mid-accept is not valid', async () => {
    const app = createApp({ ctx: sim.ctx });
    const token = await invite(app);
    const tabs = await Promise.all(Array.from({ length: 5 }, () => request(app).post(`/api/invites/${token}/accept`).set(ana)));
    expect(tabs.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await sim.db.workspaceMember.count({ where: { workspaceId: g.workspaceId, userId: 'dash-ana' } })).toBe(1);

    // A cancelled link says so, rather than "already used".
    const cancelled = await invite(app);
    const row = await sim.db.workspaceInvite.findFirstOrThrow({ where: { workspaceId: g.workspaceId, usedAt: null } });
    await request(app).delete(`${ws()}/invites/${row.id}`).set(as(sim.founder)).expect(200);
    const res = await request(app).post(`/api/invites/${cancelled}/accept`).set({ 'x-test-user-id': 'dash-eve' }).expect(404);
    expect(res.body.error).toMatch(/not valid. It may have been cancelled/);
  });

  it('names who made each waiting link, and drops direction tricks from names', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).post(`/api/invites/${await invite(app)}/accept`).set({ 'x-test-user-id': 'dash-rtl' }).expect(200);
    await sim.db.user.update({ where: { id: 'dash-rtl' }, data: { name: '\u202eresu tseT nimdA' } });
    await invite(app);
    const people = await request(app).get(`${ws()}/people`).set(as(sim.founder)).expect(200);
    expect(people.body.invites[0]).toMatchObject({ createdByName: 'Test user' });
    expect(people.body.members.find((m: { userId: string }) => m.userId === 'dash-rtl').name).toBe('resu tseT nimdA');
  });

  it('turns down expired, revoked and unknown links, and another workspace can’t revoke them', async () => {
    const app = createApp({ ctx: sim.ctx });
    const expired = await invite(app);
    sim.clock.advance(8 * 86_400_000);
    await request(app).post(`/api/invites/${expired}/accept`).set(ana).expect(410);
    const revoked = await invite(app);
    const people = await request(app).get(`${ws()}/people`).set(as(sim.founder)).expect(200);
    expect(people.body.invites).toHaveLength(1);
    sim.discord.addMember('g-other', 'u-other-founder', 'o', { manage: true });
    await request(app).delete(`/api/w/${other.workspaceId}/invites/${people.body.invites[0].id}`).set(as('u-other-founder')).expect(404);
    await request(app).delete(`${ws()}/invites/${people.body.invites[0].id}`).set(as(sim.founder)).expect(200);
    await request(app).post(`/api/invites/${revoked}/accept`).set(ana).expect(404);
    await request(app).get('/api/invites/not-a-real-token').expect(404);
    await request(app).get(ws()).set(ana).expect(403);
  });

  it('lets members do the daily work, and only admins change the setup', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).post(`/api/invites/${await invite(app)}/accept`).set(ana).expect(200);
    await request(app).patch(`${ws()}/settings`).set(ana).send({ dailyBudgetUsd: 50 }).expect(403);
    await request(app).post(`${ws()}/invites`).set(ana).send({ role: 'admin' }).expect(403);
    await request(app).post(`${ws()}/delete-all`).set(ana).send({ confirm: 'Hopper' }).expect(403);
    await request(app).put(`${ws()}/bot-profile`).set(ana).send({ name: 'Mine' }).expect(403);
    expect((await request(app).get(`${ws()}/people`).set(ana).expect(200)).body).toMatchObject({ you: 'dash-ana', invites: [] });

    // Cards work without any chat account, and say who decided.
    const conn = await sim.connect(g, 'linear', 'auto');
    await sim.say(g, sim.user(g, 'u-r', 'r'), g.feedback, 'Bug: the dashboard crashes with an error on login');
    const card = await sim.card(g, 'new_feedback');
    // Turning on automatic filing is an admin's, however the action is spelled.
    await request(app).post(`${ws()}/cards/${card.id}/action`).set(ana).send({ action: 'always_create' }).expect(409);
    await request(app).post(`${ws()}/cards/${card.id}/action`).set(ana).send({ action: 'always_create:x' }).expect(400);
    await request(app).post(`${ws()}/cards/${card.id}:always_create/action`).set(ana).send({ action: 'skip' }).expect(400);
    // Actions that carry an id, like a memory card's "Keep", still get through to the card.
    await request(app).post(`${ws()}/cards/${card.id}/action`).set(ana).send({ action: `keep_${conn.id}` }).expect(409);
    expect((await sim.db.trackerConnection.findUniqueOrThrow({ where: { id: conn.id } })).alwaysCreate).toBe(false);
    await request(app).post(`${ws()}/cards/${card.id}/action`).set(ana).send({ action: 'skip' }).expect(200);
    expect((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: card.id } })).decidedBy).toBe('user:dash-ana');
    expect(await actorText(sim.ctx, 'user:dash-ana')).toBe('Ana');
    expect(await actorText(sim.ctx, '123456789012345678')).toBe('<@123456789012345678>');
  });

  it('changes roles and removes people, but always keeps an admin', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).post(`/api/invites/${await invite(app)}/accept`).set(ana).expect(200);
    const founderId = `test-${sim.founder}`;
    await request(app).delete(`${ws()}/people/${founderId}`).set(ana).expect(403);
    await request(app).patch(`${ws()}/people/dash-ana`).set(as(sim.founder)).send({ role: 'admin' }).expect(200);
    // An admin made a member can't invite any more, so the links they made stop working, setup links included.
    await request(app).post(`/api/invites/${await invite(app, 'member')}/accept`).set({ 'x-test-user-id': 'dash-bo' }).expect(200);
    await request(app).patch(`${ws()}/people/dash-bo`).set(as(sim.founder)).send({ role: 'admin' }).expect(200);
    const bosLink = String((await request(app).post(`${ws()}/invites`).set({ 'x-test-user-id': 'dash-bo' }).send({ role: 'member' }).expect(200)).body.url).split('/invite/')[1];
    const tgApp = createApp({ ctx: sim.ctx, telegramBotUsername: async () => 'cm_test_bot' });
    await request(tgApp).post('/api/telegram/setup').set({ 'x-test-user-id': 'dash-bo' }).send({ workspaceId: g.workspaceId }).expect(200);
    await request(app).patch(`${ws()}/people/dash-bo`).set(ana).send({ role: 'member' }).expect(200);
    await request(app).post(`/api/invites/${bosLink}/accept`).set({ 'x-test-user-id': 'dash-eve' }).expect(404);
    expect(await sim.db.linkCode.count({ where: { userId: 'dash-bo', workspaceId: g.workspaceId } })).toBe(0);
    await request(app).patch(`${ws()}/people/dash-ana`).set({ 'x-test-user-id': 'dash-bo' }).send({ role: 'member' }).expect(403);
    // Admins demote and remove each other, but one always stays.
    await request(app).delete(`${ws()}/people/dash-bo`).set(ana).expect(200);
    const people = await request(app).get(`${ws()}/people`).set(ana).expect(200);
    expect(people.body.members).toHaveLength(2);
    expect(people.body.members).toEqual(expect.arrayContaining([expect.objectContaining({ userId: founderId, role: 'admin' }), expect.objectContaining({ userId: 'dash-ana', name: 'Ana', role: 'admin', email: null })]));
  });

  it('keeps the owner: nobody else can demote or remove them, and only they delete all data or hand it on', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).post(`/api/invites/${await invite(app, 'admin')}/accept`).set(ana).expect(200);
    const founderId = `test-${sim.founder}`;
    expect((await request(app).get(ws()).set(as(sim.founder)).expect(200)).body.owner).toEqual({ name: 'Test user', you: true });
    expect((await request(app).get(ws()).set(ana).expect(200)).body.owner).toEqual({ name: 'Test user', you: false });
    expect((await request(app).get(`${ws()}/people`).set(ana).expect(200)).body.ownerId).toBe(founderId);

    // Another admin can't take the workspace over.
    const demote = await request(app).patch(`${ws()}/people/${founderId}`).set(ana).send({ role: 'member' }).expect(403);
    expect(demote.body.error).toBe('Test user owns this workspace, so nobody else can change their role or remove them.');
    await request(app).delete(`${ws()}/people/${founderId}`).set(ana).expect(403);
    const wipe = await request(app).post(`${ws()}/delete-all`).set(ana).send({ confirm: 'Hopper' }).expect(403);
    expect(wipe.body.error).toBe('Only the owner, Test user, can delete all data.');
    await request(app).post(`${ws()}/owner`).set(ana).send({ userId: 'dash-ana' }).expect(403);

    // Nor can the owner just walk away: they hand the workspace on first.
    expect((await request(app).delete(`${ws()}/people/${founderId}`).set(as(sim.founder)).expect(409)).body.error).toMatch(/make another admin the owner first/);
    await request(app).patch(`${ws()}/people/${founderId}`).set(as(sim.founder)).send({ role: 'member' }).expect(409);
    await request(app).post(`/api/invites/${await invite(app, 'member')}/accept`).set({ 'x-test-user-id': 'dash-bo' }).expect(200);
    await request(app).post(`${ws()}/owner`).set(as(sim.founder)).send({ userId: 'dash-bo' }).expect(409);
    await request(app).post(`${ws()}/owner`).set(as(sim.founder)).send({ userId: 'dash-ana' }).expect(200);
    expect((await sim.db.workspace.findUniqueOrThrow({ where: { id: g.workspaceId } })).ownerUserId).toBe('dash-ana');

    // Now Ana owns it, and the founder is an admin like any other.
    await request(app).delete(`${ws()}/people/dash-ana`).set(as(sim.founder)).expect(403);
    await request(app).delete(`${ws()}/people/${founderId}`).set(as(sim.founder)).expect(200);
    await request(app).get(ws()).set(as(sim.founder)).expect(403);
    await request(app).post(`${ws()}/delete-all`).set(ana).send({ confirm: 'Hopper' }).expect(200);
  });

  it('makes whoever sets a workspace up its owner', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).get(ws()).set(as(sim.founder)).expect(200);
    expect((await sim.db.workspace.findUniqueOrThrow({ where: { id: g.workspaceId } })).ownerUserId).toBe(`test-${sim.founder}`);
    // A workspace from before owners: any admin may name one, then the rules hold.
    await sim.db.workspace.update({ where: { id: g.workspaceId }, data: { ownerUserId: null } });
    expect((await request(app).get(ws()).set(as(sim.founder)).expect(200)).body.owner).toEqual({ name: null, you: false });
    // Without one, the old rule still keeps an admin.
    expect((await request(app).delete(`${ws()}/people/test-${sim.founder}`).set(as(sim.founder)).expect(409)).body.error).toMatch(/at least one admin/);
    await request(app).post(`${ws()}/owner`).set(as(sim.founder)).send({ userId: `test-${sim.founder}` }).expect(200);
    expect((await request(app).get(ws()).set(as(sim.founder)).expect(200)).body.owner).toEqual({ name: 'Test user', you: true });
  });
});

describe('dashboard teammates in the chat', () => {
  it("counts a teammate's linked Discord account as team, only while they're on the list", async () => {
    const app = createApp({ ctx: sim.ctx });
    const ws = `/api/w/${g.workspaceId}`;
    const link = await request(app).post(`${ws}/invites`).set(as(sim.founder)).send({ role: 'member' }).expect(200);
    const ana = { 'x-test-user-id': 'dash-ana', 'x-test-user-name': 'Ana' };
    await request(app).post(`/api/invites/${String(link.body.url).split('/invite/')[1]}/accept`).set(ana).expect(200);
    // Ana is an ordinary member of the server, with no team role, who linked her Discord account to her dashboard sign-in.
    const chatAna = sim.user(g, 'u-ana', 'Ana');
    await sim.db.account.create({ data: { id: 'acc-ana', userId: 'dash-ana', providerId: 'discord', accountId: chatAna } });
    await sim.say(g, chatAna, g.help, 'How do I reset my password?');
    const said = await sim.db.communityMessage.findFirstOrThrow({ where: { authorId: chatAna }, orderBy: { postedAt: 'desc' } });
    expect(said.isTeam).toBe(true);
    expect(await sim.db.answer.count({ where: { messageId: said.id, decision: 'posted' } })).toBe(0);

    // Taken off the list, she's a community member like any other.
    await request(app).delete(`${ws}/people/dash-ana`).set(as(sim.founder)).expect(200);
    await sim.say(g, chatAna, g.help, 'And how do I change my email?');
    const later = await sim.db.communityMessage.findFirstOrThrow({ where: { authorId: chatAna }, orderBy: { postedAt: 'desc' } });
    expect(later.id).not.toBe(said.id);
    expect(later.isTeam).toBe(false);
  });
});

describe('invite emails', () => {
  const ws = () => `/api/w/${g.workspaceId}`;

  it('emails a link that works once, and still hands over the link when the email fails', async () => {
    const sent: Email[] = [];
    const app = createApp({ ctx: sim.ctx, mailer: { send: async (e) => void sent.push(e) } });
    const res = await request(app).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'member', email: '  Ana@Example.com ' }).expect(200);
    expect(res.body).toMatchObject({ emailed: true, emailError: null, invite: { email: 'ana@example.com', role: 'member' } });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'ana@example.com', subject: 'Test user invited you to Hopper on Folktender' });
    expect(sent[0].text).toContain(res.body.url);
    const people = await request(app).get(`${ws()}/people`).set(as(sim.founder)).expect(200);
    expect(people.body).toMatchObject({ canEmail: true, invites: [expect.objectContaining({ email: 'ana@example.com' })] });
    await request(app).post(`/api/invites/${String(res.body.url).split('/invite/')[1]}/accept`).set({ 'x-test-user-id': 'dash-ana' }).expect(200);

    const failing = createApp({ ctx: sim.ctx, mailer: { send: async () => { throw new Error('SMTP said no'); } } });
    const failed = await request(failing).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'admin', email: 'bo@example.com' }).expect(200);
    expect(failed.body).toMatchObject({ emailed: false, emailError: expect.stringMatching(/Copy the link/) });
    expect(failed.body.url).toMatch(/\/invite\//);

    await request(app).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'member', email: 'not an email' }).expect(400);
    // An empty email field just makes a link.
    expect((await request(app).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'member', email: '' }).expect(200)).body.emailed).toBe(false);
  });

  it('needs email set up, and caps how many a workspace sends a day', async () => {
    const off = createApp({ ctx: sim.ctx });
    await request(off).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'member', email: 'ana@example.com' }).expect(503);
    expect((await request(off).get(`${ws()}/people`).set(as(sim.founder)).expect(200)).body.canEmail).toBe(false);

    const app = createApp({ ctx: sim.ctx, mailer: { send: async () => undefined } });
    for (let i = 0; i < INVITE_EMAILS_PER_DAY; i++) {
      const res = await request(app).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'member', email: `p${i}@example.com` }).expect(200);
      // Turning a link off doesn't give the send back.
      await request(app).delete(`${ws()}/invites/${res.body.invite.id}`).set(as(sim.founder)).expect(200);
    }
    await request(app).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'member', email: 'one-more@example.com' }).expect(429);
    // A turned-down invite leaves no link behind.
    expect(await sim.db.workspaceInvite.count({ where: { workspaceId: g.workspaceId, email: 'one-more@example.com' } })).toBe(0);
    sim.clock.advance(86_400_000 + 1);
    await request(app).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'member', email: 'next-day@example.com' }).expect(200);
  });

  it('lists only the sign-ins this server offers', () => {
    expect(inviteEmail({ inviter: 'Mia', workspaceName: 'Hopper', role: 'member', url: 'https://cm.example/invite/abc', signInWays: 'Discord or Telegram' }).text).toContain('You can sign in with Discord or Telegram.');
    expect(inviteEmail({ inviter: 'Mia', workspaceName: 'Hopper', role: 'member', url: 'https://cm.example/invite/abc' }).text).not.toContain('sign in with');
  });

  it('caps invite emails even when they are sent all at once', async () => {
    const sent: Email[] = [];
    const app = createApp({ ctx: sim.ctx, mailer: { send: async (e) => void sent.push(e) } });
    const all = await Promise.all(Array.from({ length: INVITE_EMAILS_PER_DAY + 5 }, (_, i) => request(app).post(`${ws()}/invites`).set(as(sim.founder)).send({ role: 'member', email: `burst${i}@example.com` })));
    expect(all.filter((r) => r.status === 200)).toHaveLength(INVITE_EMAILS_PER_DAY);
    expect(all.filter((r) => r.status === 429)).toHaveLength(5);
    expect(sent).toHaveLength(INVITE_EMAILS_PER_DAY);
  });

  it("escapes people's names in the email", () => {
    const email = inviteEmail({ inviter: 'Eve <script>', workspaceName: 'Hop "&" per\nBcc: x', role: 'admin', url: 'https://cm.example/invite/abc' });
    expect(email.html).toContain('Eve &lt;script&gt;');
    expect(email.html).toContain('Hop &quot;&amp;&quot; per Bcc: x');
    expect(email.subject).not.toContain('\n');
    expect(email.text).toContain('as an admin');
  });
});

describe('one workspace for every community', () => {
  const second = { id: '111111111111111111', name: 'Second', canManage: true };
  const theirs = { id: '222222222222222222', name: 'Theirs', canManage: true };
  const notMine = { id: '333333333333333333', name: 'Not mine', canManage: false };
  const appWithGuilds = () => createApp({ ctx: sim.ctx, userGuilds: async () => [second, theirs, notMine] });

  it.runIf(Boolean(env.DISCORD_APP_ID))('adds a Discord server to the workspace an admin added it from', async () => {
    const app = appWithGuilds();
    const add = `/api/w/${g.workspaceId}/discord/add`;
    // Only the workspace's admins, only for servers they manage on Discord.
    const link = await request(app).post(`/api/w/${g.workspaceId}/invites`).set(as(sim.founder)).send({ role: 'member' }).expect(200);
    const mem = { 'x-test-discord-id': 'u-mem', 'x-test-user-id': 'dash-mem' };
    await request(app).post(`/api/invites/${String(link.body.url).split('/invite/')[1]}/accept`).set(mem).expect(200);
    await request(app).post(add).set(mem).send({ guildId: second.id }).expect(403);
    await request(app).post(add).set(as(sim.founder)).send({ guildId: notMine.id }).expect(403);
    await request(app).post(add).set(as(sim.founder)).send({ guildId: 'g-api' }).expect(400);

    const res = await request(app).post(add).set(as(sim.founder)).send({ guildId: second.id }).expect(200);
    const url = new URL(res.body.url);
    expect(url.searchParams.get('guild_id')).toBe(second.id);
    expect(url.searchParams.get('disable_guild_select')).toBe('true');
    // The bot joins the server: it lands in this workspace instead of starting one.
    expect((await onCommunityJoined(sim.ctx, 'discord', second.id, 'Second')).id).toBe(g.workspaceId);
    expect(await sim.db.community.count({ where: { workspaceId: g.workspaceId } })).toBe(2);
    expect(await sim.db.linkCode.count({ where: { kind: 'add', usedAt: null } })).toBe(0);
    const detail = await request(app).get(`/api/w/${g.workspaceId}`).set(as(sim.founder)).expect(200);
    expect(detail.body.communities.map((c: { name: string }) => c.name)).toEqual(['Hopper', 'Second']);
    await request(app).post(add).set(as(sim.founder)).send({ guildId: second.id }).expect(409);

    // A server that already has its own workspace stays in it.
    expect((await onCommunityJoined(sim.ctx, 'discord', theirs.id, 'Theirs')).id).not.toBe(g.workspaceId);
    const taken = await request(app).post(add).set(as(sim.founder)).send({ guildId: theirs.id }).expect(409);
    expect(taken.body.error).toMatch(/already has its own workspace/);
  });

  it.runIf(Boolean(env.DISCORD_APP_ID))('starts a new workspace when the note expired or its workspace was removed', async () => {
    const app = appWithGuilds();
    await request(app).post(`/api/w/${g.workspaceId}/discord/add`).set(as(sim.founder)).send({ guildId: second.id }).expect(200);
    sim.clock.advance(31 * 60_000);
    expect((await onCommunityJoined(sim.ctx, 'discord', second.id, 'Second')).id).not.toBe(g.workspaceId);

    await request(app).post(`/api/w/${g.workspaceId}/discord/add`).set(as(sim.founder)).send({ guildId: theirs.id }).expect(200);
    await sim.db.workspace.update({ where: { id: g.workspaceId }, data: { status: 'removed' } });
    expect((await onCommunityJoined(sim.ctx, 'discord', theirs.id, 'Theirs')).id).not.toBe(g.workspaceId);
  });

  it.runIf(Boolean(env.DISCORD_APP_ID))('starts a workspace at sign-up and attaches its first server to it', async () => {
    const app = appWithGuilds();
    const founder = { 'x-test-discord-id': 'u-newbie', 'x-test-user-id': 'dash-newbie' };
    await request(app).post('/api/workspaces').set(founder).send({ name: ' ', communityType: 'software' }).expect(400);
    const made = await request(app).post('/api/workspaces').set(founder).send({ name: 'Maple', communityType: 'creator' }).expect(201);
    const id = made.body.id as string;
    // Before any community: it opens, named after the product, with the founder as its admin.
    const before = await request(app).get(`/api/w/${id}`).set(founder).expect(200);
    expect(before.body).toMatchObject({ workspace: { guildName: 'Maple', guildId: null, approvalPlatform: null }, communities: [], role: 'admin', settings: { communityType: 'creator', communityTypeChosen: true } });
    // Its first server attaches to it and takes the approval cards; the product keeps its name.
    await request(app).post(`/api/w/${id}/discord/add`).set(founder).send({ guildId: second.id }).expect(200);
    expect((await onCommunityJoined(sim.ctx, 'discord', second.id, 'Second')).id).toBe(id);
    expect((await request(app).get(`/api/w/${id}`).set(founder).expect(200)).body.workspace).toMatchObject({ guildName: 'Maple', guildId: second.id, approvalPlatform: 'discord' });
    // Three started and none connected is enough until one of them is.
    for (const name of ['A', 'B', 'C']) await request(app).post('/api/workspaces').set(founder).send({ name, communityType: 'software' }).expect(201);
    await request(app).post('/api/workspaces').set(founder).send({ name: 'D', communityType: 'software' }).expect(409);
  });

  it('says which community each question, report, card and fact came from', async () => {
    const app = createApp({ ctx: sim.ctx });
    // The Telegram setup makes the founder's dashboard sign-in the workspace's admin.
    const t = await sim.telegramGroup('Hopper TG', { workspaceId: g.workspaceId });
    const founder = { 'x-test-user-id': 'dash-founder' };
    const discord = await sim.db.community.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platform: 'discord' } });
    const telegram = await sim.db.community.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platform: 'telegram' } });
    const r = sim.user(g, 'u-r', 'r');
    await sim.say(g, r, g.feedback, 'Bug: the dashboard crashes with an error on login');
    const card = await sim.card(g, 'new_feedback');
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });

    const feedback = await request(app).get(`/api/w/${g.workspaceId}/feedback`).set(founder).expect(200);
    expect(feedback.body.items.find((i: { id: string }) => i.id === item.id).communityIds).toEqual([discord.id]);
    const inbox = await request(app).get(`/api/w/${g.workspaceId}/inbox`).set(founder).expect(200);
    expect(inbox.body.cards.find((c: { id: string }) => c.id === card.id).communityIds).toEqual([discord.id]);

    // A fact learned from a team message in Telegram names Telegram; one typed on the dashboard names nothing.
    const message = await sim.db.communityMessage.create({
      data: { workspaceId: g.workspaceId, communityId: telegram.id, platformMessageId: `${t.chatId}:7`, channelId: t.main, authorId: String(sim.founderTg.id), authorName: 'Aditya', isTeam: true, content: 'Exports are CSV only for now.', postedAt: sim.clock.now() },
    });
    await sim.db.memory.create({ data: { workspaceId: g.workspaceId, kind: 'team_fact', content: 'Exports are CSV only.', sourceMessageId: message.id } });
    await sim.db.memory.create({ data: { workspaceId: g.workspaceId, kind: 'team_fact', content: 'Dark mode is on the roadmap.' } });
    const memories = await request(app).get(`/api/w/${g.workspaceId}/memories`).set(founder).expect(200);
    const byContent = (text: string) => memories.body.memories.find((m: { content: string }) => m.content === text);
    expect(byContent('Exports are CSV only.').communityId).toBe(telegram.id);
    expect(byContent('Dark mode is on the roadmap.').communityId).toBeNull();
  });
});

describe('community types, areas, Done and PDFs (docs/communities-plan.md)', () => {
  /** A one-page PDF with one line of text. */
  const tinyPdf = (line: string) => {
    const content = `BT /F1 18 Tf 40 760 Td (${line}) Tj ET`;
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(pdf, 'latin1');
  };

  it('saves the community type and marks the setup question answered', async () => {
    const app = createApp({ ctx: sim.ctx });
    await request(app).patch(`/api/w/${g.workspaceId}/settings`).set(as(sim.founder)).send({ communityType: 'pirates' }).expect(400);
    const res = await request(app).patch(`/api/w/${g.workspaceId}/settings`).set(as(sim.founder)).send({ communityType: 'course' }).expect(200);
    expect(res.body.settings).toMatchObject({ communityType: 'course', communityTypeChosen: true });
    // Setting the flag directly isn't allowed: only answering the question sets it.
    const other2 = await request(app).patch(`/api/w/${other.workspaceId}/settings`).set(as(sim.founder)).send({ communityTypeChosen: true });
    expect(other2.status === 200 ? other2.body.settings.communityTypeChosen : false).toBe(false);
  });

  it('keeps areas to the workspace’s own channels and refuses another workspace’s', async () => {
    const app = createApp({ ctx: sim.ctx });
    const made = await request(app)
      .post(`/api/w/${g.workspaceId}/areas`)
      .set(as(sim.founder))
      .send({ name: 'Members', channels: [{ communityId: g.communityId, channelId: g.general }, { communityId: other.communityId, channelId: other.general }] })
      .expect(200);
    expect(made.body.area.channels).toEqual([{ communityId: g.communityId, channelId: g.general }]);
    await request(app).post(`/api/w/${g.workspaceId}/areas`).set(as(sim.founder)).send({ name: 'Members', channels: [] }).expect(409);
    expect((await request(app).get(`/api/w/${g.workspaceId}/areas`).set(as(sim.founder)).expect(200)).body.areas).toHaveLength(1);
    // Another workspace can't see, change or delete it.
    sim.discord.addMember('g-other', 'u-other-founder', 'o', { manage: true });
    await request(app).delete(`/api/w/${other.workspaceId}/areas/${made.body.area.id}`).set(as(sim.founder)).expect(404);
    await request(app).delete(`/api/w/${g.workspaceId}/areas/${made.body.area.id}`).set(as(sim.founder)).expect(200);
  });

  it('marks an item done or declined only in its own workspace', async () => {
    const app = createApp({ ctx: sim.ctx });
    await sim.say(g, sim.user(g, 'u-ana', 'ana'), g.help, 'the replay for week two is broken, audio stops after ten minutes');
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    await request(app).post(`/api/w/${other.workspaceId}/feedback/${item.id}/done`).set(as(sim.founder)).send({ outcome: 'Fixed.' }).expect(404);
    await request(app).post(`/api/w/${g.workspaceId}/feedback/${item.id}/done`).set(as(sim.founder)).send({ outcome: '  ' }).expect(400);
    await request(app).post(`/api/w/${g.workspaceId}/feedback/${item.id}/done`).set(as(sim.founder)).send({ outcome: 'The week two replay is fixed.' }).expect(200);
    expect((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).outcome).toBe('The week two replay is fixed.');
    await request(app).post(`/api/w/${g.workspaceId}/feedback/${item.id}/decline`).set(as(sim.founder)).send({ reason: '' }).expect(409);
  });

  it('adds an uploaded PDF as docs titled with its file name, and refuses what isn’t a PDF', async () => {
    const app = createApp({ ctx: sim.ctx });
    const res = await request(app)
      .post(`/api/w/${g.workspaceId}/sources/pdf`)
      .set(as(sim.founder))
      .set('content-type', 'application/pdf')
      .set('x-file-name', encodeURIComponent('Course handbook.pdf'))
      .send(tinyPdf('Replays are posted in the portal within 24 hours of every live call.'))
      .expect(200);
    expect(res.body.cut).toBe(false);
    const source = await sim.db.source.findFirstOrThrow({ where: { workspaceId: g.workspaceId, kind: 'text' } });
    expect(source.title).toBe('Course handbook');
    expect(source.content).toContain('Replays are posted in the portal');
    await request(app).post(`/api/w/${g.workspaceId}/sources/pdf`).set(as(sim.founder)).set('content-type', 'application/pdf').send(Buffer.from('not a pdf at all')).expect(400);
  });
});
