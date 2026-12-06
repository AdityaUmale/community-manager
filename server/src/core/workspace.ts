import { brand } from '../config/brand';
import { limits } from '../config/limits';
import { logger } from '../config/logger';
import type { Community, Prisma, Workspace } from '../generated/prisma/client';
import type { MemberInfo } from '../ports';
import { dashboardUser, track, trackAudit, workspaceActor } from './analytics';
import { approvalCommunity, botIn, communityByExternal } from './community';
import type { CommunityType } from './communityTypes';
import type { Ctx } from './context';
import { cancelForDeletion, enforceCommunityLimit } from './billing';
import { useLinkCode } from './linking';
import { parseSettings, type WorkspaceSettings } from './settings';

export async function getWorkspace(ctx: Ctx, id: string): Promise<Workspace> {
  return ctx.db.workspace.findUniqueOrThrow({ where: { id } });
}

export function settingsOf(ws: Workspace): WorkspaceSettings {
  return parseSettings(ws.settings);
}

/** What the workspace's community is about, for prompts and the words members see. */
export async function communityTypeOf(ctx: Ctx, workspaceId: string): Promise<CommunityType> {
  return settingsOf(await getWorkspace(ctx, workspaceId)).communityType;
}

/** Read-modify-write of settings inside a row lock so concurrent patches don't clobber each other. */
export async function updateSettings(ctx: Ctx, workspaceId: string, patch: Partial<WorkspaceSettings>): Promise<WorkspaceSettings> {
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${workspaceId} FOR UPDATE`;
    const ws = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    const next = parseSettings({ ...(ws.settings as object), ...patch });
    await tx.workspace.update({ where: { id: workspaceId }, data: { settings: next as unknown as Prisma.InputJsonValue } });
    return next;
  });
}

export async function audit(ctx: Ctx, workspaceId: string, actor: string, action: string, refId?: string, data: Record<string, unknown> = {}): Promise<void> {
  await ctx.db.auditEvent.create({ data: { workspaceId, actor, action, refId: refId ?? null, data: data as Prisma.InputJsonValue, at: ctx.clock.now() } });
  trackAudit(ctx, workspaceId, actor, action, refId, data);
}

export interface JoinOptions {
  /** Attach the community to this workspace instead of creating one. */
  workspaceId?: string | null;
  /** Where its approval cards go when it is the workspace's approval community (a Telegram founder's private chat). */
  approvalChannelId?: string | null;
  meta?: Record<string, unknown>;
  /** The community's own token, encrypted (a Slack workspace's bot token). */
  credentials?: string;
}

export class CommunityTakenError extends Error {}

/**
 * Bot joined a community: create its workspace, attach it to an existing one, or restore it
 * inside the grace period. A community belongs to one workspace; attaching one that
 * another workspace holds throws `CommunityTakenError`.
 */
export async function onCommunityJoined(ctx: Ctx, platform: string, externalId: string, name: string, opts: JoinOptions = {}): Promise<Workspace> {
  const existing = await communityByExternal(ctx, platform, externalId);
  if (existing) {
    if (opts.workspaceId && existing.workspaceId !== opts.workspaceId) throw new CommunityTakenError('This community belongs to another workspace');
    const ws = await getWorkspace(ctx, existing.workspaceId);
    const meta = opts.meta ? ({ ...(existing.meta as object), ...opts.meta } as Prisma.InputJsonValue) : undefined;
    await ctx.db.community.update({
      where: { id: existing.id },
      data: {
        status: 'active',
        removedAt: null,
        name,
        ...(opts.approvalChannelId ? { approvalChannelId: opts.approvalChannelId } : {}),
        ...(meta ? { meta } : {}),
        ...(opts.credentials ? { credentials: opts.credentials } : {}),
      },
    });
    // Coming back past the plan's communities, it waits paused (core/billing.ts).
    await enforceCommunityLimit(ctx, ws.id);
    if (ws.status === 'removed') {
      // Discord drops the bot's per-server name and avatar when it leaves, so the stored ones are stale.
      const settings = parseSettings({ ...(ws.settings as object), botName: null, botAvatarUrl: null }) as unknown as Prisma.InputJsonValue;
      const restored = await ctx.db.workspace.update({ where: { id: ws.id }, data: { status: 'active', removedAt: null, guildName: name, settings } });
      await audit(ctx, ws.id, 'system', 'workspace.restored');
      return restored;
    }
    // A workspace named after this community follows its renames; one named at sign-up keeps its name.
    if (name && name !== existing.name && ws.guildName === existing.name) {
      return ctx.db.workspace.update({ where: { id: ws.id }, data: { guildName: name } });
    }
    return ws;
  }
  // A Discord invite can't say which workspace it's for, so an admin who adds a server from a workspace leaves a note first.
  const pending = opts.workspaceId ? null : await pendingAdd(ctx, platform, externalId);
  const attachId = opts.workspaceId ?? pending?.workspaceId;
  const attachTo = attachId ? await getWorkspace(ctx, attachId) : null;
  const ws =
    attachTo ??
    (await ctx.db.workspace.create({
      data: { platform, guildId: platform === 'discord' ? externalId : null, guildName: name, settings: parseSettings({}) as unknown as Prisma.InputJsonValue },
    }));
  const community = await ctx.db.community.create({
    data: { workspaceId: ws.id, platform, externalId, name, approvalChannelId: opts.approvalChannelId ?? null, meta: (opts.meta ?? {}) as Prisma.InputJsonValue, credentials: opts.credentials ?? null },
  });
  // A while later, the team is reminded if setup stalled (core/setup.ts).
  await ctx.queue.enqueue('setup.nudge', { communityId: community.id }, { delayMs: limits.setupNudgeDelayMs, jobId: `setup-nudge:${community.id}` });
  if (attachTo) {
    // A community past the plan's limit joins paused until the plan has room (core/billing.ts).
    await enforceCommunityLimit(ctx, ws.id);
    if (pending) await useLinkCode(ctx, pending.id, community.id);
    await audit(ctx, ws.id, 'system', 'community.attached', community.id, { platform });
    // A workspace made before any community (sign-up, then onboarding): its first community takes the approval cards.
    if (!attachTo.approvalCommunityId) return ctx.db.workspace.update({ where: { id: ws.id }, data: { approvalCommunityId: community.id } });
    return ws;
  }
  await ctx.db.productProfile.create({ data: { workspaceId: ws.id } });
  await audit(ctx, ws.id, 'system', 'workspace.created');
  track(ctx, 'workspace_created', { workspaceId: ws.id, key: ws.id, props: { community_type: settingsOf(ws).communityType } });
  track(ctx, 'community_connected', { workspaceId: ws.id, communityId: community.id, platform, key: community.id });
  return ctx.db.workspace.update({ where: { id: ws.id }, data: { approvalCommunityId: community.id } });
}

/**
 * A workspace for a product, made at sign-up before any community joins it (onboarding's first
 * step). Whoever makes it owns it. Its first Discord server, Telegram group or Slack workspace is
 * added afterwards and attaches to it (`pendingAdd`, or the link codes of Telegram and Slack).
 */
export async function createWorkspace(ctx: Ctx, input: { name: string; communityType: CommunityType; ownerUserId: string }): Promise<Workspace> {
  const settings = parseSettings({ communityType: input.communityType, communityTypeChosen: true }) as unknown as Prisma.InputJsonValue;
  const ws = await ctx.db.workspace.create({ data: { guildName: input.name, ownerUserId: input.ownerUserId, settings } });
  await ctx.db.productProfile.create({ data: { workspaceId: ws.id } });
  await ctx.db.workspaceMember.create({ data: { workspaceId: ws.id, userId: input.ownerUserId, role: 'admin', createdAt: ctx.clock.now() } });
  await audit(ctx, ws.id, `user:${input.ownerUserId}`, 'workspace.created');
  track(ctx, 'workspace_created', { workspaceId: ws.id, userId: input.ownerUserId, key: ws.id, props: { community_type: input.communityType } });
  return ws;
}

/** The latest unused request to add this community to a workspace that's still open, from `POST /w/:wsId/discord/add`. */
async function pendingAdd(ctx: Ctx, platform: string, externalId: string): Promise<{ id: string; workspaceId: string } | null> {
  const codes = await ctx.db.linkCode.findMany({ where: { kind: 'add', platform, externalId, usedAt: null, expiresAt: { gt: ctx.clock.now() } }, orderBy: { createdAt: 'desc' } });
  for (const { id, workspaceId } of codes) {
    const ws = workspaceId ? await ctx.db.workspace.findUnique({ where: { id: workspaceId }, select: { status: true } }) : null;
    if (workspaceId && ws?.status === 'active') return { id, workspaceId };
  }
  return null;
}

/**
 * The platform gave a community a new id (Telegram upgrades a group to a supergroup). Channel
 * settings move with it; stored messages keep their old ids.
 */
export async function changeCommunityId(ctx: Ctx, community: Community, externalId: string, moveChannel: (channelId: string) => string): Promise<void> {
  if (await communityByExternal(ctx, community.platform, externalId)) return;
  await ctx.db.community.update({ where: { id: community.id }, data: { externalId } });
  const settings = settingsOf(await getWorkspace(ctx, community.workspaceId));
  await updateSettings(ctx, community.workspaceId, { readChannelIds: settings.readChannelIds.map(moveChannel), answerChannelIds: settings.answerChannelIds.map(moveChannel) });
  await audit(ctx, community.workspaceId, 'system', 'community.moved', community.id);
}

/** Bot left a community. Its workspace is removed once no community is left. */
export async function onCommunityLeft(ctx: Ctx, platform: string, externalId: string): Promise<void> {
  const community = await communityByExternal(ctx, platform, externalId);
  if (!community || community.status === 'removed') return;
  await ctx.db.community.update({ where: { id: community.id }, data: { status: 'removed', removedAt: ctx.clock.now() } });
  track(ctx, 'community_removed', { workspaceId: community.workspaceId, communityId: community.id, platform });
  const ws = await getWorkspace(ctx, community.workspaceId);
  const others = await ctx.db.community.count({ where: { workspaceId: ws.id, status: { not: 'removed' } } });
  if (others > 0 || ws.status !== 'active') return;
  await ctx.db.workspace.update({ where: { id: ws.id }, data: { status: 'removed', removedAt: ctx.clock.now() } });
  await audit(ctx, ws.id, 'system', 'workspace.removed');
}

/** Creates the private approval channel once, in the workspace's approval community, and stores its id. */
export async function ensureApprovalChannel(ctx: Ctx, workspaceId: string): Promise<{ communityId: string; channelId: string }> {
  const community = await approvalCommunity(ctx, workspaceId);
  const platform = botIn(ctx, community);
  if (community.approvalChannelId) {
    const channel = await platform.getChannel(community.approvalChannelId);
    if (channel) return { communityId: community.id, channelId: community.approvalChannelId };
  }
  const channelId = await platform.createPrivateChannel(brand.approvalChannelName);
  await ctx.db.community.update({ where: { id: community.id }, data: { approvalChannelId: channelId } });
  return { communityId: community.id, channelId };
}

/** What the platform said about a member, briefly; team is worked out from the current settings each time. */
const memberCache = new Map<string, { at: number; member: MemberInfo | null }>();

/** What the platform says about a member of this community, cached briefly; null when they aren't one. */
export async function memberOf(ctx: Ctx, community: Community, userId: string): Promise<MemberInfo | null> {
  const key = `${community.id}:${userId}`;
  const now = ctx.clock.now().getTime();
  const hit = memberCache.get(key);
  if (hit && now - hit.at < limits.memberCacheMs) return hit.member;
  // "Not a member" is cached too: a person with several Slack accounts is checked with each on every request.
  const member = await botIn(ctx, community).getMember(userId);
  memberCache.set(key, { at: now, member });
  return member;
}

/**
 * Team = Manage Server, a Telegram admin, a Slack owner or admin, one of the configured team roles,
 * a person picked as team, or someone on the workspace's dashboard team list who linked this
 * chat account, in this community. Manager stays the platform's own rule.
 */
export async function memberRoles(ctx: Ctx, ws: Workspace, community: Community, userId: string): Promise<{ team: boolean; manager: boolean; present: boolean }> {
  const member = await memberOf(ctx, community, userId);
  if (!member) return { team: false, manager: false, present: false };
  const settings = settingsOf(ws);
  const team =
    member.canManageGuild ||
    Boolean(member.isTeam) ||
    member.roleIds.some((r) => settings.teamRoleIds.includes(r)) ||
    settings.teamUserIds.includes(userId) ||
    (await onDashboardTeam(ctx, ws.id, community.platform, userId));
  return { team, manager: member.canManageGuild, present: true };
}

/** Whether this chat account is linked to someone on the workspace's dashboard team list. Checked live, so taking someone off the list ends it at once. */
async function onDashboardTeam(ctx: Ctx, workspaceId: string, platform: string, chatUserId: string): Promise<boolean> {
  const linked = await ctx.db.account.count({ where: { providerId: platform, accountId: chatUserId, user: { memberships: { some: { workspaceId } } } } });
  return linked > 0;
}

export function clearMemberCache(): void {
  memberCache.clear();
}

/** One action that deletes every workspace-scoped row. The workspace row itself goes last. */
export async function deleteAllWorkspaceData(ctx: Ctx, workspaceId: string, actor: string, keepWorkspace = true): Promise<void> {
  await ctx.db.workspace.update({ where: { id: workspaceId }, data: { status: 'deleting' } });
  const where = { workspaceId };
  await ctx.db.$transaction([
    ctx.db.outboundMessage.deleteMany({ where }),
    ctx.db.approvalCard.deleteMany({ where }),
    ctx.db.shippedNotice.deleteMany({ where }),
    ctx.db.linkedIssue.deleteMany({ where }),
    ctx.db.trackerConnection.deleteMany({ where }),
    ctx.db.mergeSuggestion.deleteMany({ where }),
    ctx.db.feedbackReport.deleteMany({ where }),
    ctx.db.feedbackItem.deleteMany({ where }),
    ctx.db.escalation.deleteMany({ where }),
    ctx.db.answer.deleteMany({ where }),
    ctx.db.memory.deleteMany({ where }),
    ctx.db.communityMessage.deleteMany({ where }),
    ctx.db.chunk.deleteMany({ where }),
    ctx.db.document.deleteMany({ where }),
    ctx.db.source.deleteMany({ where }),
    ctx.db.mentionOptOut.deleteMany({ where }),
    ctx.db.teamChatTurn.deleteMany({ where }),
    ctx.db.llmUsage.deleteMany({ where }),
    ctx.db.productProfile.deleteMany({ where }),
    ctx.db.auditEvent.deleteMany({ where }),
    ctx.db.areaChannel.deleteMany({ where }),
    ctx.db.area.deleteMany({ where }),
    // The team list stays, so its people can set the workspace up again; links nobody used yet go.
    ctx.db.workspaceInvite.deleteMany({ where: { workspaceId, usedAt: null } }),
  ]);
  if (keepWorkspace) {
    await ctx.db.workspace.update({ where: { id: workspaceId }, data: { status: 'active', approvalChannelId: null, settings: parseSettings({}) as unknown as Prisma.InputJsonValue } });
    // Approval channels stay: a Discord one is reused (or made again if it's gone), and a Telegram founder's private chat can't be made again.
    await ctx.db.productProfile.create({ data: { workspaceId } });
    await audit(ctx, workspaceId, actor, 'workspace.data_deleted');
  } else {
    // The workspace is gone for good, so its plan ends now and nothing is charged again.
    await cancelForDeletion(ctx, workspaceId);
    await ctx.db.billingEvent.deleteMany({ where });
    await ctx.db.community.deleteMany({ where });
    await ctx.db.workspace.delete({ where: { id: workspaceId } });
  }
  // The request is recorded against the person who asked, never the workspace's own actor, whose events are deleted next.
  const requester = dashboardUser(actor);
  if (requester) track(ctx, 'workspace_data_deletion_requested', { userId: requester });
  // Not awaited: the person who asked shouldn't wait on PostHog.
  void ctx.analytics.forget([workspaceActor(workspaceId)]).catch((err: unknown) => logger.warn({ workspaceId, err: String(err) }, 'analytics deletion failed'));
  logger.info({ workspaceId, actor, keepWorkspace }, 'workspace data deleted');
}

/**
 * Daily job: purge workspaces removed for longer than the grace period, and communities removed
 * that long from a workspace that still has others. Returns the number of workspaces purged.
 */
export async function purgeRemovedWorkspaces(ctx: Ctx): Promise<number> {
  const cutoff = new Date(ctx.clock.now().getTime() - limits.removedGraceDays * 86_400_000);
  const stale = await ctx.db.workspace.findMany({ where: { status: 'removed', removedAt: { lt: cutoff } } });
  for (const ws of stale) await deleteAllWorkspaceData(ctx, ws.id, 'system', false);
  const gone = await ctx.db.community.findMany({ where: { status: 'removed', removedAt: { lt: cutoff }, workspaceId: { notIn: stale.map((w) => w.id) } } });
  for (const c of gone) await purgeCommunity(ctx, c);
  return stale.length;
}

/**
 * Deletes what one community left behind: its messages and what hangs off them, the bot's posts,
 * reports, notices and opt-outs. Docs, memories, feedback items and the other communities stay.
 */
export async function purgeCommunity(ctx: Ctx, community: Community): Promise<void> {
  const where = { workspaceId: community.workspaceId, communityId: community.id };
  const messageIds = (await ctx.db.communityMessage.findMany({ where, select: { id: true } })).map((m) => m.id);
  const items = await ctx.db.feedbackReport.findMany({ where, select: { feedbackItemId: true }, distinct: ['feedbackItemId'] });
  await ctx.db.$transaction([
    ctx.db.outboundMessage.deleteMany({ where }),
    ctx.db.areaChannel.deleteMany({ where }),
    ctx.db.shippedNotice.deleteMany({ where }),
    ctx.db.feedbackReport.deleteMany({ where }),
    ctx.db.mentionOptOut.deleteMany({ where }),
    ctx.db.teamChatTurn.deleteMany({ where }),
    ctx.db.escalation.deleteMany({ where: { workspaceId: community.workspaceId, messageId: { in: messageIds } } }),
    ctx.db.answer.deleteMany({ where: { workspaceId: community.workspaceId, messageId: { in: messageIds } } }),
    ctx.db.mergeSuggestion.deleteMany({ where: { workspaceId: community.workspaceId, messageId: { in: messageIds } } }),
    ctx.db.communityMessage.deleteMany({ where }),
  ]);
  for (const { feedbackItemId } of items) {
    const authors = await ctx.db.feedbackReport.findMany({ where: { feedbackItemId }, select: { authorId: true }, distinct: ['authorId'] });
    await ctx.db.feedbackItem.updateMany({ where: { id: feedbackItemId }, data: { reporterCount: authors.length } });
  }
  await ctx.db.community.delete({ where: { id: community.id } });
  await audit(ctx, community.workspaceId, 'system', 'community.purged', community.id, { platform: community.platform });
}
