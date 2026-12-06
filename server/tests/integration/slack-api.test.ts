import { createHmac } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/api/app';
import { Sim, type SlackFixture } from '../../src/sim/harness';

let sim: Sim;
let f: SlackFixture;

beforeEach(async () => {
  sim = await Sim.create('offline');
  f = await sim.slackTeam('Hopper Slack');
});

/** Headers Slack signs a request with, at the simulator's time. */
function signed(body: string, secret = sim.slack.signingSecret) {
  const ts = String(Math.floor(sim.clock.now().getTime() / 1_000));
  return { 'x-slack-request-timestamp': ts, 'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}` };
}

const asSlack = (id: string, userId = 'dash-founder') => ({ 'x-test-slack-id': id, 'x-test-user-id': userId });

describe('Slack hooks', () => {
  it('refuses unsigned requests and answers the URL check', async () => {
    const app = createApp({ ctx: sim.ctx, slack: sim.slackConfig });
    const challenge = JSON.stringify({ type: 'url_verification', challenge: 'abc' });
    await request(app).post('/api/hooks/slack/events').set('content-type', 'application/json').send(challenge).expect(401);
    await request(app).post('/api/hooks/slack/events').set({ ...signed(challenge, 'wrong'), 'content-type': 'application/json' }).send(challenge).expect(401);
    const res = await request(app).post('/api/hooks/slack/events').set({ ...signed(challenge), 'content-type': 'application/json' }).send(challenge).expect(200);
    expect(res.body).toEqual({ challenge: 'abc' });
  });

  it('before Slack is configured, answers only the URL check its manifest setup sends', async () => {
    const app = createApp({ ctx: sim.ctx });
    const challenge = JSON.stringify({ type: 'url_verification', challenge: 'abc' });
    expect((await request(app).post('/api/hooks/slack/events').set('content-type', 'application/json').send(challenge).expect(200)).body).toEqual({ challenge: 'abc' });
    const event = JSON.stringify({ type: 'event_callback', event_id: 'Ev1', team_id: f.teamId, event: { type: 'app_uninstalled' } });
    await request(app).post('/api/hooks/slack/events').set('content-type', 'application/json').send(event).expect(401);
    await request(app).post('/api/hooks/slack/events').set('content-type', 'application/json').send('not json').expect(401);
    await request(app).post('/api/hooks/slack/commands').send('team_id=T1').expect(401);
  });

  it('queues events once per event id, and runs commands and clicks', async () => {
    const app = createApp({ ctx: sim.ctx, slack: sim.slackConfig });
    const nina = sim.slackUser(f, 'Nina');
    const { body } = sim.slack.message(f.teamId, f.general, nina, 'the dashboard shows a 500 error on the dead letter page');
    const raw = JSON.stringify(body);
    for (let i = 0; i < 2; i++) await request(app).post('/api/hooks/slack/events').set({ ...signed(raw), 'content-type': 'application/json' }).send(raw).expect(200);
    await sim.drain();
    expect(await sim.db.communityMessage.count({ where: { workspaceId: f.workspaceId } })).toBe(1);

    const command = new URLSearchParams(sim.slack.command(f.teamId, nina, '/cm-optout') as unknown as Record<string, string>).toString();
    await request(app).post('/api/hooks/slack/commands').set({ ...signed(command), 'content-type': 'application/x-www-form-urlencoded' }).send(command).expect(200);
    // Slack's certificate check on the command URL is unsigned and only wants a 200.
    await request(app).post('/api/hooks/slack/commands').set('content-type', 'application/x-www-form-urlencoded').send('ssl_check=1&token=x').expect(200);
    await sim.drain();
    expect(sim.slack.responses.at(-1)?.text).toMatch(/won't be mentioned/);

    // A button that needs words opens a form through the interactions hook, and an empty one is refused there.
    await sim.slackSay(f, nina, f.help, 'Is there an official Ruby SDK for Rails apps?');
    const card = await sim.card(f, 'escalation');
    const click = new URLSearchParams({ payload: JSON.stringify(sim.slack.click(f.teamId, f.founder, await sim.slackCard(card), 'Answer it')) }).toString();
    await request(app).post('/api/hooks/slack/interactions').set({ ...signed(click), 'content-type': 'application/x-www-form-urlencoded' }).send(click).expect(200);
    expect(sim.slack.views.at(-1)?.view).toMatchObject({ callback_id: `${card.id}:answer` });
    const submit = new URLSearchParams({ payload: JSON.stringify(sim.slack.submit(f.teamId, f.founder, { text: '' })) }).toString();
    const errors = await request(app).post('/api/hooks/slack/interactions').set({ ...signed(submit), 'content-type': 'application/x-www-form-urlencoded' }).send(submit).expect(200);
    expect(errors.body).toEqual({ response_action: 'errors', errors: { text: 'Fill this in, please.' } });
  });
});

describe('Slack in the dashboard', () => {
  it('installs only for the person who started it, and attaches to a workspace only for its managers', async () => {
    const off = createApp({ ctx: sim.ctx });
    await request(off).post('/api/slack/install').set(asSlack(f.founder)).send({}).expect(503);
    const app = createApp({ ctx: sim.ctx, slack: sim.slackConfig });
    await request(app).post('/api/slack/install').send({}).expect(401);
    const member = sim.slackUser(f, 'Member');
    await request(app).post('/api/slack/install').set(asSlack(member, 'dash-member')).send({ workspaceId: f.workspaceId }).expect(403);
    const res = await request(app).post('/api/slack/install').set(asSlack(f.founder)).send({}).expect(200);
    const url = new URL(res.body.url);
    expect(url.origin + url.pathname).toBe('https://slack.com/oauth/v2/authorize');
    expect(url.searchParams.get('scope')).toContain('chat:write');
    const state = url.searchParams.get('state')!;

    const team = sim.slack.addTeam('New Slack');
    const admin = sim.slack.addUser(team, 'Ada', { admin: true });
    const code = sim.slack.authorize(team, admin);
    const signedOut = await request(app).get(`/api/slack/oauth/callback?code=${code}&state=${state}`).expect(302);
    expect(signedOut.headers.location).toMatch(/slack_error=signed_out$/);
    const someoneElse = await request(app).get(`/api/slack/oauth/callback?code=${code}&state=${state}`).set(asSlack(member, 'dash-member')).expect(302);
    expect(someoneElse.headers.location).toMatch(/slack_error=other_browser$/);
    const done = await request(app).get(`/api/slack/oauth/callback?code=${sim.slack.authorize(team, admin)}&state=${state}`).set(asSlack(f.founder)).expect(302);
    // A workspace still being set up continues in the onboarding wizard.
    expect(done.headers.location).toMatch(/\/setup\/[\w-]+\?step=connect&slack=connected$/);
    expect(await sim.db.community.count({ where: { platform: 'slack', externalId: team } })).toBe(1);
    const cancelled = await request(app).get('/api/slack/oauth/callback?error=access_denied').expect(302);
    expect(cancelled.headers.location).toMatch(/cancelled/);
  });

  it('opens workspaces through any of a person\'s Slack accounts, and a paused one through its cached admins', async () => {
    const app = createApp({ ctx: sim.ctx, slack: sim.slackConfig });
    const second = await sim.slackTeam('Second Slack');
    const both = asSlack(`${f.founder},${second.founder}`);
    await request(app).get(`/api/w/${second.workspaceId}`).set(both).expect(200);
    await request(app).get(`/api/w/${f.workspaceId}`).set(both).expect(200);
    expect((await request(app).get('/api/me').set(both).expect(200)).body.slackWorkspaces).toHaveLength(2);

    await sim.slackEvent(sim.slack.tokensRevoked(second.teamId));
    const paused = await request(app).get(`/api/w/${second.workspaceId}`).set(asSlack(second.founder)).expect(200);
    expect(paused.body.communities).toEqual([expect.objectContaining({ status: 'reconnect_needed' })]);
    expect((await request(app).get('/api/me').set(asSlack(second.founder)).expect(200)).body.slackWorkspaces).toHaveLength(1);
    await request(app).get(`/api/w/${second.workspaceId}`).set(asSlack(sim.slackUser(second, 'Member'), 'dash-member')).expect(403);
  });

  it('lets the installer open the workspace, lists members and joins picked channels', async () => {
    const app = createApp({ ctx: sim.ctx, slack: sim.slackConfig });
    const member = sim.slackUser(f, 'Member');
    const ws = await request(app).get(`/api/w/${f.workspaceId}`).set(asSlack(f.founder)).expect(200);
    expect(ws.body.communities).toEqual([expect.objectContaining({ platform: 'slack', name: 'Hopper Slack' })]);
    expect(ws.body.workspace.approvalPlatform).toBe('slack');
    const denied = await request(app).get(`/api/w/${f.workspaceId}`).set(asSlack(member, 'dash-member')).expect(403);
    // The installer set the workspace up, so it has a team: anyone else needs an invite.
    expect(denied.body.error).toMatch(/not on this workspace's team/);

    const me = await request(app).get('/api/me').set(asSlack(f.founder)).expect(200);
    expect(me.body.slackWorkspaces).toEqual([expect.objectContaining({ name: 'Hopper Slack', workspaceId: f.workspaceId })]);
    expect(me.body.slackEnabled).toBe(true);
    expect((await request(app).get('/api/me').set(asSlack(member, 'dash-member')).expect(200)).body.slackWorkspaces).toEqual([]);
    expect((await request(app).get('/api/config').expect(200)).body).toMatchObject({ slack: true });

    const members = await request(app).get(`/api/w/${f.workspaceId}/communities/${f.communityId}/members`).set(asSlack(f.founder)).expect(200);
    expect(members.body.members).toContainEqual({ id: member, name: 'Member', manager: false });
    expect(members.body.members.some((m: { id: string }) => m.id.startsWith('UBOT'))).toBe(false);

    const random = sim.slack.addChannel(f.teamId, 'random');
    expect(sim.slack.botIn(f.teamId, random)).toBe(false);
    await request(app).patch(`/api/w/${f.workspaceId}/settings`).set(asSlack(f.founder)).send({ readChannelIds: [f.help, random], teamUserIds: [member] }).expect(200);
    expect(sim.slack.botIn(f.teamId, random)).toBe(true);
    const channels = await request(app).get(`/api/w/${f.workspaceId}/channels`).set(asSlack(f.founder)).expect(200);
    expect(channels.body.channels).toContainEqual(expect.objectContaining({ id: random, name: 'random', community: expect.objectContaining({ platform: 'slack' }) }));
  });
});
