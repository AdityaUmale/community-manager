import { brand } from '../config/brand';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { PLANS, SELF_SERVE_PLANS, TRIAL_DAYS, type Interval, type Plan, type PlanId, type SelfServePlan } from '../config/plans';
import type { Subscription } from '../generated/prisma/client';
import type { BillingProvider, BillingWebhook, CardView, PlanChangeTiming, ProviderSubscription } from '../ports';
import { track } from './analytics';
import { createCard, DISMISS } from './cards';
import type { Ctx } from './context';
import { audit } from './workspace';

/**
 * Paid plans (docs/billing-plan.md). A workspace is live while it has a trial or a paid plan with
 * answers left this month; otherwise the bot goes quiet: it stores messages but doesn't read, answer,
 * file or post anything new. With billing off (`ctx.billing` absent) every workspace is live.
 */

export type QuietReason = 'no_plan' | 'payment_failed' | 'ended' | 'out_of_answers';

export interface Entitlement {
  live: boolean;
  reason: QuietReason | null;
  /** False when billing is off: no plan, no limits. */
  enforced: boolean;
  plan: PlanId | null;
  interval: Interval | null;
  status: string | null;
  inTrial: boolean;
  trialEndsAt: Date | null;
  /** The next charge, or the end of a cancelled plan. */
  periodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  /** The answer month: answers are counted from `start`, and the count resets at `end`. */
  answerMonth: { start: Date; end: Date } | null;
  answersUsed: number;
  /** Null when there's no limit (billing off). */
  answersLimit: number | null;
  communitiesUsed: number;
  communitiesLimit: number | null;
}

/** Statuses Dodo gives a subscription that is paid up (or in its trial). */
const LIVE_STATUSES = new Set(['active']);
const FAILED_STATUSES = new Set(['on_hold', 'past_due']);
const ENDED_STATUSES = new Set(['cancelled', 'expired', 'paused']);
const DAY_MS = 86_400_000;

/** Communities that count toward the plan. */
const COUNTED = ['active', 'over_plan'];

function addMonths(d: Date, n: number): Date {
  const out = new Date(d);
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + n);
  // The 31st in a 30-day month lands on the 30th, as billing dates do.
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last));
  return out;
}

/**
 * The month answers are counted in. A monthly plan's is its billing period; a yearly plan's is the
 * month inside the year that holds `now`, starting on the day of the month the plan started.
 */
export function answerMonth(sub: Pick<Subscription, 'interval' | 'periodStart' | 'periodEnd' | 'createdAt'>, now: Date): { start: Date; end: Date } {
  if (sub.interval === 'month' && sub.periodStart && sub.periodEnd && now >= sub.periodStart && now < sub.periodEnd) return { start: sub.periodStart, end: sub.periodEnd };
  const anchor = sub.periodStart ?? sub.createdAt;
  if (now < anchor) return { start: anchor, end: addMonths(anchor, 1) };
  let months = (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + (now.getUTCMonth() - anchor.getUTCMonth());
  if (addMonths(anchor, months) > now) months -= 1;
  const start = addMonths(anchor, months);
  return { start, end: addMonths(anchor, months + 1) };
}

/** A saved plan id's plan; Team for one this code doesn't know. */
const planFor = (id: string): Plan => PLANS[id in PLANS ? (id as PlanId) : 'team'];

export function limitsOf(sub: Pick<Subscription, 'plan' | 'answersLimit' | 'communitiesLimit'>): { answers: number; communities: number } {
  const plan = planFor(sub.plan);
  return { answers: sub.answersLimit ?? plan.answers, communities: sub.communitiesLimit ?? plan.communities };
}

/** Replies the bot posted in a community since `since`: what plans meter (docs/billing-plan.md § What counts as an answer). */
function countAnswers(ctx: Ctx, workspaceId: string, since: Date): Promise<number> {
  return ctx.db.answer.count({ where: { workspaceId, decision: 'posted', createdAt: { gte: since } } });
}

/** An entitlement's fields when there's no plan to read them from. */
const NO_PLAN = { plan: null, interval: null, status: null, inTrial: false, trialEndsAt: null, periodEnd: null, cancelAtPeriodEnd: false, answerMonth: null, answersUsed: 0, answersLimit: null, communitiesLimit: null };

function quietReason(status: string, answersUsed: number, answersLimit: number): QuietReason | null {
  if (LIVE_STATUSES.has(status)) return answersUsed >= answersLimit ? 'out_of_answers' : null;
  if (FAILED_STATUSES.has(status)) return 'payment_failed';
  if (ENDED_STATUSES.has(status)) return 'ended';
  return 'no_plan';
}

export async function entitlement(ctx: Ctx, workspaceId: string): Promise<Entitlement> {
  const communitiesUsed = await ctx.db.community.count({ where: { workspaceId, status: { in: COUNTED } } });
  if (!ctx.billing) return { live: true, reason: null, enforced: false, ...NO_PLAN, communitiesUsed };
  const now = ctx.clock.now();
  const sub = await ctx.db.subscription.findUnique({ where: { workspaceId } });
  if (!sub) return { live: false, reason: 'no_plan', enforced: true, ...NO_PLAN, communitiesUsed };
  const limits = limitsOf(sub);
  const month = answerMonth(sub, now);
  const answersUsed = await countAnswers(ctx, workspaceId, month.start);
  const reason = quietReason(sub.status, answersUsed, limits.answers);
  return {
    live: reason === null,
    reason,
    enforced: true,
    plan: sub.plan as PlanId,
    interval: sub.interval as Interval,
    status: sub.status,
    inTrial: LIVE_STATUSES.has(sub.status) && Boolean(sub.trialEndsAt && now < sub.trialEndsAt),
    trialEndsAt: sub.trialEndsAt,
    periodEnd: sub.periodEnd,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    answerMonth: month,
    answersUsed,
    answersLimit: limits.answers,
    communitiesUsed,
    communitiesLimit: limits.communities,
  };
}

/** True when the bot may work for this workspace. Cheap when billing is off. */
export async function isLive(ctx: Ctx, workspaceId: string): Promise<boolean> {
  if (!ctx.billing) return true;
  return (await entitlement(ctx, workspaceId)).live;
}

/**
 * The check before reading a new message: true when the workspace is live. On the way it tells the
 * team once when 80% and 100% of the month's answers are used.
 */
export async function liveForNewMessage(ctx: Ctx, workspaceId: string): Promise<boolean> {
  if (!ctx.billing) return true;
  const e = await entitlement(ctx, workspaceId);
  if (e.answersLimit && e.answerMonth && e.answersUsed >= e.answersLimit * 0.8) {
    const percent = e.answersUsed >= e.answersLimit ? 100 : 80;
    await usageNotice(ctx, workspaceId, e, percent);
  }
  return e.live;
}

const billingUrl = (workspaceId: string) => `${env.APP_URL}/w/${workspaceId}/settings/billing`;
const day = (d: Date | null) => (d ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) : 'the next billing date');

