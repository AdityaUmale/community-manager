/**
 * Seeded demo API on fake Discord and fake trackers, for the dashboard's
 * Playwright smoke test and for clicking around locally without credentials.
 *   NODE_ENV=test npx tsx src/sim/demoServer.ts   (API on :4101)
 * Requests authenticate with the test-only header `x-test-discord-id: u-founder`.
 */
import { createApp } from '../api/app';
import { correctAnswer } from '../core/answer';
import { syncMemoryChecks } from '../core/memoryChecks';
import { claimIfUnowned } from '../core/team';
import { getWorkspace, settingsOf, updateSettings } from '../core/workspace';
import express from 'express';
import { completeInstall } from '../adapters/slack/install';
import { onCommunityJoined } from '../core/workspace';
import { FRESH_GUILD, FRESH_NAME, prepareFresh, seedEmpty, seedHistory, seedWorstCase } from './demoWorst';
import { Sim } from './harness';
import { BUG_A, BUG_A2 } from './scenarios/s05-feedback';

if (process.env.NODE_ENV !== 'test') {
  console.error('demoServer only runs with NODE_ENV=test');
  process.exit(1);
}

const sim = await Sim.create('offline');
const g = await sim.guild('Hopper Community');
await sim.docsSource(g);
await sim.connect(g, 'linear', 'linear_completed');
sim.discord.addRole(g.guildId, '100000000000000001', 'Moderators');
sim.discord.addRole(g.guildId, '100000000000000002', 'Core team');
sim.discord.addRole(g.guildId, '100000000000000003', 'Supporters');
const [ana, ben, cy] = [sim.user(g, 'u-ana', 'ana'), sim.user(g, 'u-ben', 'ben'), sim.user(g, 'u-cy', 'cy')];
await sim.say(g, ana, g.help, 'What is the default number of retries for a job, and is the backoff exponential?');
sim.clock.advance(60_000);
await sim.say(g, ben, g.help, 'Is there an official Ruby SDK for Rails apps?');
await sim.say(g, ana, g.feedback, BUG_A);
await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
await sim.say(g, ben, g.general, BUG_A2);
await sim.say(g, cy, g.feedback, 'feature request: please add support for Cloudflare Workers, would be great');
await sim.command(g, sim.founder, 'remember', { fact: 'SAML SSO is included on the Team plan since October 2026' });
const answer = await sim.db.answer.findFirstOrThrow({ where: { workspaceId: g.workspaceId, decision: 'posted' } });
await correctAnswer(sim.ctx, g.workspaceId, answer.id, 'Default is 3 retries (4 attempts) with exponential backoff from 10 seconds.', sim.founder);

// Two facts the team disagreed on: a "Check a fact" card in the inbox.
const disputed = { workspaceId: g.workspaceId, kind: 'team_fact' as const, entity: 'hopper', attribute: 'website_url', disputed: true };
// A minute apart, so which one is newer never depends on two inserts landing in different milliseconds.
const minuteAgo = new Date(sim.clock.now().getTime() - 60_000);
await sim.db.memory.create({ data: { ...disputed, content: 'Hopper is at https://lite.hopper.dev', createdAt: minuteAgo, sourceAt: minuteAgo } });
await sim.db.memory.create({ data: { ...disputed, content: 'Hopper moved to https://hopper.dev', createdAt: sim.clock.now(), sourceAt: sim.clock.now() } });
await syncMemoryChecks(sim.ctx, g.workspaceId);

// A Telegram group in the same workspace, so items show which community they came from. The dashboard's
// test identity is the admin; the Telegram setup would otherwise make its own sign-in the admin.
await sim.db.user.createMany({ data: [{ id: 'test-u-founder', name: 'Test user', email: 'test-u-founder@test.invalid' }], skipDuplicates: true });
await claimIfUnowned(sim.ctx, g.workspaceId, 'test-u-founder');
const t = await sim.telegramGroup('Hopper Telegram', { workspaceId: g.workspaceId });
const current = settingsOf(await getWorkspace(sim.ctx, g.workspaceId));
await updateSettings(sim.ctx, g.workspaceId, { readChannelIds: [...current.readChannelIds, t.main], answerChannelIds: [...current.answerChannelIds, t.main] });
const dee = sim.tgUser(t, 401, 'dee');
await sim.tgSay(t.chatId, dee, 'Bug: the CLI crashes with "unknown flag --retry" when I pass --retry 5 on version 2.3. Expected it to set the retry count.');

