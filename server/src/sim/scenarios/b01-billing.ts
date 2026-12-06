import assert from 'node:assert/strict';
import { billingSummary, changePlan, confirmCheckout, BillingError, entitlement, portalLink, sendTrialReminders, startCheckout, takeOverPayment, undoScheduledChange } from '../../core/billing';
import { FAKE_DODO_BASE } from '../../fakes/fakeDodo';
import { reconcile } from '../../core/reconcile';
import { onCommunityJoined } from '../../core/workspace';
import type { GuildFixture, Sim } from '../harness';
import type { Scenario } from '../types';
import { BUG_A } from './s05-feedback';

/** Paid plans (docs/billing-plan.md): the bot works only for a workspace with a trial or a paid plan with answers left. */

const QUESTION = 'What is the default number of retries for a job, and is the backoff exponential?';
const DAY = 86_400_000;

async function ask(sim: Sim, g: GuildFixture, userId: string, text = QUESTION) {
  const msg = await sim.say(g, sim.user(g, userId, userId), g.help, text);
  const stored = await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: msg.id } });
  const answer = await sim.db.answer.findUnique({ where: { messageId: stored.id } });
  return { msg, stored, answer, posted: answer?.decision === 'posted' };
}

const planCards = (sim: Sim, g: GuildFixture) => sim.db.approvalCard.findMany({ where: { workspaceId: g.workspaceId, kind: 'plan_notice' }, orderBy: { createdAt: 'asc' } });

export const b01: Scenario = {
  id: 'B1',
  title: 'No plan yet: messages are stored, not read; nothing is answered or filed; the team chat says why',
  async run(sim) {
    sim.enableBilling();
    const g = await sim.guild();
    await sim.docsSource(g);
    const q = await ask(sim, g, 'u-nina');
    assert.ok(q.stored.classifiedAt, 'the message is marked handled, so it is not picked up later');
    assert.equal(q.answer, null, 'no answer decision is made');
    await sim.say(g, sim.user(g, 'u-raj', 'raj'), g.feedback, BUG_A);
    assert.equal(await sim.db.feedbackItem.count({ where: { workspaceId: g.workspaceId } }), 0, 'nothing is filed');
    assert.equal(sim.publicIn(g).length, 0, 'the bot posts nothing in the community');
    assert.equal(await sim.db.llmUsage.count({ where: { workspaceId: g.workspaceId, route: { in: ['classify', 'answer'] } } }), 0, 'no model call for members');

    await sim.say(g, sim.founder, g.approval, 'What are the most asked questions this week?');
    const chat = sim.discord.cardMessages(g.guildId).filter((m) => !m.embeds?.length);
    assert.equal(chat.length, 1);
    assert.match(chat[0]!.content, /paused because no plan has started yet/);
    assert.match(chat[0]!.content, /settings\/billing/);

    // The history import waits for the plan too.
    const e = await entitlement(sim.ctx, g.workspaceId);
    assert.deepEqual([e.live, e.reason], [false, 'no_plan']);
  },
};