async function usageNotice(ctx: Ctx, workspaceId: string, e: Entitlement, percent: 80 | 100): Promise<void> {
  const refId = `${workspaceId}:answers${percent}:${e.answerMonth!.start.toISOString()}`;
  if (await noticeSent(ctx, refId)) return;
  const plan = PLANS[e.plan ?? 'team'];
  const resets = day(e.answerMonth!.end);
  const upgrade = e.plan === 'team' ? ` Growth has ${PLANS.growth.answers.toLocaleString('en-US')} a month.` : '';
  await noticeCard(ctx, workspaceId, refId, percent === 100
    ? {
      title: 'The bot is paused: out of answers this month',
      description: `It has given all ${e.answersLimit!.toLocaleString('en-US')} answers in your ${plan.name} plan this month, so it stops reading, answering and filing until ${resets}.${upgrade} Change plan: ${billingUrl(workspaceId)}`,
      fields: [],
    }
    : {
      title: '80% of this month’s answers used',
      description: `${e.answersUsed.toLocaleString('en-US')} of ${e.answersLimit!.toLocaleString('en-US')} answers in your ${plan.name} plan. At ${e.answersLimit!.toLocaleString('en-US')} the bot pauses until ${resets}.${upgrade} ${billingUrl(workspaceId)}`,
      fields: [],
    });
  track(ctx, 'answer_limit_reached', { workspaceId, key: refId, props: { plan: e.plan, percent } });
}

/**
 * A billing notice: a card posted in the approvals channel, or only saved when the workspace has no
 * community yet (a plan can start before one is connected). Either way it waits in the dashboard
 * Inbox until someone dismisses it. A failed post mustn't fail the webhook or job that raised the
 * notice; the card is saved before it's posted, so a retry wouldn't post it anyway.
 */
async function noticeCard(ctx: Ctx, workspaceId: string, refId: string, view: CardView): Promise<void> {
  const quiet = (await ctx.db.community.count({ where: { workspaceId } })) === 0;
  await createCard(ctx, workspaceId, 'plan_notice', refId, view, DISMISS, { quiet }).catch((err) => logger.warn({ workspaceId, refId, err: String(err) }, 'billing notice not posted'));
}

async function noticeSent(ctx: Ctx, refId: string): Promise<boolean> {
  return Boolean(await ctx.db.approvalCard.findUnique({ where: { kind_refId: { kind: 'plan_notice', refId } } }));
}

