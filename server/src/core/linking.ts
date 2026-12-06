import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { LinkCode } from '../generated/prisma/client';
import type { Ctx } from './context';

/**
 * One-time codes that tie a chat account to the dashboard (decision P10 and the Telegram setup
 * flow in docs/platforms-plan.md § 7). A code travels in a t.me deep link, so anyone could be sent
 * one: nothing happens until its owner taps, in their private chat with the bot, the number the
 * dashboard shows them (number matching, so a forwarded link can't be confirmed blindly), and a
 * group can only be added by the person who confirmed.
 *
 * - `login`: signs the browser that asked for the code in as that Telegram account.
 * - `group`: links the Telegram account to the signed-in dashboard user, then lets that person
 *   add the bot to a group they manage, as a new workspace or attached to `workspaceId`.
 * - `install`: the OAuth `state` of an "Add to Slack" install, for the dashboard user who started it
 *   (adapters/slack/install.ts).
 */

export const LINK_CODE_TTL_MS = 30 * 60_000;

export type LinkKind = 'login' | 'group' | 'install' | 'add';

export const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex');

/** Fits Telegram's /start payload: at most 64 characters of A-Z, a-z, 0-9, _ and -. */
export const newCode = () => randomBytes(18).toString('base64url');

/** The two-digit number the dashboard shows and the person picks in Telegram. */
export const newMatchCode = () => randomInt(10, 100);

/** The right number and two others, shuffled, as the buttons in Telegram. */
export function matchChoices(match: number): number[] {
  const others = new Set<number>();
  while (others.size < 2) {
    const n = randomInt(10, 100);
    if (n !== match) others.add(n);
  }
  const choices = [...others];
  choices.splice(randomInt(0, 3), 0, match);
  return choices;
}

export async function createLinkCode(ctx: Ctx, input: { kind: LinkKind; platform: string; userId?: string | null; workspaceId?: string | null; externalId?: string; secret?: string }): Promise<LinkCode> {
  return ctx.db.linkCode.create({
    data: {
      id: newCode(),
      kind: input.kind,
      platform: input.platform,
      userId: input.userId ?? null,
      workspaceId: input.workspaceId ?? null,
      externalId: input.externalId ?? null,
      secretHash: input.secret ? hashSecret(input.secret) : null,
      matchCode: newMatchCode(),
      expiresAt: new Date(ctx.clock.now().getTime() + LINK_CODE_TTL_MS),
    },
  });
}

/** A code that can still be used, or null. */
export async function liveLinkCode(ctx: Ctx, code: string, platform: string): Promise<LinkCode | null> {
  if (!/^[\w-]{10,64}$/.test(code)) return null;
  const row = await ctx.db.linkCode.findUnique({ where: { id: code } });
  if (!row || row.platform !== platform || row.usedAt || row.expiresAt <= ctx.clock.now()) return null;
  return row;
}

/**
 * The code's owner confirmed in their private chat by picking the number the dashboard shows.
 * A wrong pick burns the code. The first account to confirm keeps the code; another account
 * can't take it over. Returns false when the code is gone, taken or burned.
 */
export async function confirmLinkCode(ctx: Ctx, code: string, platform: string, platformUserId: string, platformName: string, picked: number): Promise<boolean> {
  const live = { id: code, platform, usedAt: null, expiresAt: { gt: ctx.clock.now() } };
  const res = await ctx.db.linkCode.updateMany({
    where: { ...live, matchCode: picked, OR: [{ platformUserId: null }, { platformUserId }] },
    data: { platformUserId, platformName, confirmedAt: ctx.clock.now() },
  });
  if (res.count === 1) return true;
  await ctx.db.linkCode.updateMany({ where: { ...live, confirmedAt: null }, data: { usedAt: ctx.clock.now() } });
  return false;
}

/** Marks a code used, once. Returns false when someone else used it first. */
export async function useLinkCode(ctx: Ctx, code: string, resultId: string): Promise<boolean> {
  const res = await ctx.db.linkCode.updateMany({ where: { id: code, usedAt: null }, data: { usedAt: ctx.clock.now(), resultId } });
  return res.count === 1;
}

/**
 * Links a chat account to a dashboard user, unless it is already linked to someone. Returns
 * the dashboard user the account belongs to afterwards. With `several`, a person may link more
 * than one account on the platform (Slack ids differ per Slack workspace).
 */
export async function linkAccount(ctx: Ctx, userId: string, providerId: string, accountId: string, opts: { several?: boolean } = {}): Promise<string> {
  const existing = await ctx.db.account.findFirst({ where: { providerId, accountId } });
  if (existing) return existing.userId;
  const mine = opts.several ? null : await ctx.db.account.findFirst({ where: { providerId, userId } });
  if (mine) return userId;
  await ctx.db.account.create({ data: { id: randomBytes(16).toString('hex'), providerId, accountId, userId } });
  return userId;
}