export const b02: Scenario = {
  id: 'B2',
  title: 'Trial through checkout: the bot answers; one trial per owner; reminder two days before the charge',
  async run(sim) {
    sim.enableBilling();
    const g = await sim.guild();
    await sim.docsSource(g);
    const before = await ask(sim, g, 'u-early');
    assert.equal(before.posted, false);

    const start = sim.clock.now();
    await sim.subscribe(g, 'team');
    const sub = await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(sub.status, 'active');
    assert.equal(sub.plan, 'team');
    assert.equal(sub.trialEndsAt?.getTime(), start.getTime() + 7 * DAY, 'the trial runs 7 days');
    const e = await entitlement(sim.ctx, g.workspaceId);
    assert.deepEqual([e.live, e.inTrial, e.answersLimit, e.communitiesLimit], [true, true, 2_000, 1]);
    assert.equal(sim.analytics.named('trial_started', g.workspaceId).length, 1);
    const checkout = sim.dodo.calls.find((c) => c.path === '/checkouts')!.body as { subscription_data: { trial_period_days: number }; metadata: Record<string, string>; billing_currency: string; customer?: { email: string; name: string }; feature_flags: Record<string, boolean> };
    assert.equal(checkout.subscription_data.trial_period_days, 7);
    assert.equal(checkout.metadata.workspaceId, g.workspaceId);
    // Prices are in USD for every buyer, with no currency switch (Dodo would show INR from India).
    assert.deepEqual([checkout.billing_currency, checkout.feature_flags.allow_currency_selection], ['USD', false]);
    assert.deepEqual(checkout.customer, { email: 'founder@example.com', name: 'Aditya' }, 'the payer\'s name and email are prefilled');
    assert.ok(checkout.feature_flags.allow_customer_editing_email && checkout.feature_flags.allow_customer_editing_name, 'and stay editable');
    assert.equal([...sim.dodo.subscriptions.values()][0]!.currency, 'USD');

    const after = await ask(sim, g, 'u-nina');
    assert.ok(after.posted, 'answered once the trial runs');
    const early = await sim.db.answer.findUnique({ where: { messageId: before.stored.id } });
    assert.equal(early, null, 'the message from before the trial is not answered later');

    // The same owner's second workspace gets no second trial.
    const other = await sim.guild('Other', {}, 'g-other');
    await sim.db.workspace.update({ where: { id: other.workspaceId }, data: { ownerUserId: (await sim.db.workspace.findUniqueOrThrow({ where: { id: g.workspaceId } })).ownerUserId } });
    const second = await startCheckout(sim.ctx, { workspaceId: other.workspaceId, plan: 'team', interval: 'month', user: { id: 'x', email: null, name: 'Aditya' } });
    assert.equal(second.trialDays, 0, 'no second trial for the same owner');

    // Two days before the first charge: one card, once.
    sim.clock.advance(5 * DAY + 3_600_000);
    assert.equal(await sendTrialReminders(sim.ctx), 1);
    await sim.drain();
    assert.equal(await sendTrialReminders(sim.ctx), 0, 'the reminder goes once');
    const cards = await planCards(sim, g);
    assert.equal(cards.length, 1);
    assert.match((cards[0]!.view as { title: string }).title, /Your trial ends on/);

    // Cancelled in the portal during the trial: counted once, as a trial cancel.
    const subId = sub.providerSubscriptionId!;
    assert.equal(await sim.deliver(sim.dodo.cancelAtPeriodEnd(subId)), 'applied');
    const cancels = sim.analytics.named('cancel_scheduled', g.workspaceId);
    assert.deepEqual(cancels.map((c) => [c.properties.plan, c.properties.in_trial]), [['team', true]]);
    assert.equal(sim.analytics.named('trial_converted', g.workspaceId).length, 0);
  },
};