/** Words for why the bot is quiet, for the team's chat and the dashboard. */
export function quietReasonText(reason: QuietReason): string {
  switch (reason) {
    case 'no_plan':
      return 'no plan has started yet';
    case 'payment_failed':
      return 'the last payment failed';
    case 'ended':
      return 'the plan ended';
    case 'out_of_answers':
      return 'this month’s answers are used up';
  }
}

// ─── Checkout and plan changes ──────────────────────────────────

export class BillingError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function provider(ctx: Ctx) {
  if (!ctx.billing) throw new BillingError(404, 'Billing is off on this server.');
  return ctx.billing;
}

function tooManyCommunities(id: SelfServePlan, communities: number, then: string): BillingError {
  const plan = PLANS[id];
  return new BillingError(400, `${plan.name} includes ${plan.communities} ${plan.communities === 1 ? 'community' : 'communities'}, and this workspace has ${communities}. ${then}`);
}

async function ownerOf(ctx: Ctx, workspaceId: string): Promise<string | null> {
  return (await ctx.db.workspace.findUnique({ where: { id: workspaceId }, select: { ownerUserId: true } }))?.ownerUserId ?? null;
}

/** Whether the workspace's owner may still have a trial: one per person, across their workspaces. */
export async function trialAvailable(ctx: Ctx, workspaceId: string, fallbackUserId: string): Promise<boolean> {
  const ws = await ctx.db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { ownerUserId: true } });
  const used = await ctx.db.trialUse.findUnique({ where: { userId: ws.ownerUserId ?? fallbackUserId } });
  return !used || used.workspaceId === workspaceId;
}

/**
 * Starts a Dodo checkout for a workspace with no live plan and returns its URL. The card is taken
 * there; the trial (if the owner hasn't had one) starts when Dodo confirms, by webhook.
 */
export async function startCheckout(ctx: Ctx, input: { workspaceId: string; plan: SelfServePlan; interval: Interval; user: { id: string; email: string | null; name: string }; from?: 'setup' | 'settings' }): Promise<{ url: string; trialDays: number }> {
  const billing = provider(ctx);
  const productId = billing.productFor(input.plan, input.interval);
  if (!productId) throw new BillingError(503, 'This plan isn’t available yet. Try again later.');
  const existing = await ctx.db.subscription.findUnique({ where: { workspaceId: input.workspaceId } });
  if (existing && (LIVE_STATUSES.has(existing.status) || FAILED_STATUSES.has(existing.status)) && existing.providerSubscriptionId) {
    throw new BillingError(409, 'This workspace already has a plan. Change it or update the card from Billing.');
  }
  const communities = await ctx.db.community.count({ where: { workspaceId: input.workspaceId, status: { in: COUNTED } } });
  if (communities > PLANS[input.plan].communities) throw tooManyCommunities(input.plan, communities, 'Choose Team, or remove a community first.');
  const trialDays = (await trialAvailable(ctx, input.workspaceId, input.user.id)) && !existing?.trialEndsAt ? TRIAL_DAYS : 0;
  // Dodo adds the subscription's id and status to this address on the way back.
  const returnUrl = `${env.APP_URL}/w/${input.workspaceId}/billing/return?from=${input.from ?? 'settings'}`;
  const session = await billing.checkout({ productId, email: input.user.email, name: input.user.name, trialDays, returnUrl, metadata: { workspaceId: input.workspaceId } });
  // Whoever pays opens Dodo's portal; nobody else on the team can (see portalLink).
  const data = { plan: input.plan, interval: input.interval, checkoutSessionId: session.sessionId, trialDays, payerUserId: input.user.id, scheduledPlan: null, scheduledInterval: null, scheduledAt: null };
  // A new checkout replaces an abandoned or ended one; the old Dodo subscription id stays until a new one arrives.
  await ctx.db.subscription.upsert({ where: { workspaceId: input.workspaceId }, create: { workspaceId: input.workspaceId, status: 'pending', ...data }, update: existing && LIVE_STATUSES.has(existing.status) ? data : { ...data, status: 'pending', providerSubscriptionId: null } });
  track(ctx, 'checkout_opened', { workspaceId: input.workspaceId, userId: input.user.id, props: { plan: input.plan, interval: input.interval, trial: trialDays > 0 } });
  return { url: session.url, trialDays };
}

/**
 * Back from Dodo's checkout with a subscription id: reads it from Dodo and applies it, so the page
 * doesn't wait for the webhook. Also tags the subscription with the workspace, in case Dodo didn't
 * copy the checkout's metadata onto it.
 */
