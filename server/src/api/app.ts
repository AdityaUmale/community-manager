import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { toNodeHandler, fromNodeHeaders } from 'better-auth/node';
import { z } from 'zod';
import { brand } from '../config/brand';
import { env } from '../config/env';
import { limits } from '../config/limits';
import { logger } from '../config/logger';
import { dismissNotice, handleCardAction, MODAL_ACTIONS, modalPrefill } from '../core/actions';
import { correctAnswer } from '../core/answer';
import { buttonsFor, storedOpenCard } from '../core/cards';
import { activeCommunities, approvalCommunity, botIn, communityByExternal, communityIcon, getCommunity, primaryCommunity } from '../core/community';
import { createLinkCode } from '../core/linking';
import { acceptInvite, changeMember, claimIfUnowned, createInvite, dashboardActor, dashboardUserId, findInvite, inviteEmail, INVITE_EMAILS_PER_DAY, inviteState, membership, ownerOf, reserveInviteEmail, shownName, transferOwnership } from '../core/team';
import type { Mailer } from '../adapters/email/smtp';
import { telegramMeta } from '../adapters/telegram/platform';
import { slackMeta } from '../adapters/slack/platform';
import { handleInteraction, verifySlackSignature, type SlackInteraction } from '../adapters/slack/events';
import { completeInstall, InstallError, startInstall, type SlackOAuthConfig } from '../adapters/slack/install';
import type { Ctx } from '../core/context';
import { addPdfSource, addSource, addTextSource, queueSync } from '../core/ingest';
import { deleteArea, listAreas, saveArea, setSourceArea } from '../core/areas';
import { COMMUNITY_TYPES } from '../core/communityTypes';
import { defaultConnection, linkExistingIssue, setAlwaysCreate, showIssueOnCard } from '../core/issues';
import { confirmMemory, deleteMemory, FACT_MAX_CHARS, learn, restoreMemory, undeleteMemory, updateMemoryContent } from '../core/memory';
import { syncMemoryChecks } from '../core/memoryChecks';
import { NOT_A_QUESTION, workspaceActivity } from '../core/activity';
import { track, trackAudit } from '../core/analytics';
import { workspaceInsights } from '../core/insights';
import { cardCommunities, itemCommunities, messageCommunities } from '../core/origins';
import { declineItem, markDone, markShipped } from '../core/shipping';
import { audit, createWorkspace, deleteAllWorkspaceData, ensureApprovalChannel, getWorkspace, memberRoles, settingsOf, updateSettings } from '../core/workspace';
import type { Community, MemberRole, Workspace, WorkspaceInvite, WorkspaceMember } from '../generated/prisma/client';
import { PlatformError, TRACKER_PROVIDERS, type TrackerProvider } from '../ports';
import { personalImage, type Auth } from './auth';
import { billingRoutes, mountBillingHook } from './billing';
import { BillingError, entitlement } from '../core/billing';
import { DodoError } from '../adapters/billing/dodo';

export interface ApiDeps {
  ctx: Ctx;
  auth?: Auth;
  composio?: {
    startConnect(workspaceId: string, provider: TrackerProvider, returnUrl: string): Promise<{ redirectUrl: string; connectionId: string }>;
    connectionStatus(connectionId: string): Promise<'active' | 'pending' | 'failed'>;
  };
  /** Extra health checks (Redis, gateway heartbeat); each returns true when healthy. */
  health?: Record<string, () => Promise<boolean>>;
  /** Test only: where "Add to Discord" goes instead of Discord's invite page (the demo plays Discord's part). */
  discordInvite?: (guildId?: string) => string;
  /** Test only: where the Telegram setup links go instead of t.me (the demo plays Telegram's part). */
  telegramSetupLinks?: (code: string) => { openUrl: string; groupUrl: string };
  /** Test only: where "Add to Slack" goes instead of Slack's install page (the demo plays Slack's part). */
  slackInstallUrl?: (slackUrl: string) => string;
  /** Discord user guilds for the signed-in user (OAuth `guilds` scope). */
  userGuilds?: (discordUserId: string) => Promise<{ id: string; name: string; canManage: boolean }[]>;
  /** The Telegram bot's username, for t.me links; absent when Telegram isn't configured. */
  telegramBotUsername?: () => Promise<string>;
  /** The Slack app; absent when Slack isn't configured. */
  slack?: SlackOAuthConfig & { signingSecret: string };
  /** Sends invite emails; absent when email isn't configured, and admins copy links instead. */
  mailer?: Mailer;
}

/** The signed-in person and the accounts linked to them. */
interface Authed {
  userId: string;
  name: string;
  /** Null when the sign-in gave none (Telegram). */
  email: string | null;
  discordId: string | null;
  telegramId: string | null;
  /** Slack ids differ per Slack workspace, so a person can have several. */
  slackIds: string[];
  /** The ways they can sign in: google, discord, slack, telegram. */
  signIns: string[];
  /** Their picture from a sign-in (Google, Discord, Slack, Telegram), or null. */
  image: string | null;
}

/** A person's way into a workspace: their role on its team list, and how what they do is recorded. */
interface Access {
  user: Authed;
  ws: Workspace;
  role: MemberRole;
  actor: string;
}

const NOT_ON_TEAM = "You're not on this workspace's team. Ask one of its admins for an invite link.";
const ADMINS_ONLY = 'Only admins of this workspace can change this. Ask one of them.';

/** What the dashboard shows of an invite: never its token's hash. */
const inviteView = (i: WorkspaceInvite, createdByName: string | null = null) => ({ id: i.id, role: i.role, email: i.email, createdAt: i.createdAt, expiresAt: i.expiresAt, createdByName });

/** The workspace's logo: the icon of its oldest community that has one (communities oldest first). */
const workspaceIcon = (communities: Pick<Community, 'meta'>[]) => communities.map(communityIcon).find(Boolean) ?? null;

/** Telegram and the tests give no email; the placeholder only fills the required column. */
const realEmail = (email: string) => (email.endsWith('.invalid') ? null : email);

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

/** What the dashboard shows when Discord won't change the bot's name or logo. */
function botProfileError(err: PlatformError, renaming: boolean): string {
  if (err.code === 'missing_access' && renaming) return 'The bot needs the Change Nickname permission in this server to change its name.';
  if (err.code === 'rate_limited') return err.message;
  return `Discord refused the change: ${err.message}`;
}

/** Bot invite with the scopes and permissions from Phase 3. */
export function inviteUrl(appId: string, guildId?: string): string {
  // View Channels, Send Messages, Send in Threads, Create Public Threads, Read History, Embed Links, Manage Channels, Manage Threads, Change Nickname, Add Reactions.
  // The home page explains each one; keep the two lists in step.
  const perms = (1n << 10n) | (1n << 11n) | (1n << 38n) | (1n << 35n) | (1n << 16n) | (1n << 14n) | (1n << 4n) | (1n << 34n) | (1n << 26n) | (1n << 6n);
  const q = new URLSearchParams({ client_id: appId, scope: 'bot applications.commands', permissions: perms.toString() });
  if (guildId) q.set('guild_id', guildId);
  return `https://discord.com/oauth2/authorize?${q}`;
}

const SIGN_IN_NAMES = [
  ['google', 'Google'],
  ['discord', 'Discord'],
  ['slack', 'Slack'],
  ['telegram', 'Telegram'],
] as const;

/** Field names people see in Settings, where the code's name would read oddly. */
const FIELD_LABELS: Record<string, string> = {
  dailyBudgetUsd: 'Daily AI spending limit',
  minRetrievalScore: 'How sure the bot must be to answer',
  mergeAutoThreshold: 'How similar reports must be to merge',
  mergeGreyThreshold: 'How similar reports must be to ask',
  teamRoleIds: 'Team roles',
  teamUserIds: 'Team members',
  readChannelIds: 'Channels to read',
  answerChannelIds: 'Channels to answer in',
  links: 'Key links',
  content: 'Text',
};

/** The first problem in a request, in words: "Text is too long (at most 3,000 characters)". */
export function zodMessage(err: z.ZodError): string {
  const issue = err.issues[0];
  if (!issue) return 'Invalid request';
  // An entry in a list is named by its list ("Team roles"), not by its position ("0").
  const key = String([...issue.path].reverse().find((p) => typeof p === 'string') ?? 'value');
  const field = FIELD_LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const name = field.charAt(0).toUpperCase() + field.slice(1);
  const origin = 'origin' in issue ? issue.origin : undefined;
  if (issue.code === 'too_big' && 'maximum' in issue) {
    const max = Number(issue.maximum).toLocaleString('en-US');
    if (origin === 'array' || origin === 'set') return `${name}: at most ${max} can be added.`;
    if (origin === 'number' || origin === 'bigint') return `${name} must be ${max} or less.`;
    return `${name} is too long (at most ${max} characters).`;
  }
  if (issue.code === 'too_small' && 'minimum' in issue) {
    const min = Number(issue.minimum).toLocaleString('en-US');
    if (origin === 'array' || origin === 'set') return `${name}: add at least ${min}.`;
    if (origin === 'number' || origin === 'bigint') return `${name} must be ${min} or more.`;
    // A custom reason ("write at least a few words") says more than a count.
    if (!issue.message.startsWith('Too small')) return `${name}: ${issue.message}.`;
    return Number(issue.minimum) <= 1 ? `${name} can't be empty.` : `${name} is too short (at least ${min} characters).`;
  }
  if (issue.code === 'invalid_value' && 'values' in issue) return `${name} must be one of: ${issue.values.map(String).join(', ')}.`;
  if (issue.code === 'invalid_type') return `${name} is missing or isn't a ${issue.expected}.`;
  // Zod's own wording for a bad format ("Invalid UUID", a regular expression) means nothing to a person; a custom one does.
  if (issue.code === 'invalid_format' && issue.message.startsWith('Invalid')) return `${name} isn't valid.`;
  return `${name}: ${issue.message}.`;
}

/** How many rows a list sends: `?limit=` when the page asks for more ("Load more"), else the default; never past `max`. */
function listLimit(req: Request, fallback: number, max: number): number {
  const limit = z.coerce.number().int().min(1).max(max).optional().safeParse(req.query.limit || undefined);
  return limit.success && limit.data ? limit.data : fallback;
}

/** Workspaces someone can have started at sign-up without connecting a community yet. */
const MAX_UNCONNECTED_WORKSPACES = 3;

function assertHttpUrl(value: string, message: string): void {
  let protocol = '';
  try {
    protocol = new URL(value).protocol;
  } catch {
    throw new HttpError(400, message);
  }
  if (protocol !== 'http:' && protocol !== 'https:') throw new HttpError(400, message);
}

