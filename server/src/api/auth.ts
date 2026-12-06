import { randomBytes, timingSafeEqual } from 'node:crypto';
import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';
import { env } from '../config/env';
import type { Db } from '../config/db';
import { hashSecret, newCode, newMatchCode } from '../core/linking';

/** A sign-in is finished within minutes or not at all. */
const LOGIN_CODE_TTL_MS = 10 * 60_000;

/**
 * Sign in with Telegram through the bot, which works on any domain (the Login Widget needs one
 * registered in BotFather). The browser asks for a code, keeps a secret and shows a two-digit
 * number; the person opens `t.me/<bot>?start=<code>` and taps that number; the browser then
 * trades code and secret for a session. The number is the guard against a link forwarded by
 * someone else: tapping it blindly picks the wrong one a third of the time and burns the code,
 * and the message says plainly that it signs a browser in.
 */
function telegramSignIn(db: Db, botUsername: () => Promise<string>): BetterAuthPlugin {
  return {
    id: 'telegram-sign-in',
    endpoints: {
      telegramStart: createAuthEndpoint('/telegram/start', { method: 'POST' }, async (ctx) => {
        const username = await botUsername();
        if (!username) return ctx.json({ error: 'Telegram sign-in is not configured' }, { status: 503 });
        const code = newCode();
        const secret = randomBytes(24).toString('base64url');
        const matchCode = newMatchCode();
        await db.linkCode.create({ data: { id: code, kind: 'login', platform: 'telegram', secretHash: hashSecret(secret), matchCode, expiresAt: new Date(Date.now() + LOGIN_CODE_TTL_MS) } });
        return ctx.json({ code, secret, matchCode, url: `https://t.me/${username}?start=${code}` });
      }),
      telegramFinish: createAuthEndpoint('/telegram/finish', { method: 'POST', body: z.object({ code: z.string().max(64), secret: z.string().max(64) }) }, async (ctx) => {
        const row = await db.linkCode.findUnique({ where: { id: ctx.body.code } });
        const given = Buffer.from(hashSecret(ctx.body.secret));
        if (!row || row.kind !== 'login' || !row.secretHash || !timingSafeEqual(given, Buffer.from(row.secretHash))) return ctx.json({ status: 'expired' });
        if (row.usedAt || row.expiresAt <= new Date()) return ctx.json({ status: 'expired' });
        if (!row.confirmedAt || !row.platformUserId) return ctx.json({ status: 'pending' });
        const used = await db.linkCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
        if (used.count !== 1) return ctx.json({ status: 'expired' });

        const adapter = ctx.context.internalAdapter;
        const account = await db.account.findFirst({ where: { providerId: 'telegram', accountId: row.platformUserId } });
        let user = account ? await adapter.findUserById(account.userId) : null;
        if (!user) {
          // Telegram shares no email; the address only fills the required column and never receives mail.
          user = await adapter.createUser({ email: `${row.platformUserId}@telegram.invalid`, emailVerified: false, name: row.platformName ?? 'Telegram user' });
          await adapter.createAccount({ userId: user.id, providerId: 'telegram', accountId: row.platformUserId });
        }
        const session = await adapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        await db.linkCode.update({ where: { id: row.id }, data: { resultId: session.id } });
        return ctx.json({ status: 'done' });
      }),
    },
  };
}

/** Discord's default avatars live here: its logo on a color, not the person. */
const DISCORD_DEFAULT_AVATAR = '/embed/avatars/';

/** A person's picture, where Discord's default avatar counts as none. */
export function personalImage(image: string | null | undefined): string | null {
  return image && !image.includes(DISCORD_DEFAULT_AVATAR) ? image : null;
}

/** The `picture` in an OpenID token (Google, Slack). Better Auth got the token from the provider itself, so it isn't checked again. */
export function idTokenPicture(idToken: string | null | undefined): string | null {
  const payload = idToken?.split('.')[1];
  if (!payload) return null;
  try {
    const picture: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).picture;
    return typeof picture === 'string' && picture.startsWith('https://') ? picture : null;
  } catch {
    return null;
  }
}

/**
 * Better Auth inside the API process (A4). The web app reaches it through a
 * Next.js rewrite of /api/*, so the session cookie is first-party and the
 * Discord callback lands on the app's own origin. `baseURL` is therefore the
 * app origin, as in Graspnote's auth service.
 */
/** A sign-up or sign-in, for product analytics. `method` is the provider of a new account. */
export type AuthEvent = { event: 'user_signed_up'; userId: string; method: string } | { event: 'user_signed_in'; userId: string; sessionId: string };

export function createAuth(db: Db, opts: { telegramBotUsername?: () => Promise<string>; onEvent?: (e: AuthEvent) => void } = {}) {
  // The fallback is public, so sessions signed with it could be forged: production refuses to start without a real secret.
  if (env.NODE_ENV === 'production' && !env.BETTER_AUTH_SECRET) throw new Error('BETTER_AUTH_SECRET must be set in production');
  return betterAuth({
    baseURL: env.APP_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET ?? 'dev-only-secret-change-me-dev-only-secret',
    trustedOrigins: [env.APP_URL],
    database: prismaAdapter(db, { provider: 'postgresql' }),
    socialProviders: {
      discord: {
        clientId: env.DISCORD_APP_ID ?? 'missing',
        clientSecret: env.DISCORD_CLIENT_SECRET ?? 'missing',
        scope: ['identify', 'email', 'guilds'],
      },
      // Sign in with Slack (OpenID Connect) on the same Slack app that installs the bot.
      ...(env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET ? { slack: { clientId: env.SLACK_CLIENT_ID, clientSecret: env.SLACK_CLIENT_SECRET } } : {}),
      // Sign in with Google: the way in for teammates who aren't admins in the community. Only name, email and picture.
      ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, prompt: 'select_account' as const } } : {}),
    },
    databaseHooks: {
      account: {
        create: {
          after: async (account) => {
            // A person's first linked account is their sign-up; later ones are accounts added to it.
            if ((await db.account.count({ where: { userId: account.userId } })) === 1) opts.onEvent?.({ event: 'user_signed_up', userId: account.userId, method: account.providerId });
            await fillPicture(db, account);
          },
        },
        // Each sign-in stores a fresh token.
        update: { after: (account) => fillPicture(db, account) },
      },
      session: {
        create: {
          after: async (session) => {
            opts.onEvent?.({ event: 'user_signed_in', userId: session.userId, sessionId: session.id });
          },
        },
      },
    },
    plugins: [telegramSignIn(db, opts.telegramBotUsername ?? (async () => ''))],
    // Someone signed in with Telegram can add Discord or Google (and the reverse happens in Telegram and Slack setup). Telegram gives no email, so the addresses never match.
    // A new sign-in joins an existing account by email only when both sides verified that email (Better Auth's default), so a Discord
    // account made with someone else's unverified address can't take over their Google sign-in.
    account: { accountLinking: { enabled: true, allowDifferentEmails: true } },
    advanced: { cookiePrefix: 'cm' },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * A linked Google or Slack account gives a person with no picture (or only Discord's default) its
 * picture, without changing their name, as Better Auth's own option would.
 */
async function fillPicture(db: Db, account: { userId?: string; idToken?: string | null }): Promise<void> {
  const picture = idTokenPicture(account.idToken);
  if (!picture || !account.userId) return;
  await db.user.updateMany({ where: { id: account.userId, OR: [{ image: null }, { image: '' }, { image: { contains: DISCORD_DEFAULT_AVATAR } }] }, data: { image: picture } });
}