export async function confirmCheckout(ctx: Ctx, workspaceId: string, subscriptionId: string): Promise<void> {
  const billing = provider(ctx);
  const sub = await ctx.db.subscription.findUnique({ where: { workspaceId } });
  if (!sub) throw new BillingError(404, 'No checkout was started for this workspace.');
  const other = await ctx.db.subscription.findUnique({ where: { providerSubscriptionId: subscriptionId } });
  if (other && other.workspaceId !== workspaceId) throw new BillingError(403, 'That subscription belongs to another workspace.');
  const remote = await billing.getSubscription(subscriptionId);
  // The id came from the browser; only a subscription made for this workspace's checkout is accepted.
  if (remote.metadata.workspaceId && remote.metadata.workspaceId !== workspaceId) throw new BillingError(403, 'That subscription belongs to another workspace.');
  if (!remote.metadata.workspaceId) {
    if (sub.providerSubscriptionId && sub.providerSubscriptionId !== subscriptionId) throw new BillingError(403, 'That subscription belongs to another workspace.');
    await billing.setMetadata(subscriptionId, { workspaceId });
  }
  await applySubscription(ctx, sub, remote, ctx.clock.now(), 'return');
}

const TIERS: Record<string, number> = { team: 0, growth: 1, scale: 2 };

/**
 * When a plan change takes effect. During the trial it's free and at once. After it, a move to a
 * longer interval or a bigger plan is charged now; a move to a shorter interval (yearly to monthly)
 * or a smaller plan waits for the next billing date, so the time already paid for is kept.
 */
export function changeTiming(from: { plan: string; interval: string }, to: { plan: string; interval: string }, duringTrial: boolean): PlanChangeTiming {
  if (duringTrial) return 'trial';
  if (to.interval !== from.interval) return to.interval === 'year' ? 'now' : 'next_billing_date';
  return (TIERS[to.plan] ?? 0) > (TIERS[from.plan] ?? 0) ? 'now' : 'next_billing_date';
}

const NO_SCHEDULED_CHANGE = { scheduledPlan: null, scheduledInterval: null, scheduledAt: null };

export async function changePlan(ctx: Ctx, workspaceId: string, plan: SelfServePlan, interval: Interval, userId: string): Promise<void> {
  const billing = provider(ctx);
  const sub = await ctx.db.subscription.findUnique({ where: { workspaceId } });
  if (!sub?.providerSubscriptionId || !LIVE_STATUSES.has(sub.status)) throw new BillingError(400, 'There’s no active plan to change. Start one from Billing.');
  if (sub.plan === 'scale') throw new BillingError(400, 'Your plan was set up by hand. Email us to change it.');
  // The plan it's on: a change waiting for the next billing date is dropped, so it stays.
  if (sub.plan === plan && sub.interval === interval) return undoScheduledChange(ctx, workspaceId);
  const productId = billing.productFor(plan, interval);
  if (!productId) throw new BillingError(503, 'This plan isn’t available yet. Try again later.');
  const communities = await ctx.db.community.count({ where: { workspaceId, status: 'active' } });
  if (communities > PLANS[plan].communities) throw tooManyCommunities(plan, communities, 'Remove one first in Settings → Communities.');
  const now = ctx.clock.now();
  const when = changeTiming(sub, { plan, interval }, Boolean(sub.trialEndsAt && now < sub.trialEndsAt));
  await billing.changePlan(sub.providerSubscriptionId, productId, { when });
  if (when === 'next_billing_date') {
    // Dodo sends no webhook when it schedules a change, so it's read back for its date and saved
    // here; the dashboard shows "Moving to … on <date>" with Undo. The plan itself changes when
    // Dodo applies it (subscription.plan_changed or renewed).
    const remote = await billing.getSubscription(sub.providerSubscriptionId).catch(() => null);
    await ctx.db.subscription.update({ where: { id: sub.id }, data: { scheduledPlan: plan, scheduledInterval: interval, scheduledAt: remote?.scheduledChange?.effectiveAt ?? sub.periodEnd } });
    return;
  }
  // Dodo confirms with subscription.plan_changed; until then the dashboard shows the new plan, since
  // it applies at once. Any change that was waiting was replaced by this one.
  const from = sub.plan;
  await ctx.db.subscription.update({ where: { id: sub.id }, data: { plan, interval, ...NO_SCHEDULED_CHANGE } });
  await enforceCommunityLimit(ctx, workspaceId);
  track(ctx, 'plan_changed', { workspaceId, userId, props: { plan, interval, from_plan: from } });
}

/** Undo on "Moving to … on <date>": drops the waiting change in Dodo and here. */
export async function undoScheduledChange(ctx: Ctx, workspaceId: string): Promise<void> {
  const billing = provider(ctx);
  const sub = await ctx.db.subscription.findUnique({ where: { workspaceId } });
  if (!sub?.providerSubscriptionId) throw new BillingError(400, 'There’s no plan to change.');
  await billing.cancelScheduledChange(sub.providerSubscriptionId);
  await ctx.db.subscription.update({ where: { id: sub.id }, data: NO_SCHEDULED_CHANGE });
}

