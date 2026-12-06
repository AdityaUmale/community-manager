'use client';

import { useSearchParams } from 'next/navigation';
import { SignInError } from './sign-in';
import { ErrorMessage, Notice } from './states';

/**
 * Messages that come back in the home page's address after a round trip: a sign-in error, a Slack
 * install that failed, all data deleted. Each is a code with fixed words here, so a link someone
 * makes can't put their own text in the app's notices. Needs a Suspense boundary (it reads the URL).
 */
export function UrlNotices() {
  return (
    <>
      <DeletedNotice />
      <SlackError />
      <SignInError />
    </>
  );
}

function DeletedNotice() {
  return useSearchParams().has('deleted') ? <Notice>All the workspace&apos;s data was deleted. The bot is still in its Discord server, Telegram group or Slack workspace: remove it there, or set it up again.</Notice> : null;
}

/** Codes from GET /api/slack/oauth/callback (server/src/api/app.ts) and InstallError (adapters/slack/install.ts). */
const SLACK_ERRORS: Record<string, string> = {
  not_configured: 'Slack isn’t set up on this server.',
  cancelled: 'The install was cancelled.',
  refused: 'Slack refused the install.',
  signed_out: 'Sign in to the dashboard, then add the bot again.',
  expired: 'This install link has expired. Start again from the dashboard.',
  other_browser: 'Finish the install in the browser you started it from.',
  used: 'This install link was already used. Start again from the dashboard.',
  enterprise: 'Installing on a whole Enterprise Grid organization isn’t supported. Install it on one workspace.',
  other_account: 'This Slack account belongs to another dashboard sign-in. Sign in with Slack, then add the bot again.',
  rejoin: 'The bot has been in this Slack workspace before. Ask an owner or admin, or the person who added it, to add it again.',
  taken: 'This Slack workspace is already connected to another workspace in the dashboard.',
};

function SlackError() {
  const code = useSearchParams().get('slack_error');
  if (!code) return null;
  return <ErrorMessage>Slack: {Object.hasOwn(SLACK_ERRORS, code) ? SLACK_ERRORS[code] : 'The install failed. Try again.'}</ErrorMessage>;
}
