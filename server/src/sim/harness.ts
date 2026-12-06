import assert from 'node:assert/strict';
import { AnthropicLlm } from '../adapters/llm/anthropic';
import { DbUsageRecorder } from '../adapters/llm/usage';
import { OpenAiEmbedder } from '../adapters/embeddings/openai';
import { createDb, type Db } from '../config/db';
import { handleCardAction } from '../core/actions';
import { handleCommand } from '../core/commands';
import { botIn, communityByExternal, getCommunity } from '../core/community';
import { guildBinding, platformRegistry } from '../adapters/platforms';
import { TelegramApi, type TgMessage, type TgUpdate, type TgUser } from '../adapters/telegram/api';
import { channelKey } from '../adapters/telegram/ids';
import { telegramBinding } from '../adapters/telegram/platform';
import { handleUpdate } from '../adapters/telegram/updates';
import { destinationFor } from '../core/issues';
import { createLinkCode } from '../core/linking';
import { FakeTelegram, type TgSent } from '../fakes/fakeTelegram';
import { FakeSlack, type SlackSent } from '../fakes/fakeSlack';
import { slackBinding } from '../adapters/slack/platform';
import { completeInstall, startInstall, type SlackOAuthConfig } from '../adapters/slack/install';
import { handleInteraction, type SlackInteraction } from '../adapters/slack/events';
import type { Ctx } from '../core/context';
import { onMessage } from '../core/intake';
import { addSource } from '../core/ingest';
import { clearMemberCache, ensureApprovalChannel, onCommunityJoined, updateSettings } from '../core/workspace';
import type { WorkspaceSettings } from '../core/settings';
import { FakeAnalytics } from '../fakes/fakeAnalytics';
import { FakeDodo, type SignedWebhook } from '../fakes/fakeDodo';
import { applyWebhook, startCheckout } from '../core/billing';
import { FakeClock } from '../fakes/clock';
import { FakeDiscord, type FakeFile } from '../fakes/fakeDiscord';
import { startDocsSite, type DocsSite } from '../fakes/fakeDocsSite';
import { FakeEmbedder, FakeLlm } from '../fakes/fakeLlm';
import { FakeTrackerBackend, fakeTrackerFactory } from '../fakes/fakeTracker';
import { MemoryJobQueue } from '../fakes/memoryQueue';
import type { ApprovalCard } from '../generated/prisma/client';
import type { Embedder, Llm, PlatformMessage } from '../ports';

export const SIM_DATABASE_URL = process.env.SIM_DATABASE_URL ?? 'postgresql://cm:cm_dev@localhost:5434/cm_sim';

let sharedDb: Db | null = null;
export function simDb(): Db {
  sharedDb ??= createDb(SIM_DATABASE_URL);
  return sharedDb;
}

/** Empties every product table between scenarios. */
export async function resetDb(db: Db): Promise<void> {
  const tables = await db.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
}

export type SimMode = 'offline' | 'live';

/** A Telegram group connected through the setup flow. */
export interface TelegramFixture {
  chatId: number;
  workspaceId: string;
  communityId: string;
  /** The group's main channel (its General topic, in a forum). */
  main: string;
  /** The founder's private chat with the bot, where cards go. */
  founderChat: number;
}

/** A Slack workspace connected through "Add to Slack". */
export interface SlackFixture {
  teamId: string;
  workspaceId: string;
  communityId: string;
  /** The founder's Slack user, who installed the bot. */
  founder: string;
  help: string;
  general: string;
  /** Where the workspace's cards go: the Slack approvals channel, unless the workspace already had one. */
  approval: string;
}

export interface GuildFixture {
  guildId: string;
  workspaceId: string;
  communityId: string;
  help: string;
  general: string;
  feedback: string;
  forum: string;
  offtopic: string;
  approval: string;
}

/**
 * One simulated world: real Postgres, real core logic and job handlers, fake
 * Discord / trackers / clock, and fake or real models depending on the mode.
 */