/**
 * Who pays: the person who started the checkout, or the owner for a plan from before that was saved.
 * `onTeam` is false once they've left this workspace's team.
 */
async function payerOf(ctx: Ctx, sub: Subscription): Promise<{ userId: string; name: string; onTeam: boolean } | null> {
  const userId = sub.payerUserId ?? (await ownerOf(ctx, sub.workspaceId));
  if (!userId) return null;
  const [user, member] = await Promise.all([
    ctx.db.user.findUnique({ where: { id: userId }, select: { name: true } }),
    ctx.db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: sub.workspaceId, userId } }, select: { id: true } }),
  ]);
  return { userId, name: user?.name ?? 'someone who has left', onTeam: Boolean(member) };
}

/**
 * A link to Dodo's customer portal (card, invoices, cancelling). Only the payer gets one: the portal
 * belongs to their Dodo customer and lists every plan they pay for, in any workspace.
 */
export async function portalLink(ctx: Ctx, workspaceId: string, userId: string): Promise<string> {
  const billing = provider(ctx);
  const sub = await ctx.db.subscription.findUnique({ where: { workspaceId } });
  if (!sub?.providerCustomerId) throw new BillingError(400, 'There’s no payment on file yet. Start a plan first.');
  const payer = await payerOf(ctx, sub);
  if (payer?.userId !== userId) {
    throw new BillingError(403, `Payment is managed by ${payer?.name ?? 'the person who started the plan'}. Only they can open it, because Dodo’s page shows everything they pay for.`);
  }
  return (await billing.portal(sub.providerCustomerId, billingUrl(workspaceId))).url;
}

/**
 * The payer left the team: the owner takes over. The plan is set to end at its next billing date,
 * so nobody is charged on a card whose owner has gone; the owner then starts a plan with their own
 * card. Their Dodo portal isn't opened for the owner, since it shows the payer's other plans.
 */
export async function takeOverPayment(ctx: Ctx, workspaceId: string, userId: string, actor: string): Promise<void> {
  const billing = provider(ctx);
  const ws = await ctx.db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { ownerUserId: true } });
  if (ws.ownerUserId !== userId) throw new BillingError(403, 'Only the owner of this workspace can take over payment.');
  const sub = await ctx.db.subscription.findUnique({ where: { workspaceId } });
  if (!sub?.providerSubscriptionId || !LIVE_STATUSES.has(sub.status)) throw new BillingError(400, 'There’s no active plan to take over.');
  const payer = await payerOf(ctx, sub);
  if (!payer || payer.onTeam) throw new BillingError(409, `${payer?.name ?? 'The payer'} is still on the team, so they manage payment.`);
  await billing.cancelScheduledChange(sub.providerSubscriptionId);
  await billing.cancel(sub.providerSubscriptionId, { immediately: false });
  await ctx.db.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: true, ...NO_SCHEDULED_CHANGE } });
  await audit(ctx, workspaceId, actor, 'billing.taken_over', sub.id, { from: payer.userId });
}

/** "Delete all data" ends the plan at once, so nothing is charged again. */
export async function cancelForDeletion(ctx: Ctx, workspaceId: string): Promise<void> {
  const sub = await ctx.db.subscription.findUnique({ where: { workspaceId } });
  if (!sub) return;
  if (ctx.billing && sub.providerSubscriptionId && !ENDED_STATUSES.has(sub.status) && sub.status !== 'failed') {
    await ctx.billing.cancel(sub.providerSubscriptionId, { immediately: true });
  }
  await ctx.db.subscription.delete({ where: { id: sub.id } });
}

// ─── Webhooks ───────────────────────────────────────────────────

/**
 * Applies one verified webhook. A redelivery (same webhook id) does nothing; an event older than the
 * last one applied is kept but doesn't change the plan. Returns what happened, for the log.
 */
export async function applyWebhook(ctx: Ctx, hook: BillingWebhook): Promise<'duplicate' | 'ignored' | 'stale' | 'applied'> {
  const subscriptionId = hook.subscription?.subscriptionId ?? hook.subscriptionId;
  let row = subscriptionId ? await ctx.db.subscription.findUnique({ where: { providerSubscriptionId: subscriptionId } }) : null;
  const claimed = hook.subscription?.metadata.workspaceId;
  if (!row && claimed) {
    // The first event for a new subscription finds the checkout's row by the workspace in its metadata.
    row = await ctx.db.subscription.findUnique({ where: { workspaceId: claimed } });
  }
  try {
    await ctx.db.billingEvent.create({ data: { id: hook.id, type: hook.type, workspaceId: row?.workspaceId ?? null, payload: hook.raw as never } });
  } catch {
    return 'duplicate';
  }
  if (!row) {
    logger.warn({ type: hook.type, subscriptionId }, 'billing webhook for no known workspace');
    return 'ignored';
  }
  if (hook.subscription) return applySubscription(ctx, row, hook.subscription, hook.timestamp, hook.type);
  if (hook.type === 'payment.failed') {
    await paymentFailedNotice(ctx, row);
    return 'applied';
  }
  return 'ignored';
}

