import { randomBytes } from 'node:crypto';
import type { MemberRole, Prisma, WorkspaceInvite, WorkspaceMember } from '../generated/prisma/client';
import { brand } from '../config/brand';
import type { Ctx } from './context';
import { quote } from './cards';
import { hashSecret } from './linking';
import { audit } from './workspace';

/**
 * The dashboard's team list. Only people on a workspace's list can
 * open it. Admins change the setup and invite people; members do the daily work. Chat
 * permissions (Manage Server, a Slack or Telegram admin) don't grant access, with one exception:
 * while a workspace has nobody on its list, the person who set it up, or the first manager of
 * one of its communities to open it, becomes its admin.
 */

/** Invite links work once, for a week. */
export const INVITE_TTL_MS = 7 * 86_400_000;

/** Invite emails a workspace may send in a day, so nobody can use the product to send mass email. */
export const INVITE_EMAILS_PER_DAY = 20;

/** How a dashboard user is recorded as the actor of what they do there: card decisions, audit events, facts they add. */
export const dashboardActor = (userId: string) => `user:${userId}`;

/** The dashboard user behind an actor from `dashboardActor`; null for a chat user or the system. */
export function dashboardUserId(actor: string | null): string | null {
  return actor?.startsWith('user:') ? actor.slice('user:'.length) : null;
}

/**
 * A person's name as shown to their team, on the dashboard and on cards. Direction controls can
 * make "resU tseT" read as "Admin Test user", so they're dropped; an empty result is "Someone".
 */
export function shownName(name: string): string {
  return name.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C]/g, '').trim() || 'Someone';
}

export function membership(ctx: Ctx, workspaceId: string, userId: string): Promise<WorkspaceMember | null> {
  return ctx.db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
}

/**
 * Changes to one workspace's team list wait for each other until the transaction ends, so a check
 * ("nobody is on it yet", "another admin is left") still holds when the change is written.
 */
async function lockTeam(tx: Prisma.TransactionClient, workspaceId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`team:${workspaceId}`}))`;
}

/**
 * Makes this person the admin of a workspace nobody is on yet. Returns their membership, which may
 * be one a request of theirs made a moment ago (a page load sends several at once), or null when
 * someone else is on the team.
 */
export async function claimIfUnowned(ctx: Ctx, workspaceId: string, userId: string): Promise<WorkspaceMember | null> {
  const claim = await ctx.db.$transaction(async (tx) => {
    await lockTeam(tx, workspaceId);
    if (await tx.workspaceMember.count({ where: { workspaceId } })) {
      return { member: await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } }), created: false };
    }
    // The person who sets a workspace up owns it.
    await tx.workspace.update({ where: { id: workspaceId }, data: { ownerUserId: userId } });
    return { member: await tx.workspaceMember.create({ data: { workspaceId, userId, role: 'admin', createdAt: ctx.clock.now() } }), created: true };
  });
  if (claim.created) await audit(ctx, workspaceId, dashboardActor(userId), 'member.claimed');
  return claim.member;
}


/** `email` records where the link is being emailed; the link itself works for whoever opens it. */
export async function createInvite(ctx: Ctx, workspaceId: string, role: MemberRole, byUserId: string, email: string | null = null): Promise<{ token: string; invite: WorkspaceInvite }> {
  const token = randomBytes(24).toString('base64url');
  const now = ctx.clock.now();
  const invite = await ctx.db.workspaceInvite.create({
    data: { workspaceId, tokenHash: hashSecret(token), role, createdBy: byUserId, email, createdAt: now, expiresAt: new Date(now.getTime() + INVITE_TTL_MS) },
  });
  await audit(ctx, workspaceId, dashboardActor(byUserId), 'member.invited', invite.id, { role });
  return { token, invite };
}

/**
 * Takes one of the day's invite emails before sending, or returns false when they're used up. The
 * count and the record are made under a lock, so requests sent at once can't all pass the check.
 * Counted from the audit log, so turning a link off or a failed send doesn't free one up.
 */
export async function reserveInviteEmail(ctx: Ctx, workspaceId: string, actor: string, inviteId: string): Promise<boolean> {
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`invite-email:${workspaceId}`}))`;
    const sent = await tx.auditEvent.count({ where: { workspaceId, action: 'invite.emailed', at: { gt: new Date(ctx.clock.now().getTime() - 86_400_000) } } });
    if (sent >= INVITE_EMAILS_PER_DAY) return false;
    await tx.auditEvent.create({ data: { workspaceId, actor, action: 'invite.emailed', refId: inviteId, data: {}, at: ctx.clock.now() } });
    return true;
  });
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The invite email. Names are people's own text: one line each, cut short, and escaped in the HTML. */
export function inviteEmail(input: { inviter: string; workspaceName: string; role: MemberRole; url: string; signInWays?: string }): { subject: string; text: string; html: string } {
  const inviter = quote(input.inviter, 60) || 'A teammate';
  const workspace = quote(input.workspaceName, 80) || 'a workspace';
  const role = input.role === 'admin' ? 'an admin' : 'a member';
  const fine = `The link works once, for 7 days.${input.signInWays ? ` You can sign in with ${input.signInWays}.` : ''}`;
  const ignore = "If you weren't expecting this, you can ignore this email.";
  return {
    subject: `${inviter} invited you to ${workspace} on ${brand.productName}`,
    text: [`${inviter} invited you to join the ${workspace} team on ${brand.productName} as ${role}.`, '', `Join: ${input.url}`, '', fine, ignore].join('\n'),
    html: [
      `<p>${escapeHtml(inviter)} invited you to join the <strong>${escapeHtml(workspace)}</strong> team on ${escapeHtml(brand.productName)} as ${role}.</p>`,
      `<p><a href="${escapeHtml(input.url)}">Join ${escapeHtml(workspace)}</a></p>`,
      `<p>${fine}</p>`,
      `<p>${ignore}</p>`,
    ].join('\n'),
  };
}

