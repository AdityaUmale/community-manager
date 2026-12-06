import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/api/app';
import { Sim } from '../../src/sim/harness';

let sim: Sim;
beforeEach(async () => {
  sim = await Sim.create('offline');
});

const as = (id: string) => ({ 'x-test-discord-id': id });

describe('Billing API (docs/billing-plan.md)', () => {
  it('starts a checkout, applies the signed webhook, and keeps each workspace to its own plan', async () => {
    sim.enableBilling();
    const app = createApp({ ctx: sim.ctx });
    const a = await sim.guild('Alpha', {}, 'g-alpha');
    const b = await sim.guild('Beta', {}, 'g-beta');
    sim.discord.addMember(b.guildId, 'u-other', 'Other', { manage: true });

    const before = await request(app).get(`/api/w/${a.workspaceId}`).set(as(sim.founder)).expect(200);
    expect(before.body.billing).toMatchObject({ enabled: true, live: false, reason: 'no_plan' });
    await request(app).post(`/api/w/${a.workspaceId}/import`).set(as(sim.founder)).expect(402);

    const checkout = await request(app).post(`/api/w/${a.workspaceId}/billing/checkout`).set(as(sim.founder)).send({ plan: 'team', interval: 'year', from: 'setup' }).expect(200);
    expect(checkout.body).toMatchObject({ trialDays: 7, url: expect.stringMatching(/^https:\/\/dodo\.test\/checkout\//) });
    const sent = sim.dodo.calls.find((c) => c.path === '/checkouts')!.body as { product_cart: { product_id: string }[]; return_url: string };
    expect(sent.product_cart[0]!.product_id).toBe('prod_team_y');
    expect(sent.return_url).toMatch(new RegExp(`/w/${a.workspaceId}/billing/return\\?from=setup$`));

    // Someone who isn't on A's team can't see or change A's plan.
    await request(app).get(`/api/w/${a.workspaceId}/billing`).set(as('u-other')).expect(403);
    await request(app).post(`/api/w/${a.workspaceId}/billing/checkout`).set(as('u-other')).send({ plan: 'team' }).expect(403);

    // Dodo's webhook: a forged one is refused, the real one starts A's plan, and B stays on none.
    const sub = await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: a.workspaceId } });
    const paid = sim.dodo.pay(sub.checkoutSessionId!);
    await request(app).post('/api/hooks/dodo').set(sim.dodo.forged(paid.subscriptionId).headers).send(paid.hook.body).expect(401);
    await request(app).post('/api/hooks/dodo').set(paid.hook.headers).set('content-type', 'application/json').send(paid.hook.body).expect(200);
    await request(app).post('/api/hooks/dodo').set(paid.hook.headers).set('content-type', 'application/json').send(paid.hook.body).expect(200);
    expect(await sim.db.billingEvent.count()).toBe(1);

    const summary = await request(app).get(`/api/w/${a.workspaceId}/billing`).set(as(sim.founder)).expect(200);
    expect(summary.body).toMatchObject({ enabled: true, live: true, plan: 'team', interval: 'year', inTrial: true, answersLimit: 2_000, communitiesLimit: 1, trialAvailable: false });
    const other = await request(app).get(`/api/w/${b.workspaceId}/billing`).set(as('u-other')).expect(200);
    expect(other.body).toMatchObject({ live: false, reason: 'no_plan' });

    // B can't claim A's subscription from the return page.
    await request(app).post(`/api/w/${b.workspaceId}/billing/checkout`).set(as('u-other')).send({ plan: 'team' }).expect(200);
    await request(app).post(`/api/w/${b.workspaceId}/billing/confirm`).set(as('u-other')).send({ subscriptionId: paid.subscriptionId }).expect(403);

    const portal = await request(app).post(`/api/w/${a.workspaceId}/billing/portal`).set(as(sim.founder)).expect(200);
    expect(portal.body.url).toMatch(/^https:\/\/dodo\.test\/portal\//);

    // Dodo charges before the trial date saved at checkout (as test mode does once the date is
    // patched): the trial is over, so moving up is charged, not free.
    expect(await sim.deliver(sim.dodo.renew(paid.subscriptionId, sim.clock.now()))).toBe('applied');
    const renewed = await request(app).get(`/api/w/${a.workspaceId}/billing`).set(as(sim.founder)).expect(200);
    expect(renewed.body).toMatchObject({ live: true, inTrial: false });
    await request(app).post(`/api/w/${a.workspaceId}/billing/plan`).set(as(sim.founder)).send({ plan: 'growth', interval: 'year' }).expect(200);
    const change = sim.dodo.calls.find((c) => c.path.endsWith('/change-plan'))!.body as { proration_billing_mode: string };
    expect(change.proration_billing_mode).toBe('prorated_immediately_keep_cycle');
  });

  it('only the payer opens the portal; a scheduled downgrade shows and Undo clears it; the owner takes over after the payer leaves', async () => {
    sim.enableBilling();
    const app = createApp({ ctx: sim.ctx });
    const g = await sim.guild();
    const people = { owner: 'u-owner', payer: 'u-payer', admin: 'u-admin' };
    for (const [name, id] of Object.entries(people)) {
      await sim.db.user.create({ data: { id, name: name === 'payer' ? 'Priya' : name, email: `${id}@example.com` } });
      await sim.db.workspaceMember.create({ data: { workspaceId: g.workspaceId, userId: id, role: 'admin' } });
    }
    await sim.db.workspace.update({ where: { id: g.workspaceId }, data: { ownerUserId: people.owner } });
    const as = (id: string) => ({ 'x-test-user-id': id });

    await request(app).post(`/api/w/${g.workspaceId}/billing/checkout`).set(as(people.payer)).send({ plan: 'growth' }).expect(200);
    const checkout = sim.dodo.calls.find((c) => c.path === '/checkouts')!.body as Record<string, unknown>;
    // USD for everyone; the name and email Dodo prefills stay editable (B2 checks the prefill itself).
    expect(checkout).toMatchObject({
      billing_currency: 'USD',
      feature_flags: { allow_currency_selection: false, allow_customer_editing_email: true, allow_customer_editing_name: true },
    });
    const row = await sim.db.subscription.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } });
    const paid = sim.dodo.pay(row.checkoutSessionId!);
    await request(app).post('/api/hooks/dodo').set(paid.hook.headers).set('content-type', 'application/json').send(paid.hook.body).expect(200);

    // Manage payment: the payer only.
    await request(app).post(`/api/w/${g.workspaceId}/billing/portal`).set(as(people.payer)).expect(200);
    const refused = await request(app).post(`/api/w/${g.workspaceId}/billing/portal`).set(as(people.admin)).expect(403);
    expect(refused.body.error).toMatch(/managed by Priya/);
    const seen = await request(app).get(`/api/w/${g.workspaceId}/billing`).set(as(people.admin)).expect(200);
    expect(seen.body).toMatchObject({ payer: { name: 'Priya', you: false, onTeam: true }, canTakeOver: false, scheduledChange: null });

    // After the trial, a downgrade waits; Undo drops it.
    expect(await sim.deliver(sim.dodo.renew(paid.subscriptionId, sim.clock.now()))).toBe('applied');
    const moved = await request(app).post(`/api/w/${g.workspaceId}/billing/plan`).set(as(people.admin)).send({ plan: 'team', interval: 'month' }).expect(200);
    expect(moved.body).toMatchObject({ plan: 'growth', scheduledChange: { plan: 'team', interval: 'month', at: sim.dodo.subscriptions.get(paid.subscriptionId)!.next_billing_date } });
    const undone = await request(app).delete(`/api/w/${g.workspaceId}/billing/scheduled-change`).set(as(people.admin)).expect(200);
    expect(undone.body.scheduledChange).toBeNull();
    expect(sim.dodo.subscriptions.get(paid.subscriptionId)!.scheduled_change).toBeNull();

    // The payer leaves: the owner may take over; the other admin may not.
    await sim.db.workspaceMember.deleteMany({ where: { workspaceId: g.workspaceId, userId: people.payer } });
    await request(app).post(`/api/w/${g.workspaceId}/billing/take-over`).set(as(people.admin)).expect(403);
    const taken = await request(app).post(`/api/w/${g.workspaceId}/billing/take-over`).set(as(people.owner)).expect(200);
    expect(taken.body).toMatchObject({ live: true, cancelAtPeriodEnd: true, canTakeOver: false });
  });

  it('billing notices wait in the Inbox until dismissed, also before any community is connected', async () => {
    sim.enableBilling();
    const app = createApp({ ctx: sim.ctx });
    const g = await sim.guild();
    await sim.subscribe(g, 'team');
    sim.clock.advance(5 * 86_400_000 + 3_600_000);
    const { sendTrialReminders } = await import('../../src/core/billing');
    expect(await sendTrialReminders(sim.ctx)).toBe(1);
    await sim.drain();
    const inbox = await request(app).get(`/api/w/${g.workspaceId}/inbox`).set(as(sim.founder)).expect(200);
    const notice = inbox.body.cards.find((c: { kind: string }) => c.kind === 'plan_notice');
    expect(notice.view.title).toMatch(/Your trial ends on/);
    expect(notice.buttons.map((b: { label: string }) => b.label)).toEqual(['Dismiss']);
    const dismissed = await request(app).post(`/api/w/${g.workspaceId}/cards/${notice.id}/action`).set(as(sim.founder)).send({ action: 'dismiss' }).expect(200);
    expect(dismissed.body).toMatchObject({ ok: true, undoable: true });
    const after = await request(app).get(`/api/w/${g.workspaceId}/inbox`).set(as(sim.founder)).expect(200);
    expect(after.body.cards.some((c: { id: string }) => c.id === notice.id)).toBe(false);

    // A workspace with no community: the notice is only in the Inbox, and Dismiss still works there.
    const lone = await sim.db.workspace.create({ data: { guildId: 'ws-lone', guildName: 'Lone', ownerUserId: 'u-lone' } });
    await sim.db.user.create({ data: { id: 'u-lone', name: 'Lone', email: 'lone@example.com' } });
    await sim.db.workspaceMember.create({ data: { workspaceId: lone.id, userId: 'u-lone', role: 'admin' } });
    await sim.db.subscription.create({ data: { workspaceId: lone.id, plan: 'team', status: 'active', trialEndsAt: new Date(sim.clock.now().getTime() + 86_400_000), periodEnd: new Date(sim.clock.now().getTime() + 86_400_000) } });
    expect(await sendTrialReminders(sim.ctx)).toBe(1);
    const loneInbox = await request(app).get(`/api/w/${lone.id}/inbox`).set({ 'x-test-user-id': 'u-lone' }).expect(200);
    expect(loneInbox.body.cards).toHaveLength(1);
    await request(app).post(`/api/w/${lone.id}/cards/${loneInbox.body.cards[0].id}/action`).set({ 'x-test-user-id': 'u-lone' }).send({ action: 'dismiss' }).expect(200);
    expect((await request(app).get(`/api/w/${lone.id}/inbox`).set({ 'x-test-user-id': 'u-lone' }).expect(200)).body.cards).toHaveLength(0);
  });

  it('with billing off, every workspace is live and the hook is closed', async () => {
    const app = createApp({ ctx: sim.ctx });
    const g = await sim.guild();
    const ws = await request(app).get(`/api/w/${g.workspaceId}`).set(as(sim.founder)).expect(200);
    expect(ws.body.billing).toMatchObject({ enabled: false, live: true });
    await request(app).post('/api/hooks/dodo').send('{}').expect(404);
    await request(app).post(`/api/w/${g.workspaceId}/billing/checkout`).set(as(sim.founder)).send({ plan: 'team' }).expect(404);
  });
});
