import { Events } from 'discord.js';
import { startGateway } from '../adapters/discord/gateway';
import { startPoller } from '../adapters/telegram/poller';
import { requireEnv } from '../config/env';
import { redisClient, startHeartbeat, TELEGRAM_HEARTBEAT_KEY } from '../config/heartbeat';
import { logger } from '../config/logger';
import { productionContext } from './context';

const { ctx, discord, telegram } = productionContext('bot');
if (!discord && !telegram) throw new Error('Set DISCORD_BOT_TOKEN and DISCORD_APP_ID, or TELEGRAM_BOT_TOKEN, in .env');
const redis = redisClient();
const stops: (() => Promise<unknown> | void)[] = [];

if (discord) {
  const client = await startGateway(ctx, discord, requireEnv('DISCORD_BOT_TOKEN'), requireEnv('DISCORD_APP_ID'));
  const heartbeat = startHeartbeat(redis, () => client.isReady());
  // login() resolves before the gateway is ready, so the first beat above is usually skipped.
  client.once(Events.ClientReady, heartbeat.beat);
  stops.push(heartbeat.stop, () => client.destroy());
}

if (telegram) {
  let polledAt = 0;
  const heartbeat = startHeartbeat(redis, () => Date.now() - polledAt < 90_000, TELEGRAM_HEARTBEAT_KEY);
  const poller = startPoller(ctx, telegram, { onPoll: () => (polledAt = Date.now()) });
  logger.info({ bot: await telegram.username().catch(() => 'unknown') }, 'telegram polling');
  stops.push(heartbeat.stop, poller.stop);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    logger.info('bot shutting down');
    for (const stop of stops) await stop();
    await ctx.analytics.shutdown();
    await ctx.db.$disconnect();
    process.exit(0);
  });
}