/**
 * Saves what Dodo says about a subscription. `type` is the webhook's, or `return` (back from checkout)
 * or `reconcile` (Settings → Billing opened) for a read from Dodo's API, which is always current.
 */
async function applySubscription(ctx: Ctx, row: Subscription, remote: ProviderSubscription, at: Date, type: string): Promise<'stale' | 'applied'> {
  const fromApi = type === 'return' || type === 'reconcile';
  if (row.lastEventAt && at < row.lastEventAt && !fromApi) return 'stale';
  if (row.providerSubscriptionId !== remote.subscriptionId) {
    // A different subscription takes over the row only as a new, live one; a late event about an
    // old, ended subscription mustn't end the plan that replaced it.
    if (!LIVE_STATUSES.has(remote.status)) return 'stale';
    if (row.providerSubscriptionId && LIVE_STATUSES.has(row.status)) return 'stale';
  }
  const billing = provider(ctx);
  const product = billing.planOf(remote.productId);
  const firstActive = LIVE_STATUSES.has(remote.status) && !LIVE_STATUSES.has(row.status) && row.providerSubscriptionId !== remote.subscriptionId;
  const now = ctx.clock.now();
  let trialEndsAt = row.trialEndsAt;
  if (firstActive && row.trialDays > 0 && !trialEndsAt) {
    // Dodo shows a trial as an active subscription whose first charge is the next billing date.
    trialEndsAt = remote.nextBillingDate ?? new Date(now.getTime() + row.trialDays * DAY_MS);
  }
  // Dodo's first charge ends the trial: a renewal ends it then, and it can't outlast an earlier
  // next charge date. Otherwise a plan change after the charge would still be free (`do_not_bill`).
  const trialOver = type === 'subscription.renewed' ? remote.previousBillingDate : remote.nextBillingDate;
  if (trialEndsAt && trialOver && trialOver < trialEndsAt) trialEndsAt = trialOver;
  const plan = row.plan === 'scale' ? 'scale' : (product?.plan ?? row.plan);
  const interval = row.plan === 'scale' ? row.interval : (product?.interval ?? row.interval);
  const scheduled = scheduledFields(billing, remote, type);
  const updated = await ctx.db.subscription.update({
    where: { id: row.id },
    data: {
      providerSubscriptionId: remote.subscriptionId,
      providerCustomerId: remote.customerId ?? row.providerCustomerId,
      plan,
      interval,
      status: remote.status,
      periodStart: remote.previousBillingDate ?? row.periodStart,
      periodEnd: remote.nextBillingDate ?? row.periodEnd,
      cancelAtPeriodEnd: remote.cancelAtNextBillingDate,
      trialEndsAt,
      ...scheduled,
      lastEventAt: fromApi ? row.lastEventAt : at,
    },
  });
  const workspaceId = row.workspaceId;
  if (firstActive) {
    if (trialEndsAt && !row.trialEndsAt) {
      const owner = await ownerOf(ctx, workspaceId);
      if (owner) await ctx.db.trialUse.createMany({ data: [{ userId: owner, workspaceId }], skipDuplicates: true });
      track(ctx, 'trial_started', { workspaceId, key: remote.subscriptionId, props: { plan, interval } });
    } else {
      track(ctx, 'subscription_activated', { workspaceId, key: remote.subscriptionId, props: { plan, interval } });
    }
  }
  // The renewal that charges at the trial's end (or before it, when charged early) turns the trial into a paid plan.
  const chargedAt = type === 'subscription.renewed' ? remote.previousBillingDate : null;
  if (chargedAt && row.trialEndsAt && chargedAt.getTime() <= row.trialEndsAt.getTime() + DAY_MS) {
    track(ctx, 'trial_converted', { workspaceId, key: `${remote.subscriptionId}:trial_converted`, props: { plan, interval } });
  }
  if (updated.cancelAtPeriodEnd && !row.cancelAtPeriodEnd && LIVE_STATUSES.has(updated.status)) {
    const inTrial = Boolean(row.trialEndsAt && now < row.trialEndsAt);
    track(ctx, 'cancel_scheduled', { workspaceId, key: `${remote.subscriptionId}:cancel_scheduled:${at.toISOString()}`, props: { plan, in_trial: inTrial } });
  }
  if (row.plan !== plan && !firstActive) track(ctx, 'plan_changed', { workspaceId, key: `${remote.subscriptionId}:${at.toISOString()}`, props: { plan, interval, from_plan: row.plan } });
  if (LIVE_STATUSES.has(updated.status)) await enforceCommunityLimit(ctx, workspaceId);
  if (FAILED_STATUSES.has(updated.status) && !FAILED_STATUSES.has(row.status)) await paymentFailedNotice(ctx, updated);
  if ((ENDED_STATUSES.has(updated.status) || updated.status === 'failed') && !ENDED_STATUSES.has(row.status) && row.status !== 'pending') await endedNotice(ctx, updated);
  return 'applied';
}

