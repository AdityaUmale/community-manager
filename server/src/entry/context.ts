import { productionAnalytics, type AnalyticsSource } from '../adapters/analytics/posthog';
import { DodoBilling } from '../adapters/billing/dodo';
import { smtpMailer } from '../adapters/email/smtp';
import { DiscordRestPlatform } from '../adapters/discord/rest';
import { guildBinding, platformRegistry, type Binding } from '../adapters/platforms';
import { TelegramApi } from '../adapters/telegram/api';
import { telegramBinding } from '../adapters/telegram/platform';
import { slackBinding } from '../adapters/slack/platform';
import { OpenAiEmbedder } from '../adapters/embeddings/openai';
import { fetchPublicUrl } from '../adapters/ingest/urlSafety';
import { AnthropicLlm } from '../adapters/llm/anthropic';
import { DbUsageRecorder } from '../adapters/llm/usage';
import { BullJobQueue } from '../adapters/queue/bullmq';
import { composioTrackerFactory } from '../adapters/trackers/composio';
import { createDb } from '../config/db';
import { env, requireEnv } from '../config/env';
import type { Ctx } from '../core/context';
import { systemClock } from '../fakes/clock';

/**
 * Production wiring of every port. Discord and Telegram run only when their keys are set; Slack
 * workspaces bring their own tokens. One process can serve any mix.
 */
export function productionContext(source: AnalyticsSource): { ctx: Ctx; queue: BullJobQueue; discord: DiscordRestPlatform | null; telegram: TelegramApi | null } {
  const db = createDb();
  const discord = env.DISCORD_BOT_TOKEN && env.DISCORD_APP_ID ? new DiscordRestPlatform(env.DISCORD_BOT_TOKEN, env.DISCORD_APP_ID) : null;
  const telegram = env.TELEGRAM_BOT_TOKEN ? new TelegramApi(env.TELEGRAM_BOT_TOKEN) : null;
  const bindings: Record<string, Binding> = {};
  if (discord) bindings.discord = guildBinding(discord);
  if (telegram) bindings.telegram = telegramBinding(telegram);
  // Each Slack workspace carries its own token, so the binding needs no global client.
  bindings.slack = slackBinding();
  const queue = new BullJobQueue();
  const ctx: Ctx = {
    db,
    platforms: platformRegistry(bindings),
    trackers: composioTrackerFactory,
    llm: new AnthropicLlm(new DbUsageRecorder(db, systemClock)),
    embedder: new OpenAiEmbedder(),
    clock: systemClock,
    queue,
    fetch: (url, init) => fetchPublicUrl(url, init),
    analytics: productionAnalytics(source),
    billing: productionBilling(),
    mailer: env.SMTP_URL && env.EMAIL_FROM ? smtpMailer(env.SMTP_URL, env.EMAIL_FROM) : undefined,
  };
  return { ctx, queue, discord, telegram };
}

/** Dodo Payments when BILLING=on (docs/billing-plan.md). It refuses to start without its keys, so billing can't be half on. */
function productionBilling(): DodoBilling | undefined {
  if (env.BILLING !== 'on') return undefined;
  return new DodoBilling({
    apiKey: requireEnv('DODO_API_KEY'),
    webhookSecret: requireEnv('DODO_WEBHOOK_SECRET'),
    mode: env.DODO_MODE,
    products: {
      team: { month: env.DODO_PRODUCT_TEAM_MONTH, year: env.DODO_PRODUCT_TEAM_YEAR },
      growth: { month: env.DODO_PRODUCT_GROWTH_MONTH, year: env.DODO_PRODUCT_GROWTH_YEAR },
    },
  });
}