export const b03: Scenario = {
  id: 'B3',
  title: 'Out of answers: one card, then the bot stops reading and filing until the next month',
  async run(sim) {
    sim.enableBilling();
    const g = await sim.guild();
    await sim.docsSource(g);
    await sim.connect(g, 'linear', 'linear_completed', null, { auto: true });
    const subId = await sim.subscribe(g, 'team');
    await sim.db.subscription.update({ where: { workspaceId: g.workspaceId }, data: { answersLimit: 2 } });

    assert.ok((await ask(sim, g, 'u-a')).posted);
    assert.ok((await ask(sim, g, 'u-b')).posted);
    const third = await ask(sim, g, 'u-c');
    assert.equal(third.answer, null, 'the third question is not read');
    assert.ok(third.stored.classifiedAt);
    await sim.say(g, sim.user(g, 'u-d', 'd'), g.feedback, BUG_A);
    assert.equal(await sim.db.feedbackItem.count({ where: { workspaceId: g.workspaceId } }), 0, 'nothing is filed while out of answers');
    assert.equal(sim.linear.issues.size, 0);
    const cards = await planCards(sim, g);
    assert.equal(cards.length, 1, 'one card when the answers run out');
    assert.match((cards[0]!.view as { title: string }).title, /out of answers/);
    await ask(sim, g, 'u-e');
    assert.equal((await planCards(sim, g)).length, 1, 'still one card');
    assert.equal(sim.analytics.named('answer_limit_reached', g.workspaceId).length, 1);

    // The trial ends and the first charge goes through: a new month, a new count.
    sim.clock.advance(7 * DAY);
    assert.equal(await sim.deliver(sim.dodo.renew(subId)), 'applied');
    assert.equal(sim.analytics.named('trial_converted', g.workspaceId).length, 1, 'the first charge converts the trial');
    assert.ok((await ask(sim, g, 'u-f')).posted, 'answers again in the new month');
    // Messages from the quiet days stay unanswered.
    await reconcile(sim.ctx);
    await sim.drain();
    assert.equal(await sim.db.answer.findUnique({ where: { messageId: third.stored.id } }), null);
    sim.clock.advance(31 * DAY);
    await sim.deliver(sim.dodo.renew(subId));
    assert.equal(sim.analytics.named('trial_converted', g.workspaceId).length, 1, 'a later renewal is not a conversion');
  },
};

export const b04: Scenario = {
  id: 'B4',
  title: 'Failed payment: quiet with one card; the card fixed in the portal brings the bot back',
  async run(sim) {
    sim.enableBilling();
    const g = await sim.guild();
    await sim.docsSource(g);
    const subId = await sim.subscribe(g, 'growth');
    sim.clock.advance(8 * DAY);
    await sim.deliver(sim.dodo.decline(subId));
    const e = await entitlement(sim.ctx, g.workspaceId);
    assert.deepEqual([e.live, e.reason], [false, 'payment_failed']);
    const cards = await planCards(sim, g);
    assert.equal(cards.length, 1);
    assert.match((cards[0]!.view as { title: string }).title, /payment failed/);
    // The notice waits in the Inbox until someone dismisses it; Undo brings it back.
    assert.equal(cards[0]!.status, 'open', 'a billing notice stays in the Inbox');
    assert.deepEqual(await sim.click(g, cards[0]!, 'dismiss'), { ok: true, message: 'Dismissed.', undoable: true });
    assert.equal((await sim.cards(g, 'plan_notice', 'open')).length, 0);
    assert.ok((await sim.click(g, cards[0]!, 'undo')).ok);
    assert.equal((await sim.cards(g, 'plan_notice', 'open')).length, 1, 'Undo puts it back');
    assert.equal((await sim.click(g, cards[0]!, 'answer', { text: 'x' })).ok, false, 'a notice has no other action');
    const quiet = await ask(sim, g, 'u-a');
    assert.equal(quiet.answer, null);

    await sim.deliver(sim.dodo.reactivate(subId));
    assert.ok((await ask(sim, g, 'u-b')).posted, 'answers again once paid');
    assert.equal(await sim.db.answer.findUnique({ where: { messageId: quiet.stored.id } }), null, 'the quiet message is not answered later');

    // The plan ends: quiet again, with a card.
    await sim.deliver(sim.dodo.end(subId));
    assert.equal((await entitlement(sim.ctx, g.workspaceId)).reason, 'ended');
    assert.equal((await planCards(sim, g)).length, 2);
    assert.equal(sim.analytics.named('subscription_ended', g.workspaceId).length, 1);
  },
};