// DEMO_HISTORY=1 adds three months of questions and reports, for the Overview's activity chart. Off by default:
// the smoke test counts what the demo seeds.
if (process.env.DEMO_HISTORY === '1') await seedHistory(sim.db, { workspaceId: g.workspaceId, communityId: g.communityId, channelId: g.help }, sim.clock.now());

// DEMO_WORST=1 adds a worst-case workspace and an empty one, to stress the dashboard (src/sim/demoWorst.ts).
const extra = process.env.DEMO_WORST === '1' ? { worst: await seedWorstCase(sim, 'test-u-founder'), empty: await seedEmpty(sim, 'test-u-founder') } : null;

// DEMO_FRESH=1: a new founder who signed up with Google (test identity test-u-new, no chat account) and whose
// Discord server (they're u-new there) doesn't have the bot yet, to walk through the whole start. Two stand-ins
// on :4103 play Discord's part, so nothing ever reaches the real Discord app: linking their Discord account
// ("Connect Discord") and the bot invite, which adds the bot as the real gateway does (onCommunityJoined).
const fresh = process.env.DEMO_FRESH === '1';
const ADD_BOT_PORT = 4103;
const FRESH_USER = 'test-u-new';
const DEMO_WEB = process.env.DEMO_WEB_URL ?? 'http://localhost:4100';
if (fresh) {
  prepareFresh(sim, 'u-new');
  // Jobs the dashboard starts (reading a doc, a channel import) run the way the worker runs them.
  setInterval(() => void sim.drain(), 1_500);
  const discordStandIn = express();
  discordStandIn.get('/add-bot', async (req, res) => {
    if (String(req.query.guild_id ?? FRESH_GUILD) !== FRESH_GUILD) return void res.status(404).send('Unknown server');
    await onCommunityJoined(sim.ctx, 'discord', FRESH_GUILD, FRESH_NAME);
    res.send(standIn('Discord', `Folktender was added to ${FRESH_NAME}`, '<p>You can close this tab and go back to the dashboard.</p>'));
  });
  discordStandIn.get('/link-discord', async (req, res) => {
    await sim.db.account.createMany({ data: [{ id: 'demo-discord-link', userId: FRESH_USER, providerId: 'discord', accountId: 'u-new' }], skipDuplicates: true });
    const back = String(req.query.callback ?? '/');
    res.redirect(`${DEMO_WEB}${back.startsWith('/') ? back : '/'}`);
  });
  // Telegram: the bot's private chat (link the account by tapping the number the dashboard shows), then adding
  // the bot to a group with the setup code, as sim.telegramGroup does.
  const tg = sim.founderTg;
  discordStandIn.get('/tg/open', async (req, res) => {
    await sim.tgSend(sim.telegram.message(tg.id, tg, `/start ${String(req.query.code ?? '')}`).update);
    const sent = sim.telegram.last(tg.id);
    const buttons = sent.keyboard.flat().map((b) => `<a href="/tg/press?label=${encodeURIComponent(b.text)}" style="display:inline-block;margin:4px;padding:8px 16px;border-radius:8px;background:#2f5fd0;color:#fff;text-decoration:none">${b.text}</a>`);
    res.send(standIn('Telegram', `Your chat with @${sim.telegram.bot.username}`, `<div style="text-align:left;background:#fff;border-radius:12px;padding:12px 16px;margin:16px auto;max-width:420px">${sent.html}</div><div>${buttons.join('')}</div>`));
  });
  discordStandIn.get('/tg/press', async (req, res) => {
    await sim.tgSend(sim.telegram.press(tg, sim.telegram.last(tg.id), String(req.query.label ?? '')));
    const reply = sim.telegram.callbackAnswers.at(-1)?.text ?? 'Done.';
    res.send(standIn('Telegram', 'Telegram account linked', `<p>${reply}</p><p>Go back to the dashboard and add the bot to your group.</p>`));
  });
  discordStandIn.get('/tg/group', async (req, res) => {
    const chatId = sim.telegram.addGroup(`${FRESH_NAME} Chat`);
    sim.telegram.setMember(chatId, tg, 'creator');
    sim.telegram.addBotTo(chatId, 'administrator');
    await sim.tgSend(sim.telegram.message(chatId, tg, `/start@${sim.telegram.bot.username} ${String(req.query.code ?? '')}`).update);
    res.send(standIn('Telegram', `Folktender was added to ${FRESH_NAME} Chat`, '<p>You can close this tab and go back to the dashboard.</p>'));
  });
  // Slack: its install page, approved; then what its OAuth callback does, for the founder's test identity.
  discordStandIn.get('/slack/authorize', async (req, res) => {
    const team = sim.slack.addTeam(`${FRESH_NAME} Slack`);
    const founder = sim.slack.addUser(team, 'New founder', { admin: true });
    for (const name of ['general', 'help', 'feedback', 'random']) sim.slack.addChannel(team, name, { members: [founder] });
    const done = await completeInstall(sim.ctx, sim.slackConfig, { code: sim.slack.authorize(team, founder), state: String(req.query.state ?? ''), userId: FRESH_USER });
    res.redirect(`${DEMO_WEB}/setup/${done.workspaceId}?step=connect&slack=connected`);
  });
  discordStandIn.listen(ADD_BOT_PORT);
}