/**
 * A change waiting for a date: Dodo's own `scheduled_change` when the payload has it. Without it,
 * a plan change or a renewal is what applies a waiting change, so it's cleared then.
 */
function scheduledFields(billing: BillingProvider, remote: ProviderSubscription, type: string) {
  const change = remote.scheduledChange;
  if (change === undefined) return type === 'subscription.plan_changed' || type === 'subscription.renewed' ? NO_SCHEDULED_CHANGE : {};
  const waiting = change && billing.planOf(change.productId);
  if (!change || !waiting) return NO_SCHEDULED_CHANGE;
  return { scheduledPlan: waiting.plan, scheduledInterval: waiting.interval, scheduledAt: change.effectiveAt };
}

async function paymentFailedNotice(ctx: Ctx, sub: Subscription): Promise<void> {
  const refId = `${sub.workspaceId}:payment_failed:${(sub.periodEnd ?? sub.updatedAt).toISOString()}`;
  if (await noticeSent(ctx, refId)) return;
  await noticeCard(ctx, sub.workspaceId, refId, {
    title: 'The bot is paused: the payment failed',
    description: `Your card was declined, so the bot stops reading, answering and filing until the payment goes through. Update the card from Billing: ${billingUrl(sub.workspaceId)}`,
    fields: [],
  });
  track(ctx, 'payment_failed', { workspaceId: sub.workspaceId, key: refId, props: { plan: sub.plan } });
}

async function endedNotice(ctx: Ctx, sub: Subscription): Promise<void> {
  const refId = `${sub.workspaceId}:ended:${sub.providerSubscriptionId ?? sub.id}`;
  await noticeCard(ctx, sub.workspaceId, refId, {
    title: 'The bot is paused: the plan ended',
    description: `Your ${planFor(sub.plan).name} plan ended, so the bot no longer reads, answers or files anything. Your knowledge and history are kept. Start a plan again from Billing: ${billingUrl(sub.workspaceId)}`,
    fields: [],
  });
  track(ctx, 'subscription_ended', { workspaceId: sub.workspaceId, key: refId, props: { plan: sub.plan, status: sub.status } });
}

// ─── Communities over the plan ──────────────────────────────────

/**
 * Keeps the communities within the plan: the oldest ones stay active, newer ones beyond the limit
 * are paused (`over_plan`), and paused ones come back when there's room again.
 */
export async function enforceCommunityLimit(ctx: Ctx, workspaceId: string): Promise<void> {
  if (!ctx.billing) return;
  const sub = await ctx.db.subscription.findUnique({ where: { workspaceId } });
  if (!sub || !LIVE_STATUSES.has(sub.status)) return;
  const limit = limitsOf(sub).communities;
  const communities = await ctx.db.community.findMany({ where: { workspaceId, status: { in: COUNTED } }, orderBy: { createdAt: 'asc' } });
  for (const [i, c] of communities.entries()) {
    const want = i < limit ? 'active' : 'over_plan';
    if (c.status !== want) await ctx.db.community.update({ where: { id: c.id }, data: { status: want } });
  }
}

// ─── Reminders ──────────────────────────────────────────────────

/** How long before a trial's first charge the founder is reminded. */
const TRIAL_REMINDER_MS = 2 * DAY_MS;

/**
 * Hourly: a card and an email to the owner two days before a trial's first charge, once per trial.
 * Dodo doesn't remind a customer whose card is on file.
 */