export const b05: Scenario = {
  id: 'B5',
  title: 'Team has one community: a second joins paused, moving to Growth makes it active, and Growth holds three',
  async run(sim) {
    sim.enableBilling();
    const g = await sim.guild();
    await sim.docsSource(g);
    await sim.subscribe(g, 'team');
    const join = async (n: number) => {
      sim.discord.addGuild(`g-${n}`);
      sim.discord.addChannel(`g-${n}`, 'help');
      await onCommunityJoined(sim.ctx, 'discord', `g-${n}`, `Server ${n}`, { workspaceId: g.workspaceId });
      return sim.db.community.findFirstOrThrow({ where: { externalId: `g-${n}` } });
    };
    const second = await join(2);
    assert.equal(second.status, 'over_plan', 'the second community waits paused');

    await assert.rejects(startCheckout(sim.ctx, { workspaceId: g.workspaceId, plan: 'team', interval: 'month', user: { id: 'x', email: null, name: 'A' } }), (e: unknown) => e instanceof BillingError && e.status === 409, 'a live plan is changed, not bought again');
    await changePlan(sim.ctx, g.workspaceId, 'growth', 'month', 'x');
    assert.equal((await sim.db.community.findUniqueOrThrow({ where: { id: second.id } })).status, 'active', 'Growth has room for it');
    const changed = sim.dodo.calls.find((c) => c.path.endsWith('/change-plan'))!.body as { proration_billing_mode: string };
    assert.equal(changed.proration_billing_mode, 'do_not_bill', 'during the trial the change keeps the trial');
    await sim.deliver(sim.dodo.planChanged((await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } })).providerSubscriptionId!));
    const sub = await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.deepEqual([sub.plan, (await entitlement(sim.ctx, g.workspaceId)).answersLimit], ['growth', 5_000]);

    assert.equal((await join(3)).status, 'active', 'Growth holds a third');
    assert.equal((await join(4)).status, 'over_plan', 'but not a fourth');

    // Back down to Team is refused while three communities are active.
    await assert.rejects(changePlan(sim.ctx, g.workspaceId, 'team', 'month', 'x'), /Remove one first/);
  },
};

export const b06: Scenario = {
  id: 'B6',
  title: 'Webhooks: a redelivery is applied once, a forged one is refused, an older one arriving late changes nothing',
  async run(sim) {
    sim.enableBilling();
    const g = await sim.guild();
    const subId = await sim.subscribe(g, 'team');
    sim.clock.advance(DAY);
    const decline = sim.dodo.decline(subId);
    const reactivate = sim.dodo.reactivate(subId);
    sim.clock.advance(60_000);
    const renewed = sim.dodo.renew(subId);
    assert.equal(await sim.deliver(renewed), 'applied');
    assert.equal(await sim.deliver(renewed), 'duplicate');
    // Built before the renewal, delivered after: Dodo's retries can reorder events.
    assert.equal(await sim.deliver(decline), 'stale');
    assert.equal(await sim.deliver(reactivate), 'stale');
    assert.equal((await entitlement(sim.ctx, g.workspaceId)).live, true, 'the late on_hold did not pause the bot');
    assert.equal(await sim.deliver(sim.dodo.forged(subId)), 'refused');
    assert.equal((await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } })).status, 'active');
  },
};

export const b07: Scenario = {
  id: 'B7',
  title: 'Workspaces stay apart: a subscription id from another workspace is refused; metadata is added when Dodo leaves it off',
  async run(sim) {
    sim.enableBilling();
    const a = await sim.guild('Alpha', {}, 'g-alpha');
    const b = await sim.guild('Beta', {}, 'g-beta');
    const subA = await sim.subscribe(a, 'team');
    await startCheckout(sim.ctx, { workspaceId: b.workspaceId, plan: 'team', interval: 'month', user: { id: 'u-b-owner', email: null, name: 'B' } });
    await assert.rejects(confirmCheckout(sim.ctx, b.workspaceId, subA), (e: unknown) => e instanceof BillingError && e.status === 403);
    assert.equal((await entitlement(sim.ctx, b.workspaceId)).live, false, 'B is still on no plan');
    assert.equal((await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: a.workspaceId } })).providerSubscriptionId, subA);

    // Dodo didn't copy the checkout's metadata: the return page tags the subscription, and its webhooks then find B.
    sim.dodo.copyMetadata = false;
    const pending = await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: b.workspaceId } });
    const paid = sim.dodo.pay(pending.checkoutSessionId!);
    assert.equal(await sim.deliver(paid.hook), 'ignored', 'no workspace in the metadata and no known subscription');
    await confirmCheckout(sim.ctx, b.workspaceId, paid.subscriptionId);
    assert.equal(sim.dodo.subscriptions.get(paid.subscriptionId)!.metadata.workspaceId, b.workspaceId);
    assert.equal((await entitlement(sim.ctx, b.workspaceId)).live, true);
    assert.equal(await sim.deliver(sim.dodo.renew(paid.subscriptionId)), 'applied');
    assert.equal((await entitlement(sim.ctx, a.workspaceId)).plan, 'team', 'A is untouched');
  },
};

