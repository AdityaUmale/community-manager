import { brand } from '../config/brand';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { Ctx } from './context';
import { setupLeft, setupUrl, type SetupStep } from './setup';

/**
 * Emails to the person who runs this server (`OPERATOR_EMAIL`) about new accounts, so a sign-up
 * that stalls is noticed the same day. Off without the address or without SMTP. These are about
 * dashboard users only: never a community member, never anything written in a community.
 */

const DAY_MS = 24 * 3_600_000;

const STEP_NAMES: Record<SetupStep, string> = { channels: 'answer channels', docs: 'docs', plan: 'plan' };

const internalWorkspaces = (): Set<string> => new Set(env.ANALYTICS_INTERNAL_WORKSPACES.split(',').map((id) => id.trim()).filter(Boolean));

async function send(ctx: Ctx, subject: string, text: string): Promise<boolean> {
  if (!ctx.mailer || !env.OPERATOR_EMAIL) return false;
  const html = text
    .split('\n\n')
    .map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>').replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</p>`)
    .join('');
  try {
    await ctx.mailer.send({ to: env.OPERATOR_EMAIL, subject, text, html });
    return true;
  } catch (err) {
    logger.warn({ err: String(err) }, 'operator email failed');
    return false;
  }
}

/** A Telegram sign-in has only a placeholder address. */
const shownEmail = (email: string): string => (email.endsWith('.invalid') ? 'no email (signed in with Telegram)' : email);

/** Right after a sign-up. Never throws: the sign-up mustn't wait on, or fail with, an email. */
export async function alertSignUp(ctx: Ctx, userId: string, method: string): Promise<void> {
  try {
    const user = await ctx.db.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
    if (!user || user.email === env.OPERATOR_EMAIL) return;
    await send(ctx, `New ${brand.productName} sign-up: ${user.name}`, `${user.name} just signed up with ${method}.\n\n${shownEmail(user.email)}\n\nTomorrow's summary says how far their setup got.`);
  } catch (err) {
    logger.warn({ err: String(err) }, 'sign-up alert failed');
  }
}

/** One line per account: who, and where each of their workspaces stands. */
async function accountLine(ctx: Ctx, user: { id: string; name: string; email: string }, skip: Set<string>): Promise<{ line: string; finished: boolean } | null> {
  const memberships = await ctx.db.workspaceMember.findMany({ where: { userId: user.id, workspace: { status: 'active' } }, include: { workspace: { select: { id: true, guildName: true } } }, orderBy: { createdAt: 'asc' } });
  const own = memberships.filter((m) => !skip.has(m.workspaceId));
  if (memberships.length > 0 && own.length === 0) return null;
  const who = `${user.name} (${shownEmail(user.email)})`;
  if (own.length === 0) return { line: `${who}\n  No workspace yet.`, finished: false };
  const states: string[] = [];
  let finished = true;
  for (const m of own) {
    const platforms = (await ctx.db.community.findMany({ where: { workspaceId: m.workspaceId, status: 'active' }, select: { platform: true } })).map((c) => c.platform);
    const left = platforms.length === 0 ? null : await setupLeft(ctx, m.workspaceId);
    if (left && left.length === 0) {
      states.push(`  ${m.workspace.guildName} (${platforms.join(', ')}): set up.`);
      continue;
    }
    finished = false;
    const missing = left ? left.map((step) => STEP_NAMES[step]).join(', ') : 'a community';
    states.push(`  ${m.workspace.guildName}${platforms.length ? ` (${platforms.join(', ')})` : ''}: still needs ${missing}. ${setupUrl(m.workspaceId)}`);
  }
  return { line: `${who}\n${states.join('\n')}`, finished };
}

/**
 * Daily: yesterday's sign-ups and how far each got, then the ones from the day before that still
 * haven't finished. Nothing is sent on a day with neither. Returns the accounts listed.
 */
export async function sendOperatorDigest(ctx: Ctx): Promise<number> {
  if (!ctx.mailer || !env.OPERATOR_EMAIL) return 0;
  const now = ctx.clock.now().getTime();
  const skip = internalWorkspaces();
  const between = (from: number, to: number) => ctx.db.user.findMany({ where: { createdAt: { gte: new Date(from), lt: new Date(to) }, email: { not: env.OPERATOR_EMAIL } }, select: { id: true, name: true, email: true }, orderBy: { createdAt: 'asc' } });
  const fresh: string[] = [];
  for (const user of await between(now - DAY_MS, now)) {
    const account = await accountLine(ctx, user, skip);
    if (account) fresh.push(account.line);
  }
  const stalled: string[] = [];
  for (const user of await between(now - 2 * DAY_MS, now - DAY_MS)) {
    const account = await accountLine(ctx, user, skip);
    if (account && !account.finished) stalled.push(account.line);
  }
  if (fresh.length === 0 && stalled.length === 0) return 0;
  const parts: string[] = [];
  if (fresh.length) parts.push(`Signed up in the last day (${fresh.length}):`, ...fresh);
  if (stalled.length) parts.push(`Signed up the day before and still not set up (${stalled.length}):`, ...stalled);
  const subject = `${brand.productName}: ${fresh.length} new sign-up${fresh.length === 1 ? '' : 's'}${stalled.length ? `, ${stalled.length} stalled` : ''}`;
  await send(ctx, subject, parts.join('\n\n'));
  return fresh.length + stalled.length;
}