/** What it takes to open a workspace through one of its communities, as the end of "You need to …". */
function accessRule(platform: string): string {
  switch (platform) {
    case 'telegram':
      return 'own its Telegram group, or be an admin there who can add admins';
    case 'slack':
      return 'be an owner or admin of its Slack workspace, or the person who added the bot';
    default:
      return 'have Manage Server in its Discord server';
  }
}

/** Sign in with Google is offered once its OAuth client is configured (`api/auth.ts`). */
const googleEnabled = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/**
 * Slack's Events API, interactivity and slash commands (docs/platforms-plan.md § 6.2). Each checks
 * the signature, then queues the work and answers at once; a click that opens a modal opens it
 * first, since its trigger expires after 3 seconds. Retried events are dropped by `event_id`.
 */
function mountSlackHooks(app: express.Express, ctx: Ctx, signingSecret: string | undefined): void {
  const raw = express.raw({ type: () => true, limit: '1mb' });
  const text = (req: Request) => (Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '');
  const verified = (req: Request): string | null => {
    if (!signingSecret) return null;
    const ok = verifySlackSignature(signingSecret, { timestamp: req.header('x-slack-request-timestamp'), signature: req.header('x-slack-signature') }, text(req), ctx.clock.now().getTime());
    return ok ? text(req) : null;
  };

  app.post('/api/hooks/slack/events', raw, wrap(async (req, res) => {
    const body = verified(req);
    if (body === null) {
      // Creating the app from its manifest checks this URL before its signing secret can be in .env.
      // Echoing Slack's challenge is all an unsigned request gets, and only until Slack is configured.
      const check = signingSecret ? null : parseJson<{ type?: string; challenge?: unknown }>(text(req));
      if (check?.type === 'url_verification' && typeof check.challenge === 'string') return res.json({ challenge: check.challenge.slice(0, 200) });
      return res.status(401).end();
    }
    const envelope = JSON.parse(body) as { type: string; challenge?: string; event_id?: string };
    if (envelope.type === 'url_verification') return res.json({ challenge: envelope.challenge });
    if (envelope.type === 'event_callback' && envelope.event_id) {
      await ctx.queue.enqueue('slack.event', { body: envelope }, { jobId: `slack-event:${envelope.event_id}` });
    }
    res.status(200).end();
  }));

  app.post('/api/hooks/slack/interactions', raw, wrap(async (req, res) => {
    const body = verified(req);
    if (body === null) return res.status(401).end();
    const payload = JSON.parse(new URLSearchParams(body).get('payload') ?? '{}') as SlackInteraction;
    const reply = await handleInteraction(ctx, payload);
    if (reply) return res.json(reply);
    res.status(200).end();
  }));

  app.post('/api/hooks/slack/commands', raw, wrap(async (req, res) => {
    // Slack checks the certificate of a distributed app's command URL now and then; it only wants a 200.
    if (new URLSearchParams(text(req)).get('ssl_check') === '1') return res.status(200).end();
    const body = verified(req);
    if (body === null) return res.status(401).end();
    const form = new URLSearchParams(body);
    await ctx.queue.enqueue('slack.command', {
      team_id: form.get('team_id') ?? '',
      user_id: form.get('user_id') ?? '',
      command: form.get('command') ?? '',
      text: form.get('text') ?? '',
      response_url: form.get('response_url') ?? '',
    });
    res.status(200).end();
  }));
}