export type InviteState = 'valid' | 'used' | 'expired';

export function inviteState(ctx: Ctx, invite: WorkspaceInvite): InviteState {
  if (invite.usedAt) return 'used';
  return invite.expiresAt <= ctx.clock.now() ? 'expired' : 'valid';
}

/** The invite behind a link, with its workspace; null when there's none, or its workspace was removed or is being deleted. */
export async function findInvite(ctx: Ctx, token: string) {
  const invite = await ctx.db.workspaceInvite.findUnique({ where: { tokenHash: hashSecret(token) }, include: { workspace: true } });
  return invite && invite.workspace.status === 'active' ? invite : null;
}

export type AcceptResult = { ok: true; workspaceId: string } | { ok: false; reason: 'not_found' | 'used' | 'expired' };

/** Adds the signed-in person to the invite's workspace and uses the invite up. Someone already on the team keeps their role and the invite. */
export async function acceptInvite(ctx: Ctx, token: string, userId: string): Promise<AcceptResult> {
  const invite = await findInvite(ctx, token);
  if (!invite) return { ok: false, reason: 'not_found' };
  if (await membership(ctx, invite.workspaceId, userId)) return { ok: true, workspaceId: invite.workspaceId };
  const state = inviteState(ctx, invite);
  if (state !== 'valid') return { ok: false, reason: state };
  const now = ctx.clock.now();
  const joined = await ctx.db.$transaction(async (tx) => {
    const used = await tx.workspaceInvite.updateMany({ where: { id: invite.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now, usedBy: userId } });
    if (used.count !== 1) return false;
    await tx.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: invite.workspaceId, userId } },
      create: { workspaceId: invite.workspaceId, userId, role: invite.role, invitedBy: invite.createdBy, createdAt: now },
      update: {},
    });
    return true;
  });
  if (!joined) {
    // Two tabs of the same person can race for one link; the one that lost still finds them on the team.
    if (await membership(ctx, invite.workspaceId, userId)) return { ok: true, workspaceId: invite.workspaceId };
    // An admin turned the link off while it was being accepted.
    if (!(await ctx.db.workspaceInvite.count({ where: { id: invite.id } }))) return { ok: false, reason: 'not_found' };
    return { ok: false, reason: 'used' };
  }
  await audit(ctx, invite.workspaceId, dashboardActor(userId), 'member.joined', invite.id, { role: invite.role });
  return { ok: true, workspaceId: invite.workspaceId };
}

