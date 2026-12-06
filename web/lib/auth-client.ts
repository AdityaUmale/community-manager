'use client';

import { createAuthClient } from 'better-auth/react';
import { resetAnalytics, track, withAttribution } from './analytics';

/** Better Auth lives in the API under /api/auth; the rewrite makes it same-origin. Created lazily in the browser. */
let client: ReturnType<typeof createAuthClient> | null = null;

function authClient() {
  client ??= createAuthClient();
  return client;
}

export type SocialProvider = 'google' | 'discord' | 'slack';

/**
 * Signs in and comes back to `callbackURL` (an invite link brings the person back to it). A failed
 * sign-in comes back to the same page with `?error=…`, which the page explains.
 */
export async function signInWith(provider: SocialProvider, callbackURL = '/') {
  // Better Auth reports a failure (the provider isn't set up, the server is down) in `error` instead of throwing.
  track('sign_in_started', { method: provider });
  // Where the visitor came from rides along on the way back, for the sign-up's attribution.
  const res = await authClient().signIn.social({ provider, callbackURL: withAttribution(callbackURL), errorCallbackURL: callbackURL });
  if (res?.error) throw new Error(signInStartError(res.error.status));
}

/**
 * Adds a sign-in method to the signed-in account: Google to sign in with it; Discord or Slack to
 * add the bot there, and so the bot treats your messages there as the team's.
 */
export async function linkSignIn(provider: SocialProvider, callbackURL = '/') {
  const res = await authClient().linkSocial({ provider, callbackURL, errorCallbackURL: callbackURL });
  if (res?.error) throw new Error(signInStartError(res.error.status));
}

/** Why a sign-in couldn't even start. */
function signInStartError(status: number | undefined): string {
  if (status === 404 || status === 400) return 'This sign-in isn’t available right now. Try another way to sign in.';
  if (status === 429) return 'Too many tries. Wait a minute, then try again.';
  return 'Signing in didn’t start. Check your connection and try again.';
}

/** What a sign-in error from Better Auth (`?error=` on the callback page) means for the person. */
export function signInErrorText(code: string): string {
  switch (code) {
    case 'account_not_linked':
      return 'An account with this email already exists, but it signed in another way. Sign in the way you did before, then add this sign-in from your home page.';
    case 'account_already_linked_to_different_user':
      return 'That account already belongs to another sign-in here. Sign out, sign in with it, and use that account instead.';
    case 'unable_to_link_account':
      return 'That account couldn’t be added. Check that its email is verified with the provider, then try again.';
    case "email_doesn't_match":
      return 'That account’s email doesn’t match. Sign in with the account you used before.';
    case 'access_denied':
      return 'Signing in was cancelled, so nothing was shared. Sign in again when you’re ready.';
    default:
      return 'Signing in didn’t work. Try again.';
  }
}

/** Signs out and goes to `then` (home by default; an invite page stays on itself). */
export async function signOut(then = '/') {
  await authClient().signOut();
  await resetAnalytics();
  window.location.href = then;
}

/**
 * Sign in with Telegram through the bot: the API returns a t.me link, a secret this tab keeps,
 * and a number the person taps in Telegram; `finish` trades the code and secret for a session.
 */
export async function startTelegramSignIn(): Promise<{ code: string; secret: string; matchCode: number; url: string }> {
  track('sign_in_started', { method: 'telegram' });
  const res = await fetch('/api/auth/telegram/start', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' });
  const body = (await res.json().catch(() => null)) as { code?: string; secret?: string; matchCode?: number; url?: string; error?: string } | null;
  if (!res.ok || !body?.code || !body.secret || !body.matchCode || !body.url) throw new Error(body?.error ?? 'Telegram sign-in is not available');
  return { code: body.code, secret: body.secret, matchCode: body.matchCode, url: body.url };
}

export async function finishTelegramSignIn(code: string, secret: string): Promise<'pending' | 'done' | 'expired'> {
  const res = await fetch('/api/auth/telegram/finish', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, secret }) });
  const body = (await res.json().catch(() => null)) as { status?: 'pending' | 'done' | 'expired' } | null;
  return body?.status ?? 'expired';
}
