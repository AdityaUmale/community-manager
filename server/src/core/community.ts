import type { Community, Prisma } from '../generated/prisma/client';
import type { CommunityPlatform } from '../ports';
import type { Ctx } from './context';

/**
 * A community is one place a workspace talks: a Discord server, a Telegram group or a Slack workspace. Rows that point at a place
 * in a chat (messages, outbound posts, reports, notices) carry its id, and every platform call
 * goes through the bot bound to it.
 */

export async function getCommunity(ctx: Ctx, id: string): Promise<Community> {
  return ctx.db.community.findUniqueOrThrow({ where: { id } });
}

export async function communityByExternal(ctx: Ctx, platform: string, externalId: string): Promise<Community | null> {
  return ctx.db.community.findUnique({ where: { platform_externalId: { platform, externalId } } });
}

/** The community's icon (a Discord server's), or null when it has none or the platform gives none. */
export function communityIcon(community: Pick<Community, 'meta'>): string | null {
  const icon = (community.meta as { iconUrl?: unknown } | null)?.iconUrl;
  return typeof icon === 'string' ? icon : null;
}

/** The bot in this community. */
export function botIn(ctx: Ctx, community: Community): CommunityPlatform {
  return ctx.platforms.for(community);
}

/** The community with this id and the bot in it. */
export async function platformOf(ctx: Ctx, communityId: string): Promise<{ community: Community; platform: CommunityPlatform }> {
  const community = await getCommunity(ctx, communityId);
  return { community, platform: botIn(ctx, community) };
}

/** The community's platform, for a product event. Null when it can't be read: analytics never fails the work it describes. */
export async function platformName(ctx: Ctx, communityId: string): Promise<string | null> {
  return ctx.db.community.findUnique({ where: { id: communityId }, select: { platform: true } }).then((c) => c?.platform ?? null, () => null);
}

/** A platform's name in text people read. */
export function platformLabel(platform: string): string {
  return ({ discord: 'Discord', telegram: 'Telegram', slack: 'Slack' } as Record<string, string>)[platform] ?? platform;
}

/** Who may act on cards and change settings, in words, per platform. */
export function managerRule(platform: string): string {
  switch (platform) {
    case 'telegram':
      return "Only the group's owner, or an admin who can add admins, can do this.";
    case 'slack':
      return 'Only an owner or admin of this Slack workspace, or the person who added the bot, can do this.';
    default:
      return 'Only members with Manage Server can do this.';
  }
}

/** Merges fields into a community's platform details. */
export async function updateCommunityMeta(ctx: Ctx, communityId: string, patch: Record<string, unknown>): Promise<Community> {
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Community" WHERE id = ${communityId} FOR UPDATE`;
    const c = await tx.community.findUniqueOrThrow({ where: { id: communityId } });
    const meta = { ...(c.meta && typeof c.meta === 'object' ? (c.meta as object) : {}), ...patch } as Prisma.InputJsonValue;
    return tx.community.update({ where: { id: communityId }, data: { meta } });
  });
}

/**
 * Stores who manages a community, for platforms with no "my groups" API: the dashboard lists a
 * person's Telegram groups from this. Access itself is always checked live.
 */
export async function refreshAdmins(ctx: Ctx, community: Community): Promise<void> {
  const platform = botIn(ctx, community);
  if (!platform.listAdmins) return;
  const admins = await platform.listAdmins();
  await updateCommunityMeta(ctx, community.id, { adminIds: admins.filter((a) => a.canManageGuild).map((a) => a.userId), adminsAt: ctx.clock.now().toISOString() });
}

/**
 * The community whose private channel gets the workspace's approval cards. When the bot left it
 * and another community remains, cards go to the oldest one still active.
 */
export async function approvalCommunity(ctx: Ctx, workspaceId: string): Promise<Community> {
  const ws = await ctx.db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { approvalCommunityId: true } });
  if (ws.approvalCommunityId) {
    const c = await ctx.db.community.findUnique({ where: { id: ws.approvalCommunityId } });
    if (c?.status === 'active') return c;
  }
  return primaryCommunity(ctx, workspaceId);
}

/** The workspace's oldest community the bot is still in, or its oldest when it's in none. */
export async function primaryCommunity(ctx: Ctx, workspaceId: string): Promise<Community> {
  const active = await ctx.db.community.findFirst({ where: { workspaceId, status: 'active' }, orderBy: { createdAt: 'asc' } });
  return active ?? ctx.db.community.findFirstOrThrow({ where: { workspaceId }, orderBy: { createdAt: 'asc' } });
}

/** The workspace's communities the bot is still in, oldest first. */
export async function activeCommunities(ctx: Ctx, workspaceId: string): Promise<Community[]> {
  return ctx.db.community.findMany({ where: { workspaceId, status: 'active' }, orderBy: { createdAt: 'asc' } });
}
