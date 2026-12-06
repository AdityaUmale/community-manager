import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// The repo-root .env, found from source (tsx) or from the bundle in dist/. Production sets env through systemd instead.
const envFile = [process.env.ENV_FILE, path.resolve(import.meta.dirname, '../../../.env'), path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')].find(
  (p): p is string => Boolean(p) && fs.existsSync(p as string),
);
if (envFile) dotenv.config({ path: envFile, quiet: true });

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().default('postgresql://cm:cm_dev@localhost:5434/cm'),
  REDIS_URL: z.string().default('redis://localhost:6381'),
  APP_URL: z.string().default('http://localhost:4000'),
  API_URL: z.string().default('http://localhost:4001'),
  API_PORT: z.coerce.number().default(4001),
  DISCORD_APP_ID: z.string().optional(),
  DISCORD_BOT_TOKEN: z.string().optional(),
  DISCORD_CLIENT_SECRET: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  SLACK_SIGNING_SECRET: z.string().optional(),
  /** Sign in with Google: a Google Cloud OAuth client (Web application), redirect URI <APP_URL>/api/auth/callback/google. */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Invite emails over SMTP, e.g. smtps://user:app-password@smtp.gmail.com:465. Without it, admins copy invite links instead. */
  SMTP_URL: z.string().optional(),
  /** The sender of invite emails, e.g. "Folktender <you@example.com>". */
  EMAIL_FROM: z.string().optional(),
  /** Whoever runs this server: gets an email for each sign-up and a daily summary of setups that stalled (core/operator.ts). */
  OPERATOR_EMAIL: z.string().optional(),
  /** Encrypts stored platform tokens (Slack bot tokens). Any long random string; production refuses to start Slack without it. */
  CREDENTIALS_KEY: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  COMPOSIO_API_KEY: z.string().optional(),
  COMPOSIO_LINEAR_AUTH_CONFIG_ID: z.string().optional(),
  COMPOSIO_GITHUB_AUTH_CONFIG_ID: z.string().optional(),
  IMPORT_BUDGET_USD: z.coerce.number().default(3),
  /**
   * Haiku's first look before the memory referee (core/memory.ts `judge`). `shadow`: the referee
   * still decides every comparison and the log says what Haiku would have skipped. `on`: comparisons
   * Haiku settles skip the referee. `off`: the referee only.
   */
  MEMORY_GATE: z.enum(['on', 'shadow', 'off']).default('shadow'),
  SHIP_POLL_MINUTES: z.coerce.number().default(15),
  /** The team's chat with the bot in the approvals channel (core/teamChat.ts). `off` goes back to learning silently from what the team types there. */
  TEAM_CHAT: z.enum(['on', 'off']).default('on'),
  /** PostHog project key. Without it no product event is sent (dev, the simulator, tests and evals leave it unset). */
  POSTHOG_KEY: z.string().optional(),
  POSTHOG_HOST: z.string().default('https://eu.i.posthog.com'),
  /** Where the browser sends its events: PostHog directly, or `/ingest` once the web server proxies it (deploy/Caddyfile). */
  POSTHOG_WEB_HOST: z.string().optional(),
  /** For deleting a workspace's analytics data with its other data: PostHog's private API host, the project id and a personal API key with `person:write`. */
  POSTHOG_APP_HOST: z.string().default('https://eu.posthog.com'),
  POSTHOG_PROJECT_ID: z.string().optional(),
  POSTHOG_PERSONAL_API_KEY: z.string().optional(),
  /** Workspace ids, comma-separated, whose events are tagged `is_internal` (test and demo workspaces). */
  ANALYTICS_INTERNAL_WORKSPACES: z.string().default(''),
  /**
   * Paid plans (docs/billing-plan.md). `off` (dev, the simulator, tests, evals): every workspace is
   * live with no limits. `on`: the bot works only for a workspace with a trial or a paid plan.
   */
  BILLING: z.enum(['on', 'off']).default('off'),
  /** Dodo Payments: an API key (dodo_test_… or dodo_live_…), the webhook secret (whsec_…), and the mode they belong to. */
  DODO_API_KEY: z.string().optional(),
  DODO_WEBHOOK_SECRET: z.string().optional(),
  DODO_MODE: z.enum(['test', 'live']).default('test'),
  DODO_PRODUCT_TEAM_MONTH: z.string().optional(),
  DODO_PRODUCT_TEAM_YEAR: z.string().optional(),
  DODO_PRODUCT_GROWTH_MONTH: z.string().optional(),
  DODO_PRODUCT_GROWTH_YEAR: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
});

const parsed = schema.parse(Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, v === '' ? undefined : v])));

export const env = parsed;
export type Env = typeof parsed;

/** Throws a clear error when a key needed only by live paths is missing. */
export function requireEnv<K extends keyof Env>(name: K): NonNullable<Env[K]> {
  const value = env[name];
  if (value === undefined || value === null || value === '') throw new Error(`${String(name)} is required for this operation; set it in .env`);
  return value as NonNullable<Env[K]>;
}