export function createApp(deps: ApiDeps) {
  const { ctx } = deps;
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  // Slack's hooks come before the rate limit (Slack sends from shared addresses, and failed
  // deliveries make it turn the app's events off) and before the JSON parser (the signature
  // covers the raw body).
  mountSlackHooks(app, ctx, deps.slack?.signingSecret);
  mountBillingHook(app, ctx);
  // 300 requests a minute per IP on the dashboard API and sign-in. The client IP comes from Caddy's
  // X-Forwarded-For (trust proxy 1). Off in tests, which send many requests from one address.
  if (env.NODE_ENV !== 'test') {
    app.use('/api', rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
  }
  if (deps.auth) app.all('/api/auth/{*splat}', toNodeHandler(deps.auth));
  // 1 MB fits a pasted doc of limits.textDocMaxChars characters even in a multi-byte script.
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', wrap(async (_req, res) => {
    const checks: Record<string, boolean> = {};
    checks.db = await ctx.db.$queryRaw`SELECT 1`.then(() => true, () => false);
    for (const [name, check] of Object.entries(deps.health ?? {})) checks[name] = await check().catch(() => false);
    const ok = Object.values(checks).every(Boolean);
    res.status(ok ? 200 : 503).json({ ok, checks });
  }));

  async function currentUser(req: Request): Promise<Authed> {
    // Test-only bypass for API and Playwright smoke tests (Phase 8). Never active outside NODE_ENV=test.
    if (env.NODE_ENV === 'test') {
      const headerDiscord = req.header('x-test-discord-id') ?? null;
      const headerTelegram = req.header('x-test-telegram-id') ?? null;
      const headerSlack = (req.header('x-test-slack-id') ?? '').split(',').filter(Boolean);
      const any = headerDiscord ?? headerTelegram ?? headerSlack[0];
      const userId = req.header('x-test-user-id') ?? (any ? `test-${any}` : null);
      if (userId) {
        // The team list points at real users, so a test identity gets a row the first time it's seen.
        const name = req.header('x-test-user-name') ?? 'Test user';
        await ctx.db.user.createMany({ data: [{ id: userId, name, email: `${userId}@test.invalid` }], skipDuplicates: true });
        const image = personalImage((await ctx.db.user.findUnique({ where: { id: userId }, select: { image: true } }))?.image);
        // Accounts linked since (the demo's "Connect Discord") fill in what the headers don't say, as for a real session.
        const linked = await ctx.db.account.findMany({ where: { userId }, select: { providerId: true, accountId: true } });
        const linkedId = (provider: string) => linked.find((a) => a.providerId === provider)?.accountId ?? null;
        const discordId = headerDiscord ?? linkedId('discord');
        const telegramId = headerTelegram ?? linkedId('telegram');
        const slackIds = headerSlack.length ? headerSlack : linked.filter((a) => a.providerId === 'slack').map((a) => a.accountId);
        const signIns = [...(discordId ? ['discord'] : []), ...(slackIds.length ? ['slack'] : []), ...(telegramId ? ['telegram'] : [])];
        return { userId, name, email: null, discordId, telegramId, slackIds, signIns, image };
      }
    }
    if (!deps.auth) throw new HttpError(401, 'Not signed in');
    const session = await deps.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw new HttpError(401, 'Not signed in');
    const accounts = await ctx.db.account.findMany({ where: { userId: session.user.id }, select: { providerId: true, accountId: true } });
    const id = (provider: string) => accounts.find((a) => a.providerId === provider)?.accountId ?? null;
    const slackIds = accounts.filter((a) => a.providerId === 'slack').map((a) => a.accountId);
    return {
      userId: session.user.id,
      name: session.user.name,
      email: realEmail(session.user.email),
      discordId: id('discord'),
      telegramId: id('telegram'),
      slackIds,
      signIns: [...new Set(accounts.map((a) => a.providerId))],
      image: personalImage(session.user.image),
    };
  }

  /** The person's ids on a community's platform, from the accounts they linked there. */
  function idsOn(user: Authed, platform: string): string[] {
    switch (platform) {
      case 'discord':
        return user.discordId ? [user.discordId] : [];
      case 'telegram':
        return user.telegramId ? [user.telegramId] : [];
      case 'slack':
        return user.slackIds;
      default:
        return [];
    }
  }

  /**
   * Whether this id manages the community. Checked live; a Slack workspace whose token was
   * revoked can't be asked, so its cached owners, admins and installer get in to reconnect it.
   */
  async function manages(ws: Workspace, community: Community, actorId: string): Promise<boolean> {
    if (community.status === 'reconnect_needed' && community.platform === 'slack') {
      const meta = slackMeta(community.meta);
      return meta.installerId === actorId || Boolean(meta.adminIds?.includes(actorId));
    }
    const roles = await memberRoles(ctx, ws, community, actorId).catch(() => null);
    return Boolean(roles?.manager);
  }

  /**
   * A workspace nobody is on yet goes to the first person who opens it and manages one of its
   * communities, checked live on its platform with their linked account; they become its admin.
   * Once it has a team, only the team list counts.
   */
  async function claimAsManager(user: Authed, ws: Workspace): Promise<WorkspaceMember> {
    if (await ctx.db.workspaceMember.count({ where: { workspaceId: ws.id } })) {
      // Another request of theirs from the same page load may have just claimed it.
      const member = await membership(ctx, ws.id, user.userId);
      if (member) return member;
      throw new HttpError(403, NOT_ON_TEAM);
    }
    const communities = await ctx.db.community.findMany({ where: { workspaceId: ws.id, status: { not: 'removed' } }, orderBy: { createdAt: 'asc' } });
    for (const community of communities) {
      for (const actorId of idsOn(user, community.platform)) {
        if (!(await manages(ws, community, actorId))) continue;
        const member = await claimIfUnowned(ctx, ws.id, user.userId);
        if (member) return member;
        // Someone else claimed it a moment ago.
        throw new HttpError(403, NOT_ON_TEAM);
      }
    }
    const platforms = [...new Set(communities.map((c) => c.platform))];
    throw new HttpError(403, `You need to ${(platforms.length ? platforms : ['discord']).map(accessRule).join(', or ')}.`);
  }

  /**
   * Every workspace route goes through here: the person must be on the workspace's team list, and
   * an admin when `need` says so. What they do is recorded as `user:<id>`.
   */
  async function requireWorkspace(req: Request, need: MemberRole = 'member'): Promise<Access> {
    const user = await currentUser(req);
    const ws = await ctx.db.workspace.findUnique({ where: { id: String(req.params.wsId) } });
    // A workspace whose bot was removed everywhere waits out its grace period closed, as the home page hides it.
    if (!ws || ws.status !== 'active') throw new HttpError(404, 'Workspace not found');
    const member = (await membership(ctx, ws.id, user.userId)) ?? (await claimAsManager(user, ws));
    if (need === 'admin' && member.role !== 'admin') throw new HttpError(403, ADMINS_ONLY);
    return { user, ws, role: member.role, actor: dashboardActor(user.userId) };
  }

  /** Adding a Discord server from a workspace needs the bot's app and the person's list of servers. */
  const discordEnabled = () => Boolean(env.DISCORD_APP_ID && deps.userGuilds);
  /** The bot's Discord invite link; only called when DISCORD_APP_ID is set. */
  const botInvite = (guildId?: string) => (deps.discordInvite ? deps.discordInvite(guildId) : inviteUrl(env.DISCORD_APP_ID!, guildId));
  const telegramBotName = async () => (deps.telegramBotUsername ? await deps.telegramBotUsername().catch(() => '') : '');
  /** The ways to sign in this server offers. */
  const signInConfig = async () => ({ google: googleEnabled(), discord: Boolean(env.DISCORD_APP_ID), telegram: Boolean(await telegramBotName()), slack: Boolean(deps.slack) });
  /** "Google, Discord or Telegram", for invites. */
  const signInWays = async () => {
    const config = await signInConfig();
    const names = SIGN_IN_NAMES.filter(([provider]) => config[provider]).map(([, name]) => name);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : (names[0] ?? '');
  };
  /** The owner's name as their team sees it. */
  const ownerName = async (userId: string | null) => {
    const owner = userId ? await ctx.db.user.findUnique({ where: { id: userId }, select: { name: true } }) : null;
    return owner ? shownName(owner.name) : null;
  };

  const r = express.Router();

  /**
   * Onboarding's first step, right after sign-up: a workspace for the founder's product, before any
   * community joins it. Its first community is connected in the next step.
   */
  r.post('/workspaces', wrap(async (req, res) => {
    const user = await currentUser(req);
    const body = z.object({ name: z.string().trim().min(1, 'give your product a name').max(80), communityType: z.enum(COMMUNITY_TYPES) }).parse(req.body);
    // Someone with a few started and none connected yet finishes one of those instead of piling up more.
    const owned = await ctx.db.workspace.findMany({ where: { ownerUserId: user.userId, status: 'active' }, select: { id: true } });
    const connected = await ctx.db.community.findMany({ where: { workspaceId: { in: owned.map((w) => w.id) } }, select: { workspaceId: true }, distinct: ['workspaceId'] });
    if (owned.length - connected.length >= MAX_UNCONNECTED_WORKSPACES) throw new HttpError(409, 'You already have workspaces waiting for their first community. Finish setting one of them up first.');
    const ws = await createWorkspace(ctx, { name: body.name, communityType: body.communityType, ownerUserId: user.userId });
    res.status(201).json({ id: ws.id });
  }));

  r.get('/me', wrap(async (req, res) => {
    const user = await currentUser(req);
    // A Discord failure shouldn't hide the person's other communities: an expired sign-in asks them to connect Discord again.
    let discordError: 'expired' | 'unavailable' | null = null;
    const guilds =
      deps.userGuilds && user.discordId
        ? await deps.userGuilds(user.discordId).catch((err) => {
            logger.warn({ err: String(err) }, 'discord guild list failed');
            discordError = /\(401\)/.test(String(err)) ? 'expired' : 'unavailable';
            return [];
          })
        : [];
    const managed = guilds.filter((g) => g.canManage);
    // A server the bot was removed from shows as one to add the bot to again.
    const discordCommunities = await ctx.db.community.findMany({ where: { platform: 'discord', status: { not: 'removed' }, externalId: { in: managed.map((g) => g.id) } } });
    // Telegram has no "my groups" API: the bot keeps each group's admins (refreshed hourly and on changes).
    const telegramCommunities = user.telegramId
      ? await ctx.db.community.findMany({
          where: { platform: 'telegram', status: 'active', OR: [{ meta: { path: ['founderId'], equals: user.telegramId } }, { meta: { path: ['adminIds'], array_contains: [user.telegramId] } }] },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    // Slack's owners and admins are cached the same way; the installer counts too.
    const slackCommunities = user.slackIds.length
      ? await ctx.db.community.findMany({
          where: {
            platform: 'slack',
            status: { in: ['active', 'reconnect_needed'] },
            OR: user.slackIds.flatMap((id) => [{ meta: { path: ['installerId'], equals: id } }, { meta: { path: ['adminIds'], array_contains: [id] } }]),
          },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    const communities = [...discordCommunities, ...telegramCommunities, ...slackCommunities];
    const memberships = await ctx.db.workspaceMember.findMany({ where: { userId: user.userId } });
    const workspaces = await ctx.db.workspace.findMany({
      where: { id: { in: [...memberships.map((m) => m.workspaceId), ...communities.map((c) => c.workspaceId)] }, status: 'active' },
      include: { _count: { select: { members: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const roleIn = (w: Workspace) => memberships.find((m) => m.workspaceId === w.id)?.role ?? null;
    // On its team list, or nobody is yet and they manage one of its communities: opening it makes them its admin.
    const canOpen = (w: (typeof workspaces)[number]) => Boolean(roleIn(w)) || w._count.members === 0;
    const workspaceOf = (guildId: string) => workspaces.find((w) => w.id === discordCommunities.find((c) => c.externalId === guildId)?.workspaceId);
    const [withDocs, places] = await Promise.all([
      ctx.db.source.groupBy({ by: ['workspaceId'], where: { workspaceId: { in: workspaces.map((w) => w.id) }, status: 'ready' } }),
      ctx.db.community.findMany({ where: { workspaceId: { in: workspaces.map((w) => w.id) }, status: { not: 'removed' } }, select: { workspaceId: true, platform: true, meta: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    // Set up: the bot reads and answers somewhere and has docs to answer from.
    const setupDone = (w: Workspace) => settingsOf(w).answerChannelIds.length > 0 && withDocs.some((d) => d.workspaceId === w.id);
    const telegramBot = await telegramBotName();
    const summary = (c: Community) => {
      const ws = workspaces.find((w) => w.id === c.workspaceId);
      return ws ? [{ id: c.id, name: c.name, workspaceId: ws.id, workspaceName: ws.guildName, setupDone: setupDone(ws), canOpen: canOpen(ws) }] : [];
    };
    res.json({
      user,
      workspaces: workspaces.filter(canOpen).map((w) => ({
        id: w.id,
        name: w.guildName,
        role: roleIn(w),
        setupDone: setupDone(w),
        platforms: [...new Set(places.filter((p) => p.workspaceId === w.id).map((p) => p.platform))],
        iconUrl: workspaceIcon(places.filter((p) => p.workspaceId === w.id)),
      })),
      guilds: managed.map((g) => {
        const ws = workspaceOf(g.id);
        return { ...g, workspaceId: ws?.id ?? null, setupDone: ws ? setupDone(ws) : false, canOpen: ws ? canOpen(ws) : false };
      }),
      telegramGroups: telegramCommunities.flatMap(summary),
      slackWorkspaces: slackCommunities.flatMap(summary),
      telegramBot: telegramBot || null,
      slackEnabled: Boolean(deps.slack),
      googleEnabled: googleEnabled(),
      discordError,
      inviteUrl: env.DISCORD_APP_ID ? botInvite() : null,
      brand,
    });
  }));

  /** Which sign-in buttons the signed-out home page shows. */
  r.get('/config', wrap(async (_req, res) => {
    // The project key is public (it ships to every browser); null turns browser analytics off.
    const analytics = env.POSTHOG_KEY ? { key: env.POSTHOG_KEY, host: env.POSTHOG_WEB_HOST ?? env.POSTHOG_HOST } : null;
    res.json({ ...(await signInConfig()), analytics });
  }));

  /**
   * Where a new account came from: the landing page's campaign tags and the site that linked to
   * it, sent once by the browser after sign-up. Only for an account made in the last day.
   */
  r.post('/attribution', wrap(async (req, res) => {
    const user = await currentUser(req);
    const tag = z.string().trim().max(64).optional();
    const body = z.object({ utm_source: tag, utm_medium: tag, utm_campaign: tag, referrer_host: tag }).parse(req.body ?? {});
    const row = await ctx.db.user.findUnique({ where: { id: user.userId }, select: { createdAt: true } });
    const fresh = row && ctx.clock.now().getTime() - row.createdAt.getTime() < 86_400_000;
    if (fresh && Object.values(body).some(Boolean)) track(ctx, 'signup_attributed', { userId: user.userId, key: user.userId, props: body });
    res.json({ ok: true });
  }));

  /** "Add to Slack": an install link for this person; with `workspaceId`, only its admins may attach a Slack workspace to it. */
  r.post('/slack/install', wrap(async (req, res) => {
    const user = await currentUser(req);
    if (!deps.slack) throw new HttpError(503, 'Slack is not configured');
    const { workspaceId } = z.object({ workspaceId: z.string().max(64).optional() }).parse(req.body ?? {});
    if (workspaceId) {
      req.params.wsId = workspaceId;
      await requireWorkspace(req, 'admin');
    }
    const url = await startInstall(ctx, deps.slack, user.userId, workspaceId);
    res.json({ url: deps.slackInstallUrl ? deps.slackInstallUrl(url) : url });
  }));

  /** Slack sends the founder back here after they approve the install. */
  r.get('/slack/oauth/callback', wrap(async (req, res) => {
    // A code, not words: the dashboard explains each one (web/app/page.tsx), so nobody can make a link that shows their own text.
    const fail = (code: string) => res.redirect(`${env.APP_URL}/?slack_error=${encodeURIComponent(code)}`);
    if (!deps.slack) return fail('not_configured');
    if (req.query.error) return fail(req.query.error === 'access_denied' ? 'cancelled' : 'refused');
    const user = await currentUser(req).catch(() => null);
    if (!user) return fail('signed_out');
    try {
      const done = await completeInstall(ctx, deps.slack, { code: String(req.query.code ?? ''), state: String(req.query.state ?? ''), userId: user.userId });
      // Installed into a Slack workspace that belongs to a team they're not on: home lists it as added, with who to ask.
      if (!done.onTeam) return res.redirect(`${env.APP_URL}/?all=1`);
      // A workspace still being set up goes back to the onboarding wizard; one that's running, to its settings.
      const ws = await getWorkspace(ctx, done.workspaceId);
      const settingUp = settingsOf(ws).answerChannelIds.length === 0;
      res.redirect(settingUp ? `${env.APP_URL}/setup/${done.workspaceId}?step=connect&slack=connected` : `${env.APP_URL}/w/${done.workspaceId}/settings?slack=connected`);
    } catch (err) {
      if (err instanceof InstallError) return fail(err.code);
      logger.error({ err: String(err) }, 'slack install failed');
      fail('failed');
    }
  }));

  /**
   * Add a Telegram group (docs/platforms-plan.md § 7): a code for `t.me/<bot>?start=` (link your
   * account, in your private chat) and then `?startgroup=` (add the bot to the group). With
   * `workspaceId` the group joins that workspace; only its admins can ask for that.
   */
  r.post('/telegram/setup', wrap(async (req, res) => {
    const user = await currentUser(req);
    const username = await telegramBotName();
    if (!username) throw new HttpError(503, 'Telegram is not configured');
    const { workspaceId } = z.object({ workspaceId: z.string().max(64).optional() }).parse(req.body ?? {});
    if (workspaceId) {
      req.params.wsId = workspaceId;
      await requireWorkspace(req, 'admin');
    }
    const code = await createLinkCode(ctx, { kind: 'group', platform: 'telegram', userId: user.userId, workspaceId });
    const links = deps.telegramSetupLinks?.(code.id) ?? { openUrl: `https://t.me/${username}?start=${code.id}`, groupUrl: `https://t.me/${username}?startgroup=${code.id}` };
    res.json({ code: code.id, matchCode: code.matchCode, ...links, expiresAt: code.expiresAt });
  }));

  r.get('/telegram/setup/:code', wrap(async (req, res) => {
    const user = await currentUser(req);
    const id = String(req.params.code);
    // Codes are base64url; anything else can't be one, and some bytes (a NUL) can't even be looked up.
    const code = /^[\w-]{1,64}$/.test(id) ? await ctx.db.linkCode.findUnique({ where: { id } }) : null;
    if (!code || code.kind !== 'group' || code.userId !== user.userId) throw new HttpError(404, 'Setup not found');
    const community = code.resultId ? await ctx.db.community.findUnique({ where: { id: code.resultId } }) : null;
    res.json({
      linked: Boolean(code.confirmedAt),
      telegramName: code.platformName,
      done: Boolean(community),
      expired: !community && code.expiresAt <= ctx.clock.now(),
      workspaceId: community?.workspaceId ?? null,
      groupName: community?.name ?? null,
    });
  }));

  /** What an invite link is for, shown before sign-in. The link's token is the secret, so it needs no session. */
  r.get('/invites/:token', wrap(async (req, res) => {
    const invite = await findInvite(ctx, String(req.params.token));
    if (!invite) throw new HttpError(404, 'This invite link is not valid. Ask for a new one.');
    const by = await ctx.db.user.findUnique({ where: { id: invite.createdBy }, select: { name: true } });
    res.json({ workspaceId: invite.workspaceId, workspaceName: invite.workspace.guildName, role: invite.role, state: inviteState(ctx, invite), invitedBy: by ? shownName(by.name) : null });
  }));

  r.post('/invites/:token/accept', wrap(async (req, res) => {
    const user = await currentUser(req);
    const result = await acceptInvite(ctx, String(req.params.token), user.userId);
    if (!result.ok) {
      const why = { not_found: 'This invite link is not valid. It may have been cancelled.', used: 'This invite link was already used.', expired: 'This invite link expired.' }[result.reason];
      throw new HttpError(result.reason === 'not_found' ? 404 : 410, `${why} Ask an admin of the workspace for a new one.`);
    }
    res.json({ workspaceId: result.workspaceId });
  }));

  r.get('/w/:wsId', wrap(async (req, res) => {
    const { ws, role, user } = await requireWorkspace(req);
    const [profile, sources, connections, [openCards, feedback, memories, documents]] = await Promise.all([
      ctx.db.productProfile.findUnique({ where: { workspaceId: ws.id } }),
      ctx.db.source.findMany({ where: { workspaceId: ws.id }, orderBy: { createdAt: 'asc' }, omit: { content: true } }),
      ctx.db.trackerConnection.findMany({ where: { workspaceId: ws.id } }),
      Promise.all([
        ctx.db.approvalCard.count({ where: { workspaceId: ws.id, status: 'open' } }),
        ctx.db.feedbackItem.count({ where: { workspaceId: ws.id } }),
        ctx.db.memory.count({ where: { workspaceId: ws.id, status: 'active' } }),
        ctx.db.document.count({ where: { workspaceId: ws.id } }),
      ]),
    ]);
    // A workspace made at sign-up has no community until onboarding connects one.
    const [primary, approvals, communities, owner] = await Promise.all([primaryCommunity(ctx, ws.id).catch(() => null), approvalCommunity(ctx, ws.id).catch(() => null), ctx.db.community.findMany({ where: { workspaceId: ws.id }, orderBy: { createdAt: 'asc' } }), ownerOf(ctx.db, ws.id)]);
    res.json({
      workspace: { id: ws.id, guildId: primary?.externalId ?? null, guildName: ws.guildName, iconUrl: workspaceIcon(communities.filter((c) => c.status !== 'removed')), approvalChannelId: approvals?.approvalChannelId ?? null, approvalPlatform: approvals?.platform ?? null },
      communities: communities.map((c) => ({ id: c.id, platform: c.platform, name: c.name, status: c.status, readsAll: c.platform === 'telegram' ? telegramMeta(c.meta).readsAll !== false : true })),
      settings: settingsOf(ws),
      profile,
      sources,
      connections,
      counts: { openCards, feedback, memories, documents },
      inviteUrl: env.DISCORD_APP_ID && primary?.platform === 'discord' ? botInvite(primary.externalId) : null,
      discordEnabled: discordEnabled(),
      telegramEnabled: Boolean(await telegramBotName()),
      slackEnabled: Boolean(deps.slack),
      role,
      // The plan, for the banner while the bot is paused (core/billing.ts). Billing off: always live.
      billing: await entitlement(ctx, ws.id).then((e) => ({ enabled: e.enforced, live: e.live, reason: e.reason, inTrial: e.inTrial, trialEndsAt: e.trialEndsAt, answerMonthEnd: e.answerMonth?.end ?? null })),
      // The owner: the one admin nobody else can remove, and the only one who can delete all data.
      owner: { name: await ownerName(owner), you: owner === user.userId },
    });
  }));

  /**
   * Add a Discord server to this workspace. Discord's invite can't carry the workspace, so this
   * leaves a note for the bot: when it joins that server in the next 30 minutes, the server joins
   * this workspace instead of starting one (`onCommunityJoined`). Only someone who can manage the
   * server, by Discord's own list of their servers, can ask.
   */
  r.post('/w/:wsId/discord/add', wrap(async (req, res) => {
    const { ws, user, actor } = await requireWorkspace(req, 'admin');
    if (!deps.userGuilds || !env.DISCORD_APP_ID) throw new HttpError(503, 'Discord is not configured');
    const { guildId } = z.object({ guildId: z.string().regex(/^\d{5,25}$/, 'is not a Discord server id') }).parse(req.body);
    if (!user.discordId) throw new HttpError(400, 'Connect Discord first, so the dashboard can see the servers you manage.');
    const guilds = await deps.userGuilds(user.discordId).catch((err) => {
      throw new HttpError(502, /\(401\)/.test(String(err)) ? 'Discord needs you to sign in again. Connect Discord again from the home page.' : "Discord didn't answer. Try again in a minute.");
    });
    const guild = guilds.find((g) => g.id === guildId && g.canManage);
    if (!guild) throw new HttpError(403, 'You need the Manage Server permission in that Discord server.');
    const existing = await communityByExternal(ctx, 'discord', guildId);
    if (existing && existing.workspaceId === ws.id && existing.status !== 'removed') throw new HttpError(409, `${guild.name} is already in this workspace.`);
    if (existing && existing.workspaceId !== ws.id) {
      const theirs = await ctx.db.workspace.findUnique({ where: { id: existing.workspaceId }, select: { guildName: true } });
      throw new HttpError(409, `${guild.name} already has its own workspace${theirs?.guildName ? `, ${theirs.guildName}` : ''}. Open it from the home page.`);
    }
    // A server whose bot was removed from this workspace comes back to it by itself; any other gets the note.
    if (!existing) await createLinkCode(ctx, { kind: 'add', platform: 'discord', userId: user.userId, workspaceId: ws.id, externalId: guildId });
    await audit(ctx, ws.id, actor, 'community.add_requested', guildId, { platform: 'discord' });
    res.json({ url: `${botInvite(guildId)}&disable_guild_select=true` });
  }));

  /** The team list: who can open this workspace, and (for admins) the invite links still waiting to be used. */
  r.get('/w/:wsId/people', wrap(async (req, res) => {
    const { ws, role, user } = await requireWorkspace(req);
    const [members, invites] = await Promise.all([
      ctx.db.workspaceMember.findMany({
        where: { workspaceId: ws.id },
        include: { user: { select: { name: true, email: true, image: true, accounts: { select: { providerId: true } } } } },
        orderBy: { createdAt: 'asc' },
      }),
      role === 'admin' ? ctx.db.workspaceInvite.findMany({ where: { workspaceId: ws.id, usedAt: null, expiresAt: { gt: ctx.clock.now() } }, orderBy: { createdAt: 'desc' } }) : [],
    ]);
    // Who made each waiting link, so admins can tell them apart.
    const makers = new Map(members.map((m) => [m.userId, shownName(m.user.name)]));
    res.json({
      you: user.userId,
      ownerId: await ownerOf(ctx.db, ws.id),
      canEmail: Boolean(deps.mailer),
      members: members.map((m) => ({
        userId: m.userId,
        name: shownName(m.user.name),
        email: realEmail(m.user.email),
        image: personalImage(m.user.image),
        role: m.role,
        joinedAt: m.createdAt,
        signIns: [...new Set(m.user.accounts.map((a) => a.providerId))],
      })),
      invites: invites.map((i) => inviteView(i, makers.get(i.createdBy) ?? null)),
    });
  }));

  const roleBody = z.object({ role: z.enum(['admin', 'member']) });
  // An empty email field means "just make a link".
  const inviteBody = roleBody.extend({
    email: z.string().trim().toLowerCase().max(254).refine((v) => v === '' || z.email().safeParse(v).success, 'is not an email address').optional(),
  });

  /**
   * A new single-use invite link, emailed when `email` is given. The link is returned either way,
   * so an admin can still send it themselves if the email fails. Only the token's hash is stored.
   */
  r.post('/w/:wsId/invites', wrap(async (req, res) => {
    const { ws, user, actor } = await requireWorkspace(req, 'admin');
    const body = inviteBody.parse(req.body);
    const role = body.role;
    const email = body.email || null;
    if (email && !deps.mailer) throw new HttpError(503, 'Email isn’t set up on this server. Create a link and send it yourself.');
    const { token, invite } = await createInvite(ctx, ws.id, role, user.userId, email);
    if (email && !(await reserveInviteEmail(ctx, ws.id, actor, invite.id))) {
      await ctx.db.workspaceInvite.delete({ where: { id: invite.id } });
      throw new HttpError(429, `A workspace can email ${INVITE_EMAILS_PER_DAY} invites a day. Create a link and send it yourself.`);
    }
    const url = `${env.APP_URL}/invite/${token}`;
    let emailError: string | null = null;
    if (email && deps.mailer) {
      try {
        await deps.mailer.send({ to: email, ...inviteEmail({ inviter: shownName(user.name), workspaceName: ws.guildName, role, url, signInWays: await signInWays() }) });
      } catch (err) {
        logger.warn({ err: String(err), workspaceId: ws.id }, 'invite email failed');
        emailError = 'The email couldn’t be sent. Copy the link and send it yourself.';
      }
    }
    res.json({ url, invite: inviteView(invite, shownName(user.name)), emailed: Boolean(email) && !emailError, emailError });
  }));

  r.delete('/w/:wsId/invites/:inviteId', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const inviteId = String(req.params.inviteId);
    const revoked = await ctx.db.workspaceInvite.deleteMany({ where: { id: inviteId, workspaceId: ws.id, usedAt: null } });
    if (!revoked.count) throw new HttpError(404, 'Invite not found');
    await audit(ctx, ws.id, actor, 'invite.revoked', inviteId);
    res.json({ ok: true });
  }));

  const teamChangeError = async (result: 'not_found' | 'last_admin' | 'owner', ws: Workspace, byUserId: string) => {
    if (result === 'not_found') return new HttpError(404, 'Not on this team');
    if (result === 'last_admin') return new HttpError(409, 'The workspace needs at least one admin. Make someone else an admin first.');
    if (ws.ownerUserId === byUserId) return new HttpError(409, 'You own this workspace. To step down or leave, make another admin the owner first.');
    return new HttpError(403, `${(await ownerName(ws.ownerUserId)) ?? 'The owner'} owns this workspace, so nobody else can change their role or remove them.`);
  };

  r.patch('/w/:wsId/people/:userId', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req, 'admin');
    const { role } = roleBody.parse(req.body);
    const result = await changeMember(ctx, ws.id, String(req.params.userId), role, user.userId);
    if (result !== 'ok') throw await teamChangeError(result, ws, user.userId);
    res.json({ ok: true });
  }));

  /** The owner makes another admin the owner, so they can step down or leave. */
  r.post('/w/:wsId/owner', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req, 'admin');
    const { userId } = z.object({ userId: z.string().min(1).max(64) }).parse(req.body);
    const result = await transferOwnership(ctx, ws.id, userId, user.userId);
    if (result === 'not_owner') throw new HttpError(403, 'Only the owner can make someone else the owner.');
    if (result === 'not_admin') throw new HttpError(409, 'Make them an admin first; the owner is always an admin.');
    res.json({ ok: true });
  }));

  /** An admin takes someone off the team; anyone may take themselves off. */
  r.delete('/w/:wsId/people/:userId', wrap(async (req, res) => {
    const leaving = String(req.params.userId);
    const { ws, user, role } = await requireWorkspace(req);
    if (leaving !== user.userId && role !== 'admin') throw new HttpError(403, ADMINS_ONLY);
    const result = await changeMember(ctx, ws.id, leaving, null, user.userId);
    if (result !== 'ok') throw await teamChangeError(result, ws, user.userId);
    res.json({ ok: true });
  }));

  /** Every community's channels, each labeled with its community. A community whose platform can't be reached is left out. */
  r.get('/w/:wsId/channels', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const lists = await Promise.all(
      (await activeCommunities(ctx, ws.id)).map(async (c) => {
        const channels = await botIn(ctx, c).listChannels().catch((err) => {
          logger.warn({ communityId: c.id, err: String(err) }, 'channel list failed');
          return [];
        });
        // The approvals channel is for cards and team notes, never a place to read or answer.
        return channels.filter((ch) => ch.id !== c.approvalChannelId).map((ch) => ({ ...ch, community: { id: c.id, platform: c.platform, name: c.name } }));
      }),
    );
    res.json({ channels: lists.flat() });
  }));

  /** People in a community, for picking team members where the platform has no roles (Slack). */
  r.get('/w/:wsId/communities/:communityId/members', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const community = await getCommunity(ctx, String(req.params.communityId)).catch(() => null);
    if (!community || community.workspaceId !== ws.id) throw new HttpError(404, 'Community not found');
    const platform = botIn(ctx, community);
    if (!platform.listMembers) throw new HttpError(400, platform.listRoles ? `Pick team roles for ${community.name} instead` : `${community.name} can't list its members here. Teammates there count as team once they link their account on the dashboard.`);
    const members = await platform.listMembers();
    res.json({ members: members.map((m) => ({ id: m.userId, name: m.displayName, manager: m.canManageGuild })) });
  }));

  /** Roles in a community, for picking team roles where the platform has them (Discord). */
  r.get('/w/:wsId/communities/:communityId/roles', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const community = await getCommunity(ctx, String(req.params.communityId)).catch(() => null);
    if (!community || community.workspaceId !== ws.id) throw new HttpError(404, 'Community not found');
    const platform = botIn(ctx, community);
    if (!platform.listRoles) throw new HttpError(400, `${community.name} has no roles to pick`);
    res.json({ roles: await platform.listRoles() });
  }));

  const score = z.number().min(0, 'must be between 0 and 1').max(1, 'must be between 0 and 1');
  // Every field is optional with no default: a field a request leaves out stays as it is. (Picking
  // settingsSchema's fields kept their defaults, so saving one field reset the channels and auto-post.)
  const settingsPatch = z
    .object({
      readChannelIds: z.array(z.string().max(100)).max(500),
      answerChannelIds: z.array(z.string().max(100)).max(500),
      autoPostShipped: z.boolean(),
      teamRoleIds: z.array(z.string().regex(/^\d{17,20}$/, 'role IDs are 17 to 20 digits (right-click a role in Discord, then Copy Role ID)')),
      teamUserIds: z.array(z.string().max(64)).max(200),
      minRetrievalScore: score,
      mergeAutoThreshold: score,
      mergeGreyThreshold: score,
      dailyBudgetUsd: z.number().min(0, 'must be 0 or more').max(1_000, 'must be at most 1000').nullable(),
      communityType: z.enum(COMMUNITY_TYPES),
    })
    .partial();
  r.patch('/w/:wsId/settings', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const patch = settingsPatch.parse(req.body);
    const next = await updateSettings(ctx, ws.id, patch.communityType ? { ...patch, communityTypeChosen: true } : patch);
    if (patch.readChannelIds?.length) await ensureApprovalChannel(ctx, ws.id);
    // Slack only sends messages from channels the bot is in, so it joins the public ones picked.
    const picked = [...new Set([...(patch.readChannelIds ?? []), ...(patch.answerChannelIds ?? [])])];
    if (picked.length) {
      for (const c of await activeCommunities(ctx, ws.id)) {
        await botIn(ctx, c)
          .prepareChannels?.(picked)
          .catch((err) => logger.warn({ communityId: c.id, err: String(err) }, 'channel join failed'));
      }
    }
    await ctx.db.auditEvent.create({ data: { workspaceId: ws.id, actor, action: 'settings.updated', data: patch } });
    trackAudit(ctx, ws.id, actor, 'settings.updated', undefined, patch);
    res.json({ settings: next });
  }));

  /** Areas: groups of channels whose knowledge stays inside them (docs/communities-plan.md § 6.6). */
  const uniqueName = (err: unknown): never => {
    if ((err as { code?: string })?.code === 'P2002') throw new HttpError(409, 'An area with that name already exists');
    throw err;
  };
  const areaBody = z.object({ name: z.string().trim().min(1, 'give the area a name').max(60), channels: z.array(z.object({ communityId: z.string().uuid(), channelId: z.string().min(1).max(100) })).max(500) });
  r.get('/w/:wsId/areas', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    res.json({ areas: await listAreas(ctx, ws.id) });
  }));
  r.post('/w/:wsId/areas', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const area = await saveArea(ctx, ws.id, areaBody.parse(req.body)).catch(uniqueName);
    await audit(ctx, ws.id, actor, 'area.created', area.id, { name: area.name, channels: area.channels.length });
    res.json({ area });
  }));
  r.patch('/w/:wsId/areas/:areaId', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const id = z.string().uuid().parse(req.params.areaId);
    if (!(await ctx.db.area.findFirst({ where: { id, workspaceId: ws.id } }))) throw new HttpError(404, 'Area not found');
    const area = await saveArea(ctx, ws.id, { id, ...areaBody.parse(req.body) }).catch(uniqueName);
    await audit(ctx, ws.id, actor, 'area.updated', area.id, { name: area.name, channels: area.channels.length });
    res.json({ area });
  }));
  r.delete('/w/:wsId/areas/:areaId', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const id = z.string().uuid().parse(req.params.areaId);
    if (!(await deleteArea(ctx, ws.id, id))) throw new HttpError(404, 'Area not found');
    await audit(ctx, ws.id, actor, 'area.deleted', id);
    res.json({ ok: true });
  }));

  r.post('/w/:wsId/import', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req, 'admin');
    // The import reads old messages with the model, so it needs a live plan (core/billing.ts).
    if (!(await entitlement(ctx, ws.id)).live) throw new HttpError(402, 'Start your plan first. The import reads your history with the AI, which runs once a trial or plan is active.');
    await ctx.queue.enqueue('history.import', { workspaceId: ws.id }, { jobId: `import:${ws.id}` });
    res.json({ queued: true });
  }));

  /** A new source can start in one area, so it's never open to everyone, even for its first sync. */
  async function areaOfBody(workspaceId: string, areaId: unknown): Promise<string | null> {
    const id = z.string().uuid().nullable().optional().parse(areaId || null) ?? null;
    if (id && !(await ctx.db.area.findFirst({ where: { id, workspaceId } }))) throw new HttpError(404, 'Area not found');
    return id;
  }

  r.post('/w/:wsId/sources', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req);
    const body = z
      .discriminatedUnion('kind', [
        z.object({ kind: z.enum(['docs_site', 'github_repo']), url: z.string().min(3).max(500) }),
        z.object({ kind: z.literal('text'), content: z.string().trim().min(40, 'paste your full docs: a sentence or two is too little to answer from').max(limits.textDocMaxChars) }),
      ])
      .parse(req.body);
    const areaId = await areaOfBody(ws.id, (req.body as { areaId?: unknown }).areaId);
    if (body.kind === 'text') {
      if ((await ctx.db.source.count({ where: { workspaceId: ws.id, kind: 'text' } })) >= limits.textDocsPerWorkspace) throw new HttpError(400, `At most ${limits.textDocsPerWorkspace} docs can be pasted`);
      const source = await addTextSource(ctx, ws.id, body.content, areaId);
      track(ctx, 'knowledge_source_added', { workspaceId: ws.id, userId: user.userId, props: { source_kind: 'text' } });
      return res.json({ source });
    }
    assertHttpUrl(body.url, body.kind === 'docs_site' ? 'Docs URL must be an http(s) URL' : 'Repository URL must be an http(s) URL');
    const source = await addSource(ctx, ws.id, body.kind, body.url, areaId);
    track(ctx, 'knowledge_source_added', { workspaceId: ws.id, userId: user.userId, props: { source_kind: body.kind } });
    res.json({ source });
  }));

  /** A PDF sent as the request body (content-type application/pdf), with its file name in a header. */
  r.post('/w/:wsId/sources/pdf', express.raw({ type: 'application/pdf', limit: limits.pdfUploadMaxBytes }), wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req);
    const bytes = Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : null;
    if (!bytes?.length || Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') throw new HttpError(400, 'That file isn\'t a PDF');
    if ((await ctx.db.source.count({ where: { workspaceId: ws.id, kind: 'text' } })) >= limits.textDocsPerWorkspace) throw new HttpError(400, `At most ${limits.textDocsPerWorkspace} docs can be added`);
    const name = decodeURIComponent(String(req.get('x-file-name') ?? 'Uploaded PDF')).slice(0, 200);
    const areaId = await areaOfBody(ws.id, req.query.areaId);
    const added = await addPdfSource(ctx, ws.id, name, bytes, areaId).catch((err: unknown) => {
      throw new HttpError(400, err instanceof Error && /pages/.test(err.message) ? err.message : "Couldn't read that PDF");
    });
    if (!added) throw new HttpError(400, 'That PDF has no text to read. A scanned PDF needs its text recognized first.');
    track(ctx, 'knowledge_source_added', { workspaceId: ws.id, userId: user.userId, props: { source_kind: 'pdf' } });
    res.json(added);
  }));

  r.post('/w/:wsId/sources/:sourceId/area', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const { areaId } = z.object({ areaId: z.string().uuid().nullable() }).parse(req.body);
    if (!(await setSourceArea(ctx, ws.id, String(req.params.sourceId), areaId))) throw new HttpError(404, 'Source or area not found');
    await audit(ctx, ws.id, actor, 'source.area', String(req.params.sourceId), { areaId });
    res.json({ ok: true });
  }));

  r.delete('/w/:wsId/sources/:sourceId', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const src = await ctx.db.source.findFirst({ where: { id: String(req.params.sourceId), workspaceId: ws.id } });
    if (!src) throw new HttpError(404, 'Source not found');
    // Documents and their chunks cascade, so answers stop citing the source at once.
    await ctx.db.source.delete({ where: { id: src.id } });
    await ctx.queue.enqueue('profile.draft', { workspaceId: ws.id });
    await ctx.db.auditEvent.create({ data: { workspaceId: ws.id, actor, action: 'source.deleted', refId: src.id, data: { kind: src.kind, url: src.url } } });
    trackAudit(ctx, ws.id, actor, 'source.deleted', src.id, { kind: src.kind });
    res.json({ deleted: true });
  }));

  r.post('/w/:wsId/sources/:sourceId/resync', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const src = await ctx.db.source.findFirst({ where: { id: String(req.params.sourceId), workspaceId: ws.id } });
    if (!src) throw new HttpError(404, 'Source not found');
    await queueSync(ctx, src.id);
    res.json({ queued: true });
  }));

  const profileBody = z.object({
    name: z.string().max(120),
    oneLiner: z.string().max(400),
    audience: z.string().max(400),
    pricing: z.string().max(1_000),
    links: z.array(z.object({ label: z.string().max(80), url: z.string().max(400).regex(/^https?:\/\/\S+$/, 'each key link needs an https:// address') })).max(12),
    tone: z.string().max(300),
    team: z.array(z.object({ name: z.string().max(80), role: z.string().max(80).optional() })).max(20),
    extra: z.string().max(3_000),
  }).partial();
  r.put('/w/:wsId/profile', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const data = profileBody.parse(req.body);
    const profile = await ctx.db.productProfile.upsert({ where: { workspaceId: ws.id }, create: { workspaceId: ws.id, ...data, editedAt: ctx.clock.now() }, update: { ...data, editedAt: ctx.clock.now() } });
    res.json({ profile });
  }));

  const botProfileBody = z.object({
    name: z.string().trim().min(1).max(32).nullable().optional(),
    avatar: z.string().max(limits.botAvatarMaxChars).regex(/^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/, 'Use a PNG, JPG or GIF image').nullable().optional(),
  });
  /** The bot's name and logo in this server. A field left out stays; null goes back to Discord's default. */
  r.put('/w/:wsId/bot-profile', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const body = botProfileBody.parse(req.body);
    let avatarUrl: string | null;
    try {
      // Only Discord gives a bot a name and logo per server: the primary community when it's a Discord
      // server, else the first one added. Telegram and Slack bots have one profile everywhere.
      const primary = await primaryCommunity(ctx, ws.id).catch(() => null);
      const community = primary?.platform === 'discord' ? primary : await ctx.db.community.findFirst({ where: { workspaceId: ws.id, platform: 'discord', status: { not: 'removed' } }, orderBy: { createdAt: 'asc' } });
      if (!community) throw new HttpError(409, 'Add a Discord server first. In Telegram and Slack the bot has one name and logo everywhere.');
      ({ avatarUrl } = await botIn(ctx, community).setBotProfile({ nick: body.name, avatar: body.avatar }));
    } catch (err) {
      if (!(err instanceof PlatformError)) throw err;
      throw new HttpError(400, botProfileError(err, body.name !== undefined));
    }
    const settings = await updateSettings(ctx, ws.id, { ...(body.name !== undefined ? { botName: body.name } : {}), botAvatarUrl: avatarUrl });
    const avatar = body.avatar === undefined ? 'unchanged' : body.avatar ? 'set' : 'reset';
    await ctx.db.auditEvent.create({ data: { workspaceId: ws.id, actor, action: 'bot_profile.updated', data: { name: body.name, avatar } } });
    res.json({ settings });
  }));

  r.post('/w/:wsId/connect/:provider', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req, 'admin');
    const provider = z.enum(TRACKER_PROVIDERS).parse(req.params.provider);
    // Reconnect: the new sign-in replaces this connection's account, so issues already filed through it keep being checked.
    const { replaces } = z.object({ replaces: z.string().uuid().optional() }).parse(req.body ?? {});
    if (replaces && !(await ctx.db.trackerConnection.count({ where: { id: replaces, workspaceId: ws.id, provider } }))) throw new HttpError(404, 'Connection not found');
    if (!deps.composio) throw new HttpError(503, 'Integrations are not configured');
    const returnUrl = `${env.API_URL}/api/oauth/composio/callback?ws=${ws.id}&provider=${provider}`;
    const { redirectUrl, connectionId } = await deps.composio.startConnect(ws.id, provider, returnUrl);
    await ctx.db.auditEvent.create({ data: { workspaceId: ws.id, actor: 'system', action: 'connect.started', refId: connectionId, data: { provider, ...(replaces ? { replaces } : {}) } } });
    res.json({ redirectUrl, connectionId });
  }));

  r.get('/oauth/composio/callback', wrap(async (req, res) => {
    const wsId = String(req.query.ws ?? '');
    // Only a connection this workspace started may be attached to it, and the provider is the one it
    // started with: the query string is unauthenticated, so neither is taken from it.
    const claimed = String(req.query.connected_account_id ?? req.query.connectedAccountId ?? '');
    const started = await ctx.db.auditEvent.findFirst({
      where: { workspaceId: wsId, action: 'connect.started', ...(claimed ? { refId: claimed } : {}) },
      orderBy: { at: 'desc' },
    });
    const active = await ctx.db.workspace.count({ where: { id: wsId, status: 'active' } });
    const connectionId = started?.refId ?? '';
    const provider = z.enum(TRACKER_PROVIDERS).safeParse((started?.data as { provider?: string } | null)?.provider).data;
    if (!deps.composio || !active || !connectionId || !provider) throw new HttpError(400, 'Unknown connection');
    const status = await deps.composio.connectionStatus(connectionId);
    if (status !== 'active') {
      track(ctx, 'tracker_connection_failed', { workspaceId: wsId, props: { provider, reason: String(status) } });
      return res.redirect(`${env.APP_URL}/w/${wsId}/onboarding?connect=${status}`);
    }
    const existing = await ctx.db.trackerConnection.findFirst({ where: { workspaceId: wsId, composioConnectionId: connectionId } });
    const replaces = (started?.data as { replaces?: string } | null)?.replaces;
    const replaced = !existing && replaces ? await ctx.db.trackerConnection.updateMany({ where: { id: replaces, workspaceId: wsId, provider }, data: { composioConnectionId: connectionId } }) : null;
    if (!existing && !replaced?.count) {
      const hasDefault = await ctx.db.trackerConnection.count({ where: { workspaceId: wsId } });
      await ctx.db.trackerConnection.create({ data: { workspaceId: wsId, provider, composioConnectionId: connectionId, destination: {}, shippedRule: 'auto', isDefault: hasDefault === 0 } });
      track(ctx, 'tracker_connected', { workspaceId: wsId, key: connectionId, props: { provider } });
    }
    res.redirect(`${env.APP_URL}/w/${wsId}/onboarding?connected=${provider}`);
  }));

  r.get('/w/:wsId/connections/:cid/destinations', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const conn = await ctx.db.trackerConnection.findFirst({ where: { id: String(req.params.cid), workspaceId: ws.id } });
    if (!conn) throw new HttpError(404, 'Connection not found');
    res.json({ destinations: await ctx.trackers(conn).listDestinations() });
  }));

  r.patch('/w/:wsId/connections/:cid', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const conn = await ctx.db.trackerConnection.findFirst({ where: { id: String(req.params.cid), workspaceId: ws.id } });
    if (!conn) throw new HttpError(404, 'Connection not found');
    const body = z.object({
      // Linear keeps a team id and GitHub a repo; the other trackers keep the project's id and its name for display.
      destination: z.union([z.object({ teamId: z.string() }), z.object({ repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/) }), z.object({ id: z.string().min(1).max(200), name: z.string().max(300).optional() })]).optional(),
      shippedRule: z.enum(['auto', 'linear_completed', 'linear_completed_with_label', 'github_release']).optional(),
      shippedLabel: z.string().max(60).nullable().optional(),
      isDefault: z.boolean().optional(),
      alwaysCreate: z.boolean().optional(),
    }).parse(req.body);
    // A destination in another tracker's shape would leave this one with nowhere to file.
    const destinationKey = conn.provider === 'linear' ? 'teamId' : conn.provider === 'github' ? 'repo' : 'id';
    if (body.destination && !(destinationKey in body.destination)) throw new HttpError(400, 'That destination belongs to another tracker');
    if (body.isDefault) await ctx.db.trackerConnection.updateMany({ where: { workspaceId: ws.id }, data: { isDefault: false } });
    if (body.alwaysCreate !== undefined) await setAlwaysCreate(ctx, conn.id, body.alwaysCreate, actor);
    const updated = await ctx.db.trackerConnection.update({ where: { id: conn.id }, data: { destination: body.destination ?? undefined, shippedRule: body.shippedRule, shippedLabel: body.shippedLabel, isDefault: body.isDefault } });
    res.json({ connection: updated });
  }));

  // A live check that the tracker still answers: it lists the teams or repositories the bot can file into.
  r.post('/w/:wsId/connections/:cid/test', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const conn = await ctx.db.trackerConnection.findFirst({ where: { id: String(req.params.cid), workspaceId: ws.id } });
    if (!conn) throw new HttpError(404, 'Connection not found');
    try {
      const destinations = await ctx.trackers(conn).listDestinations();
      res.json({ ok: true, destinations: destinations.length });
    } catch (err) {
      res.json({ ok: false, error: String(err instanceof Error ? err.message : err).slice(0, 300) });
    }
  }));

  // Issues already filed stay linked; the bot just stops checking them, since shipping and comments skip a missing connection.
  r.delete('/w/:wsId/connections/:cid', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req, 'admin');
    const conn = await ctx.db.trackerConnection.findFirst({ where: { id: String(req.params.cid), workspaceId: ws.id } });
    if (!conn) throw new HttpError(404, 'Connection not found');
    await ctx.db.trackerConnection.delete({ where: { id: conn.id } });
    if (conn.isDefault) {
      const next = await ctx.db.trackerConnection.findFirst({ where: { workspaceId: ws.id }, orderBy: { createdAt: 'asc' } });
      if (next) await ctx.db.trackerConnection.update({ where: { id: next.id }, data: { isDefault: true } });
    }
    await ctx.db.auditEvent.create({ data: { workspaceId: ws.id, actor, action: 'connection.disconnected', refId: conn.id, data: { provider: conn.provider } } });
    trackAudit(ctx, ws.id, actor, 'connection.disconnected', conn.id, { provider: conn.provider });
    res.json({ ok: true });
  }));

  r.get('/w/:wsId/inbox', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const limit = listLimit(req, 100, 1_000);
    const [cards, total] = await Promise.all([
      ctx.db.approvalCard.findMany({ where: { workspaceId: ws.id, status: 'open' }, orderBy: { createdAt: 'desc' }, take: limit }),
      ctx.db.approvalCard.count({ where: { workspaceId: ws.id, status: 'open' } }),
    ]);
    // Cards made before views were stored on the card show what was posted to Discord.
    const outbound = await ctx.db.outboundMessage.findMany({ where: { workspaceId: ws.id, idempotencyKey: { in: cards.filter((c) => !c.view).map((c) => `card:${c.id}`) } } });
    const origins = await cardCommunities(ctx, ws.id, cards);
    res.json({
      total,
      cards: await Promise.all(cards.map(async (c) => {
        const o = outbound.find((x) => x.idempotencyKey === `card:${c.id}`);
        const open = storedOpenCard(c);
        const buttons = open ? buttonsFor(c.id, open.actions) : ((o?.components as { customId: string; label: string; style: string }[]) ?? []);
        // The same starting text the Discord modal gets (the issue title, the fact to rewrite).
        const prefill: Record<string, string> = {};
        for (const b of buttons) {
          for (const input of MODAL_ACTIONS[b.customId.slice(b.customId.indexOf(':') + 1)]?.inputs ?? []) {
            if (input.prefill && !prefill[input.id]) prefill[input.id] = await modalPrefill(ctx, ws.id, c.id, input.prefill);
          }
        }
        return { id: c.id, kind: c.kind, createdAt: c.createdAt, view: open?.view ?? (o?.embeds as unknown[])?.[0] ?? null, buttons, prefill, communityIds: origins.get(c.id) ?? [] };
      })),
    });
  }));

  r.post('/w/:wsId/cards/:cardId/action', wrap(async (req, res) => {
    const { ws, role, actor } = await requireWorkspace(req);
    const body = z.object({ action: z.string().regex(/^[\w-]{1,60}$/, 'is not an action'), fields: z.record(z.string(), z.string().max(4_000)).optional() }).parse(req.body);
    const cardId = z.string().uuid().parse(req.params.cardId);
    const community = await approvalCommunity(ctx, ws.id).catch(() => null);
    if (!community) {
      // No community yet, so no chat: only a notice (a plan started before one was connected) waits here.
      const card = await ctx.db.approvalCard.findFirst({ where: { id: cardId, workspaceId: ws.id } });
      if (!card) throw new HttpError(404, 'Card not found');
      const result = body.action === 'dismiss' ? await dismissNotice(ctx, card, actor) : { ok: false, message: 'Connect a community first.' };
      return res.status(result.ok ? 200 : 409).json(result);
    }
    const result = await handleCardAction(ctx, { communityId: community.id, userId: actor, customId: `${cardId}:${body.action}`, fields: body.fields, dashboardRole: role });
    res.status(result.ok ? 200 : 409).json(result);
  }));

  r.get('/w/:wsId/feedback', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const { status, kind } = z
      .object({
        status: z.enum(['pending_approval', 'skipped', 'tracked', 'shipped', 'closed']).optional(),
        kind: z.enum(['bug', 'request']).optional(),
      })
      .parse({ status: req.query.status || undefined, kind: req.query.kind || undefined });
    const where = { workspaceId: ws.id, ...(status ? { status } : {}), ...(kind ? { kind } : {}) };
    const [items, total, grouped] = await Promise.all([
      ctx.db.feedbackItem.findMany({ where, orderBy: [{ reporterCount: 'desc' }, { createdAt: 'desc' }], take: listLimit(req, 200, 2_000) }),
      ctx.db.feedbackItem.count({ where }),
      // How many of each status and kind there are in all, so the view tabs count past the rows sent.
      ctx.db.feedbackItem.groupBy({ by: ['status', 'kind'], where: { workspaceId: ws.id }, _count: { _all: true } }),
    ]);
    const [links, origins] = await Promise.all([ctx.db.linkedIssue.findMany({ where: { feedbackItemId: { in: items.map((i) => i.id) } } }), itemCommunities(ctx, ws.id, items.map((i) => i.id))]);
    res.json({
      total,
      counts: grouped.map((g) => ({ status: g.status, kind: g.kind, count: g._count._all })),
      items: items.map((i) => ({ ...i, issue: links.find((l) => l.feedbackItemId === i.id) ?? null, communityIds: origins.get(i.id) ?? [] })),
    });
  }));

  r.get('/w/:wsId/feedback/:itemId', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const item = await ctx.db.feedbackItem.findFirst({ where: { id: String(req.params.itemId), workspaceId: ws.id }, include: { reports: { orderBy: { createdAt: 'asc' } } } });
    if (!item) throw new HttpError(404, 'Item not found');
    const [issue, notices] = await Promise.all([ctx.db.linkedIssue.findUnique({ where: { feedbackItemId: item.id } }), ctx.db.shippedNotice.findMany({ where: { feedbackItemId: item.id } })]);
    res.json({ item, issue, notices });
  }));

  r.post('/w/:wsId/feedback/:itemId/link', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const { ref } = z.object({ ref: z.string().min(1).max(300) }).parse(req.body);
    const item = await ctx.db.feedbackItem.findFirst({ where: { id: String(req.params.itemId), workspaceId: ws.id } });
    if (!item) throw new HttpError(404, 'Item not found');
    if (!(await defaultConnection(ctx, ws.id))) throw new HttpError(400, 'Connect an issue tracker first');
    const linked = await linkExistingIssue(ctx, item.id, ref, actor);
    if (!linked) throw new HttpError(404, "Couldn't find that issue");
    await showIssueOnCard(ctx, item.id, linked, actor);
    res.json({ issue: linked });
  }));

  r.post('/w/:wsId/feedback/:itemId/ship', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const item = await ctx.db.feedbackItem.findFirst({ where: { id: String(req.params.itemId), workspaceId: ws.id } });
    if (!item) throw new HttpError(404, 'Item not found');
    const ok = await markShipped(ctx, item.id, { via: 'manual', releasedAt: ctx.clock.now() }, actor);
    res.status(ok ? 200 : 409).json({ ok });
  }));

  /** Done without a tracker (docs/communities-plan.md C4): the outcome is sent to everyone who asked. */
  r.post('/w/:wsId/feedback/:itemId/done', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const { outcome } = z.object({ outcome: z.string().trim().min(1, 'say what was done: it goes to everyone who asked').max(limits.shippedReplyMaxChars) }).parse(req.body);
    const item = await ctx.db.feedbackItem.findFirst({ where: { id: String(req.params.itemId), workspaceId: ws.id } });
    if (!item) throw new HttpError(404, 'Item not found');
    const ok = await markDone(ctx, item.id, outcome, actor);
    res.status(ok ? 200 : 409).json({ ok });
  }));

  /** Declined: closes the item; a reason is sent to everyone who asked, no reason tells nobody. */
  r.post('/w/:wsId/feedback/:itemId/decline', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const { reason } = z.object({ reason: z.string().max(limits.declineReasonMaxChars).default('') }).parse(req.body);
    const item = await ctx.db.feedbackItem.findFirst({ where: { id: String(req.params.itemId), workspaceId: ws.id } });
    if (!item) throw new HttpError(404, 'Item not found');
    const ok = await declineItem(ctx, item.id, reason, actor);
    res.status(ok ? 200 : 409).json({ ok });
  }));

  /** The Overview's activity chart: questions by how they ended, and reports, per day in the viewer's timezone. */
  r.get('/w/:wsId/activity', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const { period, tz } = z.object({ period: z.enum(['7d', '30d', '90d', 'all']).default('30d'), tz: z.string().max(64).optional() }).parse({ period: req.query.period || undefined, tz: req.query.tz || undefined });
    res.json(await workspaceActivity(ctx, ws.id, period, tz));
  }));

  /** The Overview's insights for 7 days, 30 days, 90 days or all time. Questions not grouped yet are embedded in the background. */
  r.get('/w/:wsId/insights', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const { period } = z.object({ period: z.enum(['7d', '30d', '90d', 'all']).default('30d') }).parse({ period: req.query.period || undefined });
    const insights = await workspaceInsights(ctx, ws.id, period);
    // One run a minute at most, however often the page is opened.
    if (insights.topicsPending) await ctx.queue.enqueue('insights.embed', { workspaceId: ws.id }, { jobId: `insights-embed:${ws.id}:${Math.floor(ctx.clock.now().getTime() / 60_000)}` });
    res.json(insights);
  }));

  r.get('/w/:wsId/answers', wrap(async (req, res) => {
    const { ws, user } = await requireWorkspace(req);
    // Decisions where nobody asked the bot anything (a request it only checked before filing, a budget stop, a "thanks",
    // a question for another member) aren't questions.
    const asked = { workspaceId: ws.id, OR: [{ reason: null }, { reason: { notIn: NOT_A_QUESTION } }] };
    const [answers, total] = await Promise.all([ctx.db.answer.findMany({ where: asked, orderBy: { createdAt: 'desc' }, take: listLimit(req, 200, 2_000) }), ctx.db.answer.count({ where: asked })]);
    const messages = await ctx.db.communityMessage.findMany({ where: { id: { in: answers.map((a) => a.messageId) } } });
    const unanswered = await ctx.db.communityMessage.findMany({ where: { workspaceId: ws.id, classification: 'question', imported: true }, orderBy: { postedAt: 'desc' }, take: 50 });
    const escalations = await ctx.db.escalation.findMany({ where: { workspaceId: ws.id, messageId: { in: answers.map((a) => a.messageId) } } });
    const corrections = await ctx.db.memory.findMany({ where: { workspaceId: ws.id, kind: 'correction', answerId: { in: answers.map((a) => a.id) }, status: 'active' }, select: { answerId: true, content: true } });
    // Who answered on the dashboard, by name; an answer from a chat card is "the team".
    const answerers = await ctx.db.user.findMany({ where: { id: { in: escalations.flatMap((e) => dashboardUserId(e.answeredBy) ?? []) } }, select: { id: true, name: true } });
    const answeredBy = (by: string | null) => {
      if (!by) return null;
      const id = dashboardUserId(by);
      const name = answerers.find((u) => u.id === id)?.name;
      return { name: name ? shownName(name) : null, you: id === user.userId };
    };
    res.json({
      total,
      answers: answers.map((a) => {
        const esc = escalations.find((e) => e.messageId === a.messageId);
        return {
          ...a,
          question: messages.find((m) => m.id === a.messageId) ?? null,
          // What happened after the bot passed it on: answered by the team, ignored, or still waiting.
          handled: esc ? (esc.status === 'open' ? null : esc.status) : null,
          teamAnswer: esc?.answerText ?? null,
          answeredBy: esc?.status === 'answered' ? answeredBy(esc.answeredBy) : null,
          // What the team taught the bot for this question, while that fact is still in use.
          taught: corrections.find((c) => c.answerId === a.id)?.content ?? null,
        };
      }),
      importedQuestions: unanswered,
    });
  }));

  r.post('/w/:wsId/answers/:answerId/correct', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const { text } = z.object({ text: z.string().trim().min(3, 'write at least a few words').max(FACT_MAX_CHARS) }).parse(req.body);
    const answerId = String(req.params.answerId);
    if (!(await ctx.db.answer.count({ where: { id: answerId, workspaceId: ws.id } }))) throw new HttpError(404, 'That answer is gone. Reload the page.');
    await correctAnswer(ctx, ws.id, answerId, text, actor);
    res.json({ ok: true });
  }));

  r.get('/w/:wsId/memories', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const kept = { workspaceId: ws.id, status: { not: 'deleted' as const } };
    const [memories, total] = await Promise.all([ctx.db.memory.findMany({ where: kept, orderBy: { createdAt: 'desc' }, take: listLimit(req, 500, 5_000) }), ctx.db.memory.count({ where: kept })]);
    const origins = await messageCommunities(ctx, ws.id, memories.map((m) => m.sourceMessageId));
    res.json({ total, memories: memories.map((m) => ({ ...m, communityId: m.sourceMessageId ? (origins.get(m.sourceMessageId) ?? null) : null })) });
  }));

  /** A fact the founder types on the Memories page, like /cm-remember. */
  r.post('/w/:wsId/memories', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const { text } = z.object({ text: z.string().trim().min(5, 'write the fact as a full sentence').max(FACT_MAX_CHARS) }).parse(req.body);
    const result = await learn(ctx, { workspaceId: ws.id, kind: 'team_fact', teamText: text, sourceAt: ctx.clock.now(), by: actor, deliberate: true });
    await syncMemoryChecks(ctx, ws.id);
    const actions = result.cards.map((c) => c.action);
    if (actions.some((a) => a !== 'known')) trackAudit(ctx, ws.id, actor, 'memory.remember');
    let message = 'Saved. The bot uses it from now on.';
    if (actions.length && actions.every((a) => a === 'known')) message = 'The bot already knew that.';
    else if (actions.includes('replaced')) message = 'Saved. It replaced an older fact that said otherwise.';
    else if (actions.includes('disputed')) message = 'Saved, but it disagrees with an older fact. Pick the right one in the inbox.';
    res.json({ message });
  }));

  r.patch('/w/:wsId/memories/:memoryId', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    const body = z
      .object({
        content: z.string().trim().min(3, 'write at least a few words').max(FACT_MAX_CHARS),
        // An empty question means none.
        question: z
          .string()
          .trim()
          .max(300)
          .nullable()
          .optional()
          .transform((q) => (q === '' ? null : q)),
        // When the editor opened the fact; a fact changed since then isn't overwritten.
        expectedUpdatedAt: z.iso.datetime().optional(),
      })
      .parse(req.body);
    const id = String(req.params.memoryId);
    const mem = await ctx.db.memory.findFirst({ where: { id, workspaceId: ws.id }, select: { status: true, updatedAt: true } });
    if (!mem || mem.status === 'deleted') throw new HttpError(404, 'This fact was deleted, so the change wasn’t saved. Teach it again if it’s still true.');
    if (body.expectedUpdatedAt && mem.updatedAt.getTime() !== new Date(body.expectedUpdatedAt).getTime()) {
      throw new HttpError(409, 'Someone changed this fact while you were editing. Your text is still here: reload the page to see theirs, then save again.');
    }
    await updateMemoryContent(ctx, ws.id, id, body.content, body.question);
    await syncMemoryChecks(ctx, ws.id);
    res.json({ ok: true });
  }));

  r.post('/w/:wsId/memories/:memoryId/restore', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const id = String(req.params.memoryId);
    const mem = await ctx.db.memory.findFirst({ where: { id, workspaceId: ws.id } });
    if (!mem) throw new HttpError(404, 'Memory not found');
    // Undo of a delete brings it back as it was; a replaced card is restored as the current one.
    if (mem.status === 'deleted') await undeleteMemory(ctx, ws.id, id);
    else await restoreMemory(ctx, ws.id, id);
    await syncMemoryChecks(ctx, ws.id);
    await ctx.db.auditEvent.create({ data: { workspaceId: ws.id, actor, action: 'memory.restored', refId: id } });
    res.json({ ok: true });
  }));

  /** "Still true" for a card whose review date passed, like the button on its inbox card. */
  r.post('/w/:wsId/memories/:memoryId/confirm', wrap(async (req, res) => {
    const { ws, actor } = await requireWorkspace(req);
    const id = String(req.params.memoryId);
    if (!(await confirmMemory(ctx, ws.id, id))) throw new HttpError(409, 'This fact is not waiting for a check');
    await syncMemoryChecks(ctx, ws.id);
    await ctx.db.auditEvent.create({ data: { workspaceId: ws.id, actor, action: 'memory.confirmed', refId: id } });
    res.json({ ok: true });
  }));

  r.delete('/w/:wsId/memories/:memoryId', wrap(async (req, res) => {
    const { ws } = await requireWorkspace(req);
    if (!(await deleteMemory(ctx, ws.id, String(req.params.memoryId)))) throw new HttpError(404, 'This fact was already deleted.');
    await syncMemoryChecks(ctx, ws.id);
    res.json({ ok: true });
  }));

  r.post('/w/:wsId/delete-all', wrap(async (req, res) => {
    const { ws, actor, user } = await requireWorkspace(req, 'admin');
    // The one step nobody can undo is the owner's. A workspace from before owners (none recorded) keeps the old rule: any admin.
    const owner = await ownerOf(ctx.db, ws.id);
    if (owner && owner !== user.userId) throw new HttpError(403, `Only the owner, ${(await ownerName(owner)) ?? 'who set this workspace up'}, can delete all data.`);
    const { confirm } = z.object({ confirm: z.string() }).parse(req.body);
    if (confirm.trim() !== ws.guildName.trim()) throw new HttpError(400, 'Type the server name exactly to confirm');
    await deleteAllWorkspaceData(ctx, ws.id, actor);
    res.json({ ok: true, workspace: await getWorkspace(ctx, ws.id) });
  }));

  billingRoutes(r, ctx, requireWorkspace);

  app.use('/api', r);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError || err instanceof BillingError) return res.status(err.status).json({ error: err.message });
    if (err instanceof z.ZodError) return res.status(400).json({ error: zodMessage(err), issues: err.issues });
    // Dodo refused a call: its status isn't the browser's fault, so it's logged and shown as Dodo's.
    if (err instanceof DodoError) {
      logger.warn({ err: err.message }, 'dodo error');
      return res.status(502).json({ error: 'Dodo Payments didn’t accept that change. Try again in a minute, or email us.' });
    }
    // express.json's own errors: a body that isn't JSON, or one too large.
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return res.status(status).json({ error: status === 413 ? 'That is too large to send.' : 'The request couldn’t be read. Reload the page and try again.' });
    }
    logger.error({ err: err instanceof Error ? err.stack : String(err) }, 'api error');
    res.status(500).json({ error: 'The server had a problem. Try again in a minute.' });
  });
  return app;
}