export type TeamChange = 'ok' | 'not_found' | 'last_admin' | 'owner';

/**
 * Changes someone's role, or takes them off the team (`role` null). A workspace always keeps an
 * admin: the check and the change hold the team's lock, so two admins demoting each other at once
 * can't both succeed. The owner's role can't change and they can't be removed, by anyone: to step
 * down or leave, they make another admin the owner first (`transferOwnership`).
 */
export async function changeMember(ctx: Ctx, workspaceId: string, userId: string, role: MemberRole | null, byUserId: string): Promise<TeamChange> {
  const result = await ctx.db.$transaction(async (tx): Promise<TeamChange> => {
    await lockTeam(tx, workspaceId);
    const member = await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
    if (!member) return 'not_found';
    const ws = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { ownerUserId: true } });
    if (ws.ownerUserId === userId && role !== 'admin') return 'owner';
    if (member.role === 'admin' && role !== 'admin') {
      const admins = await tx.workspaceMember.count({ where: { workspaceId, role: 'admin' } });
      if (admins <= 1) return 'last_admin';
    }
    if (role) await tx.workspaceMember.update({ where: { id: member.id }, data: { role } });
    else await tx.workspaceMember.delete({ where: { id: member.id } });
    if (role !== 'admin') {
      // What they started as an admin stops working: invite links, and setup links that would attach a Telegram group or Slack workspace.
      await tx.workspaceInvite.deleteMany({ where: { workspaceId, createdBy: userId, usedAt: null } });
      await tx.linkCode.deleteMany({ where: { workspaceId, userId, usedAt: null } });
    }
    return 'ok';
  });
  if (result === 'ok') await audit(ctx, workspaceId, dashboardActor(byUserId), role ? 'member.role_changed' : 'member.removed', userId, role ? { role } : {});
  return result;
}

/**
 * The workspace's owner, while they're still on its team. Null for a workspace from before owners,
 * or one whose owner's account was deleted: then any admin may do the owner's part.
 */
export async function ownerOf(db: Prisma.TransactionClient | Ctx['db'], workspaceId: string): Promise<string | null> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { ownerUserId: true } });
  if (!ws?.ownerUserId) return null;
  const member = await db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: ws.ownerUserId } }, select: { id: true } });
  return member ? ws.ownerUserId : null;
}

export type OwnerChange = 'ok' | 'not_owner' | 'not_admin';

/** The owner makes another admin the owner. They stay an admin, and the new owner can then change their role. */
export async function transferOwnership(ctx: Ctx, workspaceId: string, toUserId: string, byUserId: string): Promise<OwnerChange> {
  const result = await ctx.db.$transaction(async (tx): Promise<OwnerChange> => {
    await lockTeam(tx, workspaceId);
    const owner = await ownerOf(tx, workspaceId);
    const by = await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: byUserId } } });
    // Without an owner on the team, any admin can name one.
    if (owner ? owner !== byUserId : by?.role !== 'admin') return 'not_owner';
    const to = await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: toUserId } } });
    if (to?.role !== 'admin') return 'not_admin';
    await tx.workspace.update({ where: { id: workspaceId }, data: { ownerUserId: toUserId } });
    return 'ok';
  });
  if (result === 'ok') await audit(ctx, workspaceId, dashboardActor(byUserId), 'owner.transferred', toUserId);
  return result;
}

/** How a card's "By" line names whoever acted: a chat mention, or a dashboard user's name. */
export async function actorText(ctx: Ctx, by: string): Promise<string> {
  const userId = dashboardUserId(by);
  if (!userId) return `<@${by}>`;
  const user = await ctx.db.user.findUnique({ where: { id: userId }, select: { name: true } });
  // A name is the person's own text: no direction tricks, mention or markdown characters.
  const name = user ? quote(shownName(user.name).replace(/[<>@*_`~|[\]]/g, ''), 80) : '';
  return name || 'the team';
}