export class Sim {
  readonly clock = new FakeClock();
  readonly discord: FakeDiscord;
  readonly telegram: FakeTelegram;
  readonly tg: TelegramApi;
  readonly slack: FakeSlack;
  /** The founder's Telegram account. */
  readonly founderTg: TgUser;
  readonly linear: FakeTrackerBackend;
  readonly github: FakeTrackerBackend;
  readonly jira: FakeTrackerBackend;
  readonly queue: MemoryJobQueue;
  readonly llm: Llm;
  readonly fakeLlm: FakeLlm | null;
  readonly embedder: Embedder;
  readonly analytics = new FakeAnalytics();
  readonly dodo: FakeDodo;
  readonly ctx: Ctx;
  docs: DocsSite | null = null;
  founder = 'u-founder';

  constructor(public db: Db, public mode: SimMode) {
    this.discord = new FakeDiscord('bot-1', () => this.clock.now());
    this.telegram = new FakeTelegram(() => this.clock.now());
    this.tg = new TelegramApi(this.telegram.token, this.telegram.fetch, this.telegram.base);
    this.founderTg = this.telegram.user(9001, 'Aditya', 'aditya_founder');
    this.slack = new FakeSlack(() => this.clock.now());
    this.dodo = new FakeDodo(() => this.clock.now());
    this.linear = new FakeTrackerBackend('linear', () => this.clock.now());
    this.github = new FakeTrackerBackend('github', () => this.clock.now());
    this.jira = new FakeTrackerBackend('jira', () => this.clock.now());
    this.queue = new MemoryJobQueue(this.clock);
    if (mode === 'live') {
      this.llm = new AnthropicLlm(new DbUsageRecorder(db, this.clock));
      this.fakeLlm = null;
      this.embedder = new OpenAiEmbedder();
    } else {
      this.fakeLlm = new FakeLlm();
      this.llm = this.fakeLlm;
      this.embedder = new FakeEmbedder();
    }
    this.ctx = {
      db,
      platforms: platformRegistry({ discord: guildBinding(this.discord), telegram: telegramBinding(this.tg), slack: slackBinding(this.slack.fetch, this.slack.hosts) }),
      trackers: fakeTrackerFactory({ linear: this.linear, github: this.github, jira: this.jira }),
      llm: this.llm,
      embedder: this.embedder,
      clock: this.clock,
      queue: this.queue,
      fetch: async (url, init) => {
        const file = this.discord.files.get(url);
        if (file) return new Response(file.body, { headers: file.contentType ? { 'content-type': file.contentType } : {} });
        return fetch(url, init);
      },
      analytics: this.analytics,
    };
    this.queue.ctx = this.ctx;
  }

  static async create(mode: SimMode = 'offline'): Promise<Sim> {
    const db = simDb();
    await resetDb(db);
    clearMemberCache();
    return new Sim(db, mode);
  }

  async close(): Promise<void> {
    await this.docs?.close();
  }

  /** Turns paid plans on, as BILLING=on does in production, with the fake Dodo as the payment provider. */
  enableBilling(): void {
    this.ctx.billing = this.dodo.provider();
  }

  /** Delivers a webhook from the fake Dodo the way the API's hook route does, then runs every resulting job. */
  async deliver(hook: SignedWebhook): Promise<string> {
    const verified = this.ctx.billing!.verifyWebhook(hook.headers, hook.body, this.clock.now());
    if (!verified) return 'refused';
    const outcome = await applyWebhook(this.ctx, verified);
    await this.drain();
    return outcome;
  }

