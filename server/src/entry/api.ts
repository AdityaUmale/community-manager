import { createApp } from '../api/app';
import { createAuth } from '../api/auth';
import { hasManageServer } from '../adapters/discord/rest';
import { SLACK_HOSTS } from '../adapters/slack/api';
import { connectionStatus, startConnect } from '../adapters/trackers/composio';
import { env } from '../config/env';
import { gatewayAlive, redisClient, TELEGRAM_HEARTBEAT_KEY } from '../config/heartbeat';
import { logger } from '../config/logger';
import { track } from '../core/analytics';
import { alertSignUp } from '../core/operator';
import { productionContext } from './context';

const { ctx, discord, telegram } = productionContext('api');
const telegramBotUsername = telegram ? () => telegram.username() : undefined;
const auth = createAuth(ctx.db, {
  telegramBotUsername,
  onEvent: (e) => {
    if (e.event === 'user_signed_up') {
      track(ctx, 'user_signed_up', { userId: e.userId, key: e.userId, props: { method: e.method } });
      void alertSignUp(ctx, e.userId, e.method);
    }
    else track(ctx, 'user_signed_in', { userId: e.userId, key: e.sessionId });
  },
});
const slack =
  env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET && env.SLACK_SIGNING_SECRET
    ? { clientId: env.SLACK_CLIENT_ID, clientSecret: env.SLACK_CLIENT_SECRET, signingSecret: env.SLACK_SIGNING_SECRET, redirectUri: `${env.APP_URL}/api/slack/oauth/callback`, hosts: SLACK_HOSTS }
    : undefined;
// Slack tokens are stored encrypted; the development key is public.
if (slack && env.NODE_ENV === 'production' && !env.CREDENTIALS_KEY) throw new Error('Set CREDENTIALS_KEY before turning Slack on in production');

type UserGuild = { id: string; name: string; canManage: boolean };
const GUILDS_FRESH_MS = 10_000;
const guildCache = new Map<string, { at: number; guilds: UserGuild[] }>();
const guildRequests = new Map<string, Promise<UserGuild[]>>();

async function fetchUserGuilds(accessToken: string): Promise<UserGuild[]> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://discord.com/api/v10/users/@me/guilds', { headers: { authorization: `Bearer ${accessToken}` } });
    if (res.ok) {
      const guilds = (await res.json()) as { id: string; name: string; owner: boolean; permissions: string }[];
      return guilds.map((g) => ({ id: g.id, name: g.name, canManage: g.owner || hasManageServer(BigInt(g.permissions ?? '0')) }));
    }
    // This endpoint allows about one call per second per user; wait once if Discord says so.
    const retryAfter = Number(res.headers.get('retry-after'));
    if (res.status === 429 && attempt === 0 && retryAfter <= 5) {
      await new Promise((r) => setTimeout(r, Math.max(retryAfter, 0.5) * 1000));
      continue;
    }
    throw new Error(`Discord guild list failed (${res.status})`);
  }
}

/**
 * The signed-in user's guilds, from their Discord OAuth token (scope `guilds`).
 * Concurrent calls share one request, results are reused for a few seconds, and
 * a failed refresh falls back to the last good list instead of an empty one.
 */
async function userGuilds(discordUserId: string): Promise<UserGuild[]> {
  const cached = guildCache.get(discordUserId);
  if (cached && Date.now() - cached.at < GUILDS_FRESH_MS) return cached.guilds;
  const pending = guildRequests.get(discordUserId);
  if (pending) return pending;
  const request = (async () => {
    const account = await ctx.db.account.findFirst({ where: { providerId: 'discord', accountId: discordUserId } });
    if (!account?.accessToken) return [];
    try {
      const guilds = await fetchUserGuilds(account.accessToken);
      guildCache.set(discordUserId, { at: Date.now(), guilds });
      return guilds;
    } catch (err) {
      if (cached) return cached.guilds;
      throw err;
    }
  })().finally(() => guildRequests.delete(discordUserId));
  guildRequests.set(discordUserId, request);
  return request;
}

const redis = redisClient();
const health: Record<string, () => Promise<boolean>> = { redis: async () => (await redis.ping()) === 'PONG' };
if (discord) health.gateway = () => gatewayAlive(redis);
if (telegram) health.telegram = () => gatewayAlive(redis, TELEGRAM_HEARTBEAT_KEY);
const mailer = ctx.mailer;
const app = createApp({ ctx, auth, composio: { startConnect, connectionStatus }, userGuilds, health, telegramBotUsername, slack, mailer });
app.listen(env.API_PORT, () => logger.info({ port: env.API_PORT }, 'api listening'));

// Queued product events are sent before the process stops.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await ctx.analytics.shutdown();
    process.exit(0);
  });
}