export async function sendTrialReminders(ctx: Ctx): Promise<number> {
  if (!ctx.billing) return 0;
  const now = ctx.clock.now();
  const due = await ctx.db.subscription.findMany({ where: { status: 'active', trialEndsAt: { gt: now, lte: new Date(now.getTime() + TRIAL_REMINDER_MS) } } });
  let sent = 0;
  for (const sub of due) {
    if (sub.cancelAtPeriodEnd) continue;
    const refId = `${sub.workspaceId}:trial_ending:${sub.trialEndsAt!.toISOString()}`;
    if (await noticeSent(ctx, refId)) continue;
    const plan = planFor(sub.plan);
    const price = sub.interval === 'year' ? `$${plan.yearly} a year` : `$${plan.monthly} a month`;
    const when = day(sub.trialEndsAt);
    await noticeCard(ctx, sub.workspaceId, refId, {
      title: `Your trial ends on ${when}`,
      description: `Your card will be charged for ${plan.name} (${price}) on ${when}. To change the plan or cancel before then: ${billingUrl(sub.workspaceId)}`,
      fields: [],
    });
    await emailOwner(ctx, sub.workspaceId, {
      subject: `Your ${brand.productName} trial ends on ${when}`,
      text: `Hi,\n\nYour 7-day trial of ${brand.productName} ends on ${when}. Your card will then be charged for the ${plan.name} plan (${price}).\n\nTo keep going, you don't need to do anything. To change your plan or cancel before you're charged, open Billing:\n${billingUrl(sub.workspaceId)}\n`,
    });
    sent += 1;
  }
  return sent;
}

async function emailOwner(ctx: Ctx, workspaceId: string, email: { subject: string; text: string }): Promise<void> {
  if (!ctx.mailer) return;
  const ownerId = await ownerOf(ctx, workspaceId);
  const owner = ownerId ? await ctx.db.user.findUnique({ where: { id: ownerId }, select: { email: true } }) : null;
  // Telegram sign-ins have only a placeholder address.
  if (!owner?.email || owner.email.endsWith('.invalid')) return;
  const html = email.text
    .split('\n\n')
    .map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>').replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</p>`)
    .join('');
  await ctx.mailer.send({ to: owner.email, subject: email.subject, text: email.text, html }).catch((err) => logger.warn({ workspaceId, err: String(err) }, 'trial reminder email failed'));
}

// ─── What the dashboard shows ───────────────────────────────────

/**
 * Settings → Billing. With `reconcile`, the plan is first read from Dodo, which sends no webhook
 * when it schedules a change (or when one is dropped in its portal); a failed read shows what's saved.
 */
export async function billingSummary(ctx: Ctx, workspaceId: string, userId: string, opts: { reconcile?: boolean } = {}) {
  if (opts.reconcile && ctx.billing) {
    const row = await ctx.db.subscription.findUnique({ where: { workspaceId } });
    if (row?.providerSubscriptionId && row.status !== 'pending') {
      const remote = await ctx.billing.getSubscription(row.providerSubscriptionId).catch((err) => {
        logger.warn({ workspaceId, err: String(err) }, 'billing reconcile failed');
        return null;
      });
      if (remote) await applySubscription(ctx, row, remote, ctx.clock.now(), 'reconcile');
    }
  }
  const e = await entitlement(ctx, workspaceId);
  const sub = e.enforced ? await ctx.db.subscription.findUnique({ where: { workspaceId } }) : null;
  const payer = sub?.providerCustomerId ? await payerOf(ctx, sub) : null;
  const owner = sub ? await ownerOf(ctx, workspaceId) : null;
  return {
    enabled: e.enforced,
    live: e.live,
    reason: e.reason,
    plan: e.plan,
    interval: e.interval,
    status: e.status,
    pending: sub?.status === 'pending',
    inTrial: e.inTrial,
    trialEndsAt: e.trialEndsAt,
    periodEnd: e.periodEnd,
    cancelAtPeriodEnd: e.cancelAtPeriodEnd,
    /** "Moving to Team on <date>": a change waiting for the next billing date. */
    scheduledChange: sub?.scheduledPlan && sub.scheduledInterval ? { plan: sub.scheduledPlan as PlanId, interval: sub.scheduledInterval as Interval, at: sub.scheduledAt } : null,
    answerMonthEnd: e.answerMonth?.end ?? null,
    answersUsed: e.answersUsed,
    answersLimit: e.answersLimit,
    communitiesUsed: e.communitiesUsed,
    communitiesLimit: e.communitiesLimit,
    hasPaymentMethod: Boolean(sub?.providerCustomerId),
    /** Who manages payment; only they get Manage payment. */
    payer: payer ? { name: payer.name, you: payer.userId === userId, onTeam: payer.onTeam } : null,
    /** The payer left the team and the viewer owns the workspace: they may take over. */
    canTakeOver: Boolean(payer && !payer.onTeam && owner === userId && e.status === 'active' && !e.cancelAtPeriodEnd),
    trialAvailable: e.enforced ? (await trialAvailable(ctx, workspaceId, userId)) && !sub?.trialEndsAt : false,
    trialDays: TRIAL_DAYS,
    plans: SELF_SERVE_PLANS.map((id) => ({ id, name: PLANS[id].name, monthly: PLANS[id].monthly, yearly: PLANS[id].yearly, communities: PLANS[id].communities, answers: PLANS[id].answers, available: Boolean(ctx.billing?.productFor(id, 'month')) })),
  };
}