  /** The founder starts a plan through checkout and pays; returns the Dodo subscription id. */
  async subscribe(g: GuildFixture, plan: 'team' | 'growth' = 'team', interval: 'month' | 'year' = 'month'): Promise<string> {
    const ws = await this.db.workspace.findUniqueOrThrow({ where: { id: g.workspaceId } });
    const owner = ws.ownerUserId ?? (await this.ensureOwner(g));
    await startCheckout(this.ctx, { workspaceId: g.workspaceId, plan, interval, user: { id: owner, email: 'founder@example.com', name: 'Aditya' } });
    const sub = await this.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } });
    const paid = this.dodo.pay(sub.checkoutSessionId!);
    assert.equal(await this.deliver(paid.hook), 'applied', 'the first webhook starts the plan');
    return paid.subscriptionId;
  }

  /** A dashboard user who owns the workspace, as the person who set it up would. */
  private async ensureOwner(g: GuildFixture): Promise<string> {
    const userId = `user-${g.guildId}`;
    await this.db.user.createMany({ data: [{ id: userId, name: 'Aditya', email: `${userId}@example.com` }], skipDuplicates: true });
    await this.db.workspace.update({ where: { id: g.workspaceId }, data: { ownerUserId: userId } });
    return userId;
  }

  /** A guild with the usual channels, a founder with Manage Server, and the bot installed. */
  async guild(name = 'Hopper', settings: Partial<WorkspaceSettings> = {}, guildId = `g-${name.toLowerCase()}`): Promise<GuildFixture> {
    this.discord.addGuild(guildId);
    const help = this.discord.addChannel(guildId, 'help');
    const general = this.discord.addChannel(guildId, 'general');
    const feedback = this.discord.addChannel(guildId, 'feedback');
    const forum = this.discord.addChannel(guildId, 'support-forum', 'forum');
    const offtopic = this.discord.addChannel(guildId, 'off-topic');
    this.discord.addMember(guildId, this.founder, 'Aditya', { manage: true });
    const ws = await onCommunityJoined(this.ctx, 'discord', guildId, name);
    const community = await communityByExternal(this.ctx, 'discord', guildId);
    assert.ok(community, 'joining creates the community');
    await updateSettings(this.ctx, ws.id, {
      readChannelIds: [help, general, feedback, forum],
      answerChannelIds: [help, forum],
      // Fake embeddings are bag-of-words, so offline runs use thresholds calibrated for them.
      // Live runs keep the product defaults tuned in Phase 9.
      ...(this.mode === 'offline' ? { minRetrievalScore: 0.2, mergeAutoThreshold: 0.75, mergeGreyThreshold: 0.45 } : {}),
      ...settings,
    });
    const { channelId: approval } = await ensureApprovalChannel(this.ctx, ws.id);
    return { guildId, workspaceId: ws.id, communityId: community.id, help, general, feedback, forum, offtopic, approval };
  }

  user(g: GuildFixture, id: string, name = id, opts: { manage?: boolean; roles?: string[] } = {}): string {
    this.discord.addMember(g.guildId, id, name, opts);
    return id;
  }

  /** Someone posts; the gateway delivers it; all resulting jobs run. */
  async say(g: GuildFixture, userId: string, channelId: string, text: string, opts: { mentionsBot?: boolean; replyTo?: string; files?: FakeFile[] } = {}): Promise<PlatformMessage> {
    this.clock.advance(1_000);
    const msg = this.discord.post(g.guildId, channelId, userId, text, opts);
    await onMessage(this.ctx, await getCommunity(this.ctx, g.communityId), msg);
    await this.drain();
    return msg;
  }

  /** Someone opens a forum post; the gateway delivers it; all resulting jobs run. */
  async sayInForum(g: GuildFixture, userId: string, title: string, text: string): Promise<PlatformMessage> {
    this.clock.advance(1_000);
    const post = this.discord.postForum(g.guildId, g.forum, userId, title, text);
    await onMessage(this.ctx, await getCommunity(this.ctx, g.communityId), post);
    await this.drain();
    return post;
  }

  async drain(): Promise<number> {
    return this.queue.drain();
  }

  async docsSource(g: Pick<GuildFixture, 'workspaceId'>): Promise<void> {
    this.docs ??= await startDocsSite();
    await addSource(this.ctx, g.workspaceId, 'docs_site', this.docs.url);
    await this.drain();
  }

  /**
   * Scenarios start with automatic filing off, as if the founder turned it off, so they can drive
   * each approval card; `auto` keeps the product default (S30).
   */
  async connect(g: Pick<GuildFixture, 'workspaceId'>, provider: 'linear' | 'github' | 'jira', shippedRule: string, shippedLabel: string | null = null, opts: { auto?: boolean } = {}) {
    return this.db.trackerConnection.create({
      data: { workspaceId: g.workspaceId, provider, composioConnectionId: `fake-${provider}`, destination: destinationFor(provider, this[provider].destinations[0]), shippedRule, shippedLabel, isDefault: true, alwaysCreate: opts.auto ?? false },
    });
  }

  async cards(g: Pick<GuildFixture, 'workspaceId'>, kind?: string, status?: string): Promise<ApprovalCard[]> {
    return this.db.approvalCard.findMany({ where: { workspaceId: g.workspaceId, ...(kind ? { kind } : {}), ...(status ? { status } : {}) }, orderBy: { createdAt: 'asc' } });
  }

  async card(g: Pick<GuildFixture, 'workspaceId'>, kind: string): Promise<ApprovalCard> {
    const all = await this.cards(g, kind, 'open');
    assert.ok(all.length > 0, `expected an open ${kind} card`);
    return all[all.length - 1];
  }

  async click(g: GuildFixture, card: ApprovalCard, action: string, fields?: Record<string, string>, userId = this.founder) {
    const res = await handleCardAction(this.ctx, { communityId: g.communityId, userId, customId: `${card.id}:${action}`, fields });
    await this.drain();
    return res;
  }

  async command(g: GuildFixture, userId: string, name: string, options: Record<string, string | number> = {}) {
    const reply = await handleCommand(this.ctx, { communityId: g.communityId, userId, name: `cm-${name}`, options });
    await this.drain();
    return reply;
  }

  /** Advance time and run the ship watcher sweep. */
  async advance(ms: number): Promise<void> {
    this.clock.advance(ms);
    await this.queue.enqueue('ship.check_due', {});
    await this.drain();
  }

  publicIn(g: GuildFixture, channelId?: string) {
    return this.discord.publicMessages(g.guildId).filter((m) => !channelId || m.channelId === channelId);
  }

  // ─── Telegram ────────────────────────────────────────────────

  /** Telegram delivers an update; all resulting jobs run. */
  async tgSend(update: TgUpdate): Promise<void> {
    this.clock.advance(1_000);
    await handleUpdate(this.ctx, this.tg, update);
    await this.drain();
  }

  /**
   * A Telegram group connected the way a founder does it (docs/platforms-plan.md § 7): a setup code
   * from the dashboard, "/start <code>" and a tap on the dashboard's number in the private chat, then the bot added
   * to the group with the code. `workspaceId` attaches it to an existing workspace.
   */
  async telegramGroup(name = 'Hopper TG', opts: { workspaceId?: string; forum?: boolean; basic?: boolean; settings?: Partial<WorkspaceSettings> } = {}): Promise<TelegramFixture> {
    const chatId = this.telegram.addGroup(name, { forum: opts.forum, basic: opts.basic });
    this.telegram.setMember(chatId, this.founderTg, 'creator');
    this.telegram.addBotTo(chatId);
    await this.db.user.upsert({ where: { id: 'dash-founder' }, create: { id: 'dash-founder', name: 'Aditya', email: 'founder@example.com' }, update: {} });
    const code = await createLinkCode(this.ctx, { kind: 'group', platform: 'telegram', userId: 'dash-founder', workspaceId: opts.workspaceId });
    await this.tgSend(this.telegram.message(this.founderTg.id, this.founderTg, `/start ${code.id}`).update);
    // The newest message with the code's button: a card may have arrived in the same chat since.
    const prompt = this.telegram.inChat(this.founderTg.id).findLast((m) => m.keyboard.flat().some((b) => b.text === String(code.matchCode)));
    assert.ok(prompt, 'the bot asked the founder to confirm the code');
    await this.tgSend(this.telegram.press(this.founderTg, prompt, String(code.matchCode)));
    await this.tgSend(this.telegram.message(chatId, this.founderTg, `/start@${this.telegram.bot.username} ${code.id}`).update);
    const community = await communityByExternal(this.ctx, 'telegram', String(chatId));
    assert.ok(community, 'the setup code connects the group');
    if (!opts.workspaceId) {
      await updateSettings(this.ctx, community.workspaceId, {
        ...(this.mode === 'offline' ? { minRetrievalScore: 0.2, mergeAutoThreshold: 0.75, mergeGreyThreshold: 0.45 } : {}),
        ...opts.settings,
      });
    }
    return { chatId, workspaceId: community.workspaceId, communityId: community.id, main: channelKey(chatId), founderChat: this.founderTg.id };
  }

  /** A member of a Telegram group. */
  tgUser(t: TelegramFixture, id: number, name: string, opts: { admin?: boolean; canPromote?: boolean; username?: string } = {}): TgUser {
    const u = this.telegram.user(id, name, opts.username);
    this.telegram.setMember(t.chatId, u, opts.admin ? 'administrator' : 'member', { canPromote: opts.canPromote });
    return u;
  }

  /** Someone posts in a Telegram chat; the poller delivers it; all resulting jobs run. */
  async tgSay(chatId: number, from: TgUser, text: string, opts: Parameters<FakeTelegram['message']>[3] = {}): Promise<TgMessage> {
    const { update, message } = this.telegram.message(chatId, from, text, opts);
    await this.tgSend(update);
    return message;
  }

  /** Someone taps a button on one of the bot's messages. Returns the text Telegram showed them. */
  async tgPress(from: TgUser, sent: TgSent, label: string): Promise<string> {
    await this.tgSend(this.telegram.press(from, sent, label));
    return this.telegram.callbackAnswers.at(-1)?.text ?? '';
  }

  // ─── Slack ───────────────────────────────────────────────────

  /** The Slack app as the API would be configured with it. */
  get slackConfig(): SlackOAuthConfig & { signingSecret: string } {
    return { clientId: this.slack.clientId, clientSecret: this.slack.clientSecret, signingSecret: this.slack.signingSecret, redirectUri: 'http://localhost:4000/api/slack/oauth/callback', fetchFn: this.slack.fetch, hosts: this.slack.hosts };
  }

  /**
   * A Slack workspace connected the way a founder does it (docs/platforms-plan.md § 7): "Add to
   * Slack" from the dashboard, Slack's install page, the OAuth callback; then channels picked in
   * settings, which makes the bot join them and creates the approvals channel. `workspaceId`
   * attaches it to an existing workspace.
   */
  async slackTeam(name = 'Hopper Slack', opts: { workspaceId?: string; settings?: Partial<WorkspaceSettings>; installerAdmin?: boolean } = {}): Promise<SlackFixture> {
    const teamId = this.slack.addTeam(name);
    const founder = this.slack.addUser(teamId, 'Aditya', { admin: opts.installerAdmin ?? true });
    const help = this.slack.addChannel(teamId, 'help', { members: [founder] });
    const general = this.slack.addChannel(teamId, 'general', { members: [founder] });
    await this.db.user.upsert({ where: { id: 'dash-founder' }, create: { id: 'dash-founder', name: 'Aditya', email: 'founder@example.com' }, update: {} });
    const url = await startInstall(this.ctx, this.slackConfig, 'dash-founder', opts.workspaceId);
    const state = new URL(url).searchParams.get('state') ?? '';
    const done = await completeInstall(this.ctx, this.slackConfig, { code: this.slack.authorize(teamId, founder), state, userId: 'dash-founder' });
    const ws = await this.db.workspace.findUniqueOrThrow({ where: { id: done.workspaceId } });
    const current = ws.settings as Partial<WorkspaceSettings>;
    await updateSettings(this.ctx, ws.id, {
      readChannelIds: [...(current.readChannelIds ?? []), help, general],
      answerChannelIds: [...(current.answerChannelIds ?? []), help],
      ...(!opts.workspaceId && this.mode === 'offline' ? { minRetrievalScore: 0.2, mergeAutoThreshold: 0.75, mergeGreyThreshold: 0.45 } : {}),
      ...opts.settings,
    });
    const community = await getCommunity(this.ctx, done.communityId);
    await botIn(this.ctx, community).prepareChannels?.([help, general]);
    const { channelId: approval } = await ensureApprovalChannel(this.ctx, ws.id);
    await this.drain();
    return { teamId, workspaceId: ws.id, communityId: community.id, founder, help, general, approval };
  }

  /** A person in a Slack workspace, in its #help and #general. */
  slackUser(f: SlackFixture, name: string, opts: { admin?: boolean } = {}): string {
    const id = this.slack.addUser(f.teamId, name, opts);
    for (const c of [f.help, f.general]) this.slack.channel(f.teamId, c).members.add(id);
    return id;
  }

  /** Slack delivers an event the way the events hook queues it; all resulting jobs run. */
  async slackEvent(body: { event_id: string }): Promise<void> {
    this.clock.advance(1_000);
    await this.queue.enqueue('slack.event', { body }, { jobId: `slack-event:${body.event_id}` });
    await this.drain();
  }

  /** Someone posts in Slack; returns the message's ts. */
  async slackSay(f: SlackFixture, user: string, channel: string, text: string, opts: Parameters<FakeSlack['message']>[4] = {}): Promise<string> {
    this.clock.advance(1_000);
    const { body, ts } = this.slack.message(f.teamId, channel, user, text, opts);
    await this.slackEvent(body);
    return ts;
  }

  /** A click or modal submission, through the interactivity hook; all resulting jobs run. */
  async slackInteract(payload: SlackInteraction): Promise<Record<string, unknown> | null> {
    const reply = await handleInteraction(this.ctx, payload);
    await this.drain();
    return reply;
  }

  /** Someone clicks a button. Returns what Slack showed them, if anything came back through `response_url`. */
  async slackClick(f: SlackFixture, user: string, sent: SlackSent, label: string): Promise<string | null> {
    const before = this.slack.responses.length;
    await this.slackInteract(this.slack.click(f.teamId, user, sent, label) as SlackInteraction);
    return this.slack.responses.length > before ? this.slack.responses.at(-1)!.text : null;
  }

  /** Someone submits the modal a click opened. Returns the validation errors Slack would show, if any. */
  async slackSubmit(f: SlackFixture, user: string, values: Record<string, string>): Promise<Record<string, unknown> | null> {
    return this.slackInteract(this.slack.submit(f.teamId, user, values) as SlackInteraction);
  }

  /** Someone runs a slash command, the way the commands hook queues it. Returns the answer they saw. */
  async slackCommand(f: SlackFixture, user: string, command: string, text = ''): Promise<string> {
    await this.queue.enqueue('slack.command', this.slack.command(f.teamId, user, command, text));
    await this.drain();
    return this.slack.responses.at(-1)?.text ?? '';
  }

  /** A card's message in Slack. */
  async slackCard(card: ApprovalCard): Promise<SlackSent> {
    const row = await this.db.outboundMessage.findUniqueOrThrow({ where: { idempotencyKey: `card:${card.id}` } });
    const sent = this.slack.sent.find((m) => `${m.channel}:${m.ts}` === row.platformMessageId);
    assert.ok(sent, `card ${card.kind} was posted in Slack`);
    return sent;
  }

  /** A card's message in the founder's private chat. */
  async tgCard(t: TelegramFixture, card: ApprovalCard): Promise<TgSent> {
    const row = await this.db.outboundMessage.findUniqueOrThrow({ where: { idempotencyKey: `card:${card.id}` } });
    const sent = this.telegram.inChat(t.founderChat).find((m) => `${m.chatId}:${m.messageId}` === row.platformMessageId);
    assert.ok(sent, `card ${card.kind} was posted to the founder's private chat`);
    return sent;
  }
}