// Invite emails are printed here instead of sent, so the email form can be tried without SMTP.
const mailer = { send: async (e: { to: string; subject: string; text: string }) => console.log(`demo email (not sent) to ${e.to}: ${e.subject}\n${e.text}`) };
// The new founder's Discord shows only the server they just added the bot to.
const app = createApp({
  ctx: sim.ctx,
  mailer,
  // The new founder's Discord shows only their own server.
  userGuilds: async (discordId) => (discordId === 'u-new' ? [{ id: FRESH_GUILD, name: FRESH_NAME, canManage: true }] : [{ id: g.guildId, name: 'Hopper Community', canManage: true }]),
  ...(fresh
    ? {
        discordInvite: () => `http://localhost:${ADD_BOT_PORT}/add-bot?client_id=demo`,
        telegramBotUsername: async () => sim.telegram.bot.username ?? 'cm_demo_bot',
        telegramSetupLinks: (code: string) => ({ openUrl: `http://localhost:${ADD_BOT_PORT}/tg/open?code=${code}`, groupUrl: `http://localhost:${ADD_BOT_PORT}/tg/group?code=${code}` }),
        slack: sim.slackConfig,
        slackInstallUrl: (url: string) => `http://localhost:${ADD_BOT_PORT}/slack/authorize?state=${encodeURIComponent(new URL(url).searchParams.get('state') ?? '')}`,
      }
    : {}),
});
const port = Number(process.env.DEMO_PORT ?? 4101);
// The demo has no Better Auth, so linking a Discord account ("Connect Discord") answers the way Better Auth
// would, pointing the browser at the stand-in above.
const server = express();
if (fresh) {
  server.post('/api/auth/link-social', express.json(), (req, res) => {
    const callback = String((req.body as { callbackURL?: string } | undefined)?.callbackURL ?? '/');
    res.json({ url: `http://localhost:${ADD_BOT_PORT}/link-discord?callback=${encodeURIComponent(callback)}`, redirect: true });
  });
}
server.use(app);
server.listen(port, () => console.log(`demo API on http://localhost:${port} · workspace ${g.workspaceId}${extra ? ` · worst case ${extra.worst} · empty ${extra.empty}` : ''}${fresh ? ` · fresh start: web with NEXT_PUBLIC_TEST_USER_ID=${FRESH_USER}` : ''}`));

/** A page standing in for Discord, Telegram or Slack in the demo, plainly labelled as one. */
function standIn(platform: string, title: string, body: string): string {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;display:grid;place-items:center;min-height:90vh;color:#1d1c1a;background:#fbfaf8"><div style="text-align:center;max-width:520px;padding:16px"><p style="font-size:13px;color:#8c8880">Demo stand-in for ${platform}</p><h1 style="font-size:20px">${title}</h1>${body}</div>`;
}
