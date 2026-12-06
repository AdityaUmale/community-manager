import { encryptCredential } from '../../config/credentials';
import { logger } from '../../config/logger';
import { communityByExternal, refreshAdmins } from '../../core/community';
import type { Ctx } from '../../core/context';
import { createLinkCode, linkAccount, liveLinkCode, useLinkCode } from '../../core/linking';
import { claimIfUnowned, membership } from '../../core/team';
import { audit, onCommunityJoined, purgeCommunity } from '../../core/workspace';
import { oauthAccess, SlackApi, type SlackHosts } from './api';
import { slackMeta } from './platform';

/**
 * "Add to Slack" (docs/platforms-plan.md § 7): the dashboard asks for an install link, Slack's
 * OAuth page sends the founder back with a code, and the callback stores the workspace's bot token
 * (encrypted), links the installer's Slack account to the dashboard user, and creates the
 * community, or attaches it to the workspace the founder started from.
 *
 * The OAuth `state` is a single-use LinkCode that names the dashboard user, so a callback only
 * completes in the browser of the person who started it.
 */

export const SLACK_BOT_SCOPES = [
  'channels:history',
  'channels:read',
  'channels:join',
  'groups:history',
  'groups:read',
  'groups:write',
  'chat:write',
  'reactions:write',
  'commands',
  'reactions:read',
  'users:read',
  'files:read',
  'team:read',
];

export interface SlackOAuthConfig {
  clientId: string;
  clientSecret: string;
  /** `<APP_URL>/api/slack/oauth/callback`, registered in the app's OAuth settings. */
  redirectUri: string;
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>;
  hosts: SlackHosts;
  /** `https://slack.com`, where the install page lives. */
  authorizeBase?: string;
}

/** An install link for one dashboard user, optionally attaching to their workspace. */
export async function startInstall(ctx: Ctx, cfg: SlackOAuthConfig, userId: string, workspaceId?: string): Promise<string> {
  const code = await createLinkCode(ctx, { kind: 'install', platform: 'slack', userId, workspaceId });
  const q = new URLSearchParams({ client_id: cfg.clientId, scope: SLACK_BOT_SCOPES.join(','), redirect_uri: cfg.redirectUri, state: code.id });
  return `${cfg.authorizeBase ?? 'https://slack.com'}/oauth/v2/authorize?${q}`;
}

/**
 * Why an install failed, as a code: the dashboard shows its own words for each (SLACK_ERRORS in
 * web/components/url-notices.tsx), so a link can't put other words on the page. The message is for the logs.
 */
export type InstallErrorCode = 'expired' | 'other_browser' | 'used' | 'enterprise' | 'other_account' | 'rejoin' | 'taken';

export class InstallError extends Error {
  constructor(
    public code: InstallErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Finishes an install. Throws InstallError with words the dashboard can show. */
export async function completeInstall(ctx: Ctx, cfg: SlackOAuthConfig, input: { code: string; state: string; userId: string }): Promise<{ workspaceId: string; communityId: string; attached: boolean; onTeam: boolean }> {
  const link = await liveLinkCode(ctx, input.state, 'slack');
  if (!link || link.kind !== 'install') throw new InstallError('expired', 'This install link has expired. Start again from the dashboard.');
  if (link.userId !== input.userId) throw new InstallError('other_browser', 'Finish the install in the browser you started it from.');
  // Used before the token is fetched, so a replayed callback can't install twice.
  if (!(await useLinkCode(ctx, link.id, 'pending'))) throw new InstallError('used', 'This install link was already used. Start again from the dashboard.');

  const access = await oauthAccess(cfg.fetchFn ?? fetch, cfg.hosts, { clientId: cfg.clientId, clientSecret: cfg.clientSecret, code: input.code, redirectUri: cfg.redirectUri });
  if (access.is_enterprise_install) throw new InstallError('enterprise', 'Installing on a whole Enterprise Grid organization isn’t supported. Install it on one workspace.');
  const api = new SlackApi(access.access_token, cfg.fetchFn ?? fetch, cfg.hosts);
  const auth = await api.authTest();
  const teamDomain = new URL(auth.url).hostname.split('.')[0];

  // The installer's Slack account must be theirs to link: one already linked to another sign-in would leave them locked out.
  const linked = await ctx.db.account.findFirst({ where: { providerId: 'slack', accountId: access.authed_user.id } });
  if (linked && linked.userId !== input.userId) throw new InstallError('other_account', 'This Slack account belongs to another dashboard sign-in. Sign in with Slack, then add the bot again.');

  let existing = await communityByExternal(ctx, 'slack', access.team.id);
  // Whoever installs manages the bot. Once the bot has been in this Slack workspace (removed in the last 7 days
  // included), only the person who added it or an owner or admin may install again, revive it or move it.
  const previousInstaller = existing ? slackMeta(existing.meta).installerId : undefined;
  if (previousInstaller && previousInstaller !== access.authed_user.id) {
    const installer = await api.userInfo(access.authed_user.id);
    if (!installer || !(installer.is_owner || installer.is_admin || installer.is_primary_owner)) {
      throw new InstallError('rejoin', 'The bot has been in this Slack workspace before. Ask an owner or admin, or the person who added it, to add it again.');
    }
  }
  // Added again from another workspace after it was removed from this one: it starts fresh where the founder asked.
  if (existing?.status === 'removed' && link.workspaceId && existing.workspaceId !== link.workspaceId) {
    await purgeCommunity(ctx, existing);
    existing = null;
  }
  if (existing && existing.status !== 'removed' && link.workspaceId && existing.workspaceId !== link.workspaceId) {
    throw new InstallError('taken', 'This Slack workspace is already connected to another workspace in the dashboard.');
  }
  // A reinstall keeps the workspace it had, so its knowledge and cards stay together.
  const ws = await onCommunityJoined(ctx, 'slack', access.team.id, access.team.name, {
    workspaceId: existing ? existing.workspaceId : link.workspaceId,
    credentials: encryptCredential(access.access_token),
    meta: { teamDomain, botUserId: access.bot_user_id, appId: access.app_id, installerId: (existing && previousInstaller) || access.authed_user.id },
  });
  const community = await communityByExternal(ctx, 'slack', access.team.id);
  if (!community) throw new Error('Slack install did not create a community');
  // Slack user ids differ per Slack workspace, so a founder can have several.
  await linkAccount(ctx, input.userId, 'slack', access.authed_user.id, { several: true });
  // Whoever sets a workspace up is its first admin; one that already has a team keeps it.
  const onTeam = Boolean((await claimIfUnowned(ctx, ws.id, input.userId)) ?? (await membership(ctx, ws.id, input.userId)));
  await ctx.db.linkCode.update({ where: { id: link.id }, data: { resultId: community.id, platformUserId: access.authed_user.id } });
  await refreshAdmins(ctx, community).catch((err) => logger.warn({ err: String(err), communityId: community.id }, 'slack admin refresh failed'));
  // Sends waited while the token was revoked; a reinstall lets them go.
  for (const row of await ctx.db.outboundMessage.findMany({ where: { workspaceId: ws.id, communityId: community.id, status: { in: ['pending', 'failed'] } }, select: { id: true } })) {
    await ctx.queue.enqueue('outbox.send', { outboundId: row.id });
  }
  await audit(ctx, ws.id, input.userId, 'slack.installed', community.id, { team: access.team.id });
  return { workspaceId: ws.id, communityId: community.id, attached: Boolean(link.workspaceId), onTeam };
}