/** A dashboard user on the workspace's team. */
async function teammate(sim: Sim, g: GuildFixture, id: string, name: string, role: 'admin' | 'member' = 'admin') {
  await sim.db.user.createMany({ data: [{ id, name, email: `${id}@example.com` }], skipDuplicates: true });
  await sim.db.workspaceMember.create({ data: { workspaceId: g.workspaceId, userId: id, role } });
  return { id, email: `${id}@example.com`, name };
}

export const b08: Scenario = {
  id: 'B8',
  title: 'Who pays: only the payer opens Dodo’s portal; other admins see who does; the owner takes over once the payer leaves',
  async run(sim) {
    sim.enableBilling();
    const g = await sim.guild();
    const owner = await teammate(sim, g, 'u-owner', 'Ola');
    const priya = await teammate(sim, g, 'u-priya', 'Priya');
    const sam = await teammate(sim, g, 'u-sam', 'Sam');
    await sim.db.workspace.update({ where: { id: g.workspaceId }, data: { ownerUserId: owner.id } });

    // Priya, an admin who isn't the owner, starts the plan with her card.
    await startCheckout(sim.ctx, { workspaceId: g.workspaceId, plan: 'team', interval: 'month', user: priya });
    const row = await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(row.payerUserId, priya.id);
    const paid = sim.dodo.pay(row.checkoutSessionId!);
    await sim.deliver(paid.hook);

    assert.match(await portalLink(sim.ctx, g.workspaceId, priya.id), /\/portal\//);
    for (const who of [owner.id, sam.id]) {
      await assert.rejects(portalLink(sim.ctx, g.workspaceId, who), (e: unknown) => e instanceof BillingError && e.status === 403 && /managed by Priya/.test(e.message));
    }
    const forSam = await billingSummary(sim.ctx, g.workspaceId, sam.id);
    assert.deepEqual([forSam.payer, forSam.canTakeOver], [{ name: 'Priya', you: false, onTeam: true }, false]);
    assert.deepEqual((await billingSummary(sim.ctx, g.workspaceId, priya.id)).payer, { name: 'Priya', you: true, onTeam: true });
    await assert.rejects(takeOverPayment(sim.ctx, g.workspaceId, owner.id, `user:${owner.id}`), (e: unknown) => e instanceof BillingError && e.status === 409, 'no take-over while the payer is on the team');

    // Why: Dodo keeps one customer per email, so Priya's portal also lists her plan for another workspace.
    const other = await sim.guild('Other', {}, 'g-other');
    await startCheckout(sim.ctx, { workspaceId: other.workspaceId, plan: 'team', interval: 'month', user: priya });
    await sim.deliver(sim.dodo.pay((await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: other.workspaceId } })).checkoutSessionId!).hook);
    const customers = await sim.db.subscription.findMany({ where: { workspaceId: { in: [g.workspaceId, other.workspaceId] } }, select: { providerCustomerId: true } });
    assert.equal(new Set(customers.map((c) => c.providerCustomerId)).size, 1, 'one Dodo customer pays for both');

    // Priya leaves the team. The owner may take over: her plan ends at its next billing date.
    await sim.db.workspaceMember.deleteMany({ where: { workspaceId: g.workspaceId, userId: priya.id } });
    const forOwner = await billingSummary(sim.ctx, g.workspaceId, owner.id);
    assert.deepEqual([forOwner.payer?.onTeam, forOwner.canTakeOver], [false, true]);
    assert.equal((await billingSummary(sim.ctx, g.workspaceId, sam.id)).canTakeOver, false, 'only the owner');
    await assert.rejects(takeOverPayment(sim.ctx, g.workspaceId, sam.id, `user:${sam.id}`), (e: unknown) => e instanceof BillingError && e.status === 403);
    await assert.rejects(portalLink(sim.ctx, g.workspaceId, owner.id), (e: unknown) => e instanceof BillingError && e.status === 403, 'her portal stays hers');
    await takeOverPayment(sim.ctx, g.workspaceId, owner.id, `user:${owner.id}`);
    assert.equal(sim.dodo.subscriptions.get(paid.subscriptionId)!.cancel_at_next_billing_date, true);
    const after = await billingSummary(sim.ctx, g.workspaceId, owner.id);
    assert.deepEqual([after.live, after.cancelAtPeriodEnd, after.canTakeOver], [true, true, false], 'it runs to the end of what she paid for');
    assert.equal(await sim.db.auditEvent.count({ where: { workspaceId: g.workspaceId, action: 'billing.taken_over' } }), 1);
    assert.equal(sim.dodo.subscriptions.get((await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: other.workspaceId } })).providerSubscriptionId!)!.cancel_at_next_billing_date, false, 'her other plan is untouched');

    // At the end the owner starts a plan with their own card, and its portal is theirs.
    sim.clock.advance(8 * DAY);
    await sim.deliver(sim.dodo.end(paid.subscriptionId));
    await startCheckout(sim.ctx, { workspaceId: g.workspaceId, plan: 'team', interval: 'month', user: owner });
    await sim.deliver(sim.dodo.pay((await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } })).checkoutSessionId!).hook);
    assert.match(await portalLink(sim.ctx, g.workspaceId, owner.id), /\/portal\//);
    assert.deepEqual((await billingSummary(sim.ctx, g.workspaceId, owner.id)).payer, { name: 'Ola', you: true, onTeam: true });
  },
};

/** Calls Dodo's change-plan API directly, as the adapter wouldn't, to show what Dodo refuses. */
async function rawChange(sim: Sim, subscriptionId: string, body: Record<string, unknown>): Promise<number> {
  const res = await sim.dodo.fetch(`${FAKE_DODO_BASE}/subscriptions/${subscriptionId}/change-plan`, { method: 'POST', headers: { authorization: 'Bearer dodo_test_fake' }, body: JSON.stringify({ quantity: 1, ...body }) });
  return res.status;
}

export const b09: Scenario = {
  id: 'B9',
  title: 'Scheduled changes: a downgrade or yearly to monthly waits for the next billing date with Undo; monthly to yearly charges now',
  async run(sim) {
    sim.enableBilling();
    const g = await sim.guild();
    const subId = await sim.subscribe(g, 'growth');
    sim.clock.advance(7 * DAY + 60_000);
    await sim.deliver(sim.dodo.renew(subId));
    const row = () => sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } });
    const remote = () => sim.dodo.subscriptions.get(subId)!;

    // Growth to Team after the trial waits for the next billing date; nothing is charged now.
    await changePlan(sim.ctx, g.workspaceId, 'team', 'month', 'x');
    const lastChange = () => sim.dodo.calls.filter((c) => c.path.endsWith('/change-plan')).at(-1)!.body as Record<string, unknown>;
    assert.deepEqual([lastChange().proration_billing_mode, lastChange().effective_at], ['full_immediately', 'next_billing_date']);
    let sub = await row();
    assert.deepEqual([sub.plan, sub.scheduledPlan, sub.scheduledInterval, sub.scheduledAt?.toISOString()], ['growth', 'team', 'month', remote().next_billing_date]);
    assert.equal(sim.dodo.charges.length, 0);
    const summary = await billingSummary(sim.ctx, g.workspaceId, 'x', { reconcile: true });
    assert.deepEqual(summary.scheduledChange, { plan: 'team', interval: 'month', at: sub.scheduledAt });
    assert.deepEqual([summary.plan, summary.answersLimit], ['growth', 5_000], 'Growth until then');

    // Dodo refuses a second change while one waits, unless it replaces it (as the adapter always asks).
    assert.equal(await rawChange(sim, subId, { product_id: 'prod_team_y', proration_billing_mode: 'full_immediately', effective_at: 'next_billing_date' }), 409);

    // Undo drops it in Dodo and here; a second Undo is harmless.
    await undoScheduledChange(sim.ctx, g.workspaceId);
    assert.deepEqual([remote().scheduled_change, (await row()).scheduledPlan], [null, null]);
    await undoScheduledChange(sim.ctx, g.workspaceId);

    // Picking the current plan again in Change plan also undoes it.
    await changePlan(sim.ctx, g.workspaceId, 'team', 'month', 'x');
    assert.ok(remote().scheduled_change);
    await changePlan(sim.ctx, g.workspaceId, 'growth', 'month', 'x');
    assert.deepEqual([remote().scheduled_change, (await row()).scheduledPlan, (await row()).plan], [null, null, 'growth']);

    // Dropped somewhere else (no webhook for that either): opening Billing reads Dodo and clears it.
    await changePlan(sim.ctx, g.workspaceId, 'team', 'month', 'x');
    remote().scheduled_change = null;
    assert.equal((await billingSummary(sim.ctx, g.workspaceId, 'x', { reconcile: true })).scheduledChange, null);

    // Left in place, it applies at the next billing date.
    await changePlan(sim.ctx, g.workspaceId, 'team', 'month', 'x');
    sim.clock.advance(31 * DAY);
    await sim.deliver(sim.dodo.renew(subId));
    sub = await row();
    assert.deepEqual([sub.plan, sub.scheduledPlan, (await entitlement(sim.ctx, g.workspaceId)).answersLimit], ['team', null, 2_000]);
    assert.equal(sim.dodo.charges.length, 0, 'the lower price came with the renewal, not before');

    // Monthly to yearly is charged now and starts a year.
    await changePlan(sim.ctx, g.workspaceId, 'team', 'year', 'x');
    assert.deepEqual([lastChange().proration_billing_mode, lastChange().effective_at], ['prorated_immediately_keep_cycle', undefined]);
    assert.equal(sim.dodo.charges.length, 1);
    await sim.deliver(sim.dodo.planChanged(subId));
    sub = await row();
    assert.deepEqual([sub.interval, sub.scheduledPlan], ['year', null]);
    const yearEnd = remote().next_billing_date;
    assert.ok(new Date(yearEnd).getTime() - sim.clock.now().getTime() > 360 * DAY, 'the next charge is a year out');

    // Yearly to monthly waits for the end of the paid year, with nothing charged. Dodo refuses to
    // keep the cycle on a shorter interval, so the adapter never asks.
    assert.equal(await rawChange(sim, subId, { product_id: 'prod_team_m', proration_billing_mode: 'prorated_immediately_keep_cycle', cancel_scheduled_change_plan: true }), 422);
    await changePlan(sim.ctx, g.workspaceId, 'team', 'month', 'x');
    sub = await row();
    assert.deepEqual([sub.interval, sub.scheduledPlan, sub.scheduledInterval, sub.scheduledAt?.toISOString()], ['year', 'team', 'month', yearEnd]);
    assert.equal(sim.dodo.charges.length, 1, 'no charge for moving to monthly');
    // A later webhook carries Dodo's scheduled_change, which keeps it.
    await sim.deliver(sim.dodo.planChanged(subId));
    assert.equal((await row()).scheduledInterval, 'month');
  },
};
