import { DodoBilling, signWebhook, type DodoProducts } from '../adapters/billing/dodo';

/**
 * An in-memory Dodo Payments API, served through `fetch`, so the simulator runs the real client.
 * It keeps checkouts and subscriptions, and signs webhooks the way Dodo does (Standard Webhooks).
 * What the customer does on Dodo's pages (paying, a declined card, cancelling in the portal) is a
 * method here; each returns the webhook Dodo would send, for the scenario to deliver.
 */

export const FAKE_DODO_BASE = 'https://dodo.test';
export const FAKE_DODO_SECRET = `whsec_${Buffer.from('fake-dodo-webhook-secret').toString('base64')}`;
export const FAKE_DODO_PRODUCTS: DodoProducts = {
  team: { month: 'prod_team_m', year: 'prod_team_y' },
  growth: { month: 'prod_growth_m', year: 'prod_growth_y' },
};

interface FakeCheckout {
  sessionId: string;
  productId: string;
  email: string | null;
  trialDays: number;
  returnUrl: string;
  metadata: Record<string, string>;
  /** `billing_currency`: null leaves it to the buyer's country (INR from India, with adaptive currency on). */
  currency: string | null;
}

interface FakeScheduledChange {
  id: string;
  product_id: string;
  quantity: number;
  effective_at: string;
  created_at: string;
  addons: never[];
}

interface FakeSub {
  subscription_id: string;
  status: string;
  product_id: string;
  customer: { customer_id: string; email: string };
  previous_billing_date: string;
  next_billing_date: string;
  cancel_at_next_billing_date: boolean;
  metadata: Record<string, string>;
  trial_period_days: number;
  currency: string;
  scheduled_change: FakeScheduledChange | null;
}

/** Money Dodo took outside a renewal: a plan change charged at once. */
export interface FakeCharge {
  subscriptionId: string;
  productId: string;
  mode: string;
}

export interface SignedWebhook {
  headers: Record<string, string>;
  body: string;
}

export class FakeDodo {
  readonly checkouts = new Map<string, FakeCheckout>();
  readonly subscriptions = new Map<string, FakeSub>();
  readonly calls: { method: string; path: string; body: unknown }[] = [];
  readonly charges: FakeCharge[] = [];
  /** Dodo keeps one customer per email, so one person's plans in several workspaces share a portal. */
  private readonly customers = new Map<string, string>();
  /** Set to drop checkout metadata from new subscriptions, as Dodo might (docs/billing-plan.md, "check"). */
  copyMetadata = true;
  private seq = 0;

  constructor(private readonly now: () => Date) {}

  provider(): DodoBilling {
    return new DodoBilling({ apiKey: 'dodo_test_fake', webhookSecret: FAKE_DODO_SECRET, mode: 'test', products: FAKE_DODO_PRODUCTS, fetch: this.fetch, baseUrl: FAKE_DODO_BASE });
  }

  readonly fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.calls.push({ method, path: u.pathname, body });
    if (new Headers(init?.headers).get('authorization') !== 'Bearer dodo_test_fake') return json(401, { message: 'bad key' });
    let m: RegExpMatchArray | null;
    if (method === 'POST' && u.pathname === '/checkouts') {
      if (body.billing_currency != null && !/^[A-Z]{3}$/.test(body.billing_currency)) return json(422, { message: 'invalid billing_currency' });
      const sessionId = `cks_${++this.seq}`;
      this.checkouts.set(sessionId, { sessionId, productId: body.product_cart[0].product_id, email: body.customer?.email ?? null, trialDays: body.subscription_data?.trial_period_days ?? 0, returnUrl: body.return_url, metadata: body.metadata ?? {}, currency: body.billing_currency ?? null });
      return json(200, { session_id: sessionId, checkout_url: `${FAKE_DODO_BASE}/checkout/${sessionId}` });
    }
    if ((m = u.pathname.match(/^\/subscriptions\/([^/]+)$/))) {
      const sub = this.subscriptions.get(decodeURIComponent(m[1]!));
      if (!sub) return json(404, { message: 'not found' });
      if (method === 'GET') return json(200, sub);
      if (method === 'PATCH') {
        if (body.metadata) sub.metadata = { ...sub.metadata, ...body.metadata };
        if (body.cancel_at_next_billing_date !== undefined) sub.cancel_at_next_billing_date = Boolean(body.cancel_at_next_billing_date);
        if (body.status === 'cancelled') sub.status = 'cancelled';
        return json(200, sub);
      }
    }
    if (method === 'POST' && (m = u.pathname.match(/^\/subscriptions\/([^/]+)\/change-plan$/))) {
      const sub = this.subscriptions.get(decodeURIComponent(m[1]!));
      if (!sub) return json(404, { message: 'not found' });
      if (sub.status === 'past_due') return json(409, { message: 'past due' });
      if (!body.proration_billing_mode || !body.product_id || !body.quantity) return json(422, { message: 'product_id, quantity and proration_billing_mode are required' });
      // As Dodo's API (seen in test mode, November 25, 2026).
      if (body.effective_at === 'next_billing_date' && body.proration_billing_mode !== 'full_immediately') {
        return json(422, { code: 'INVALID_PRORATION_MODE_WITH_NEXT_BILLING_DATE', message: 'Only full_immediately proration mode is allowed with effective_at: next_billing_date' });
      }
      if (sub.scheduled_change && !body.cancel_scheduled_change_plan) return json(409, { message: 'A scheduled plan change already exists' });
      const from = intervalOf(sub.product_id);
      const to = intervalOf(body.product_id);
      const now = this.now();
      // Dodo's docs: keeping the cycle can't move to a shorter interval; use next_billing_date.
      if (body.effective_at !== 'next_billing_date' && body.proration_billing_mode === 'prorated_immediately_keep_cycle' && from === 'year' && to === 'month') {
        return json(422, { message: 'prorated_immediately_keep_cycle cannot change to a shorter billing interval. Use full_immediately with effective_at: next_billing_date' });
      }
      if (body.cancel_scheduled_change_plan) sub.scheduled_change = null;
      if (body.effective_at === 'next_billing_date') {
        sub.scheduled_change = { id: `scp_${++this.seq}`, product_id: body.product_id, quantity: 1, effective_at: sub.next_billing_date, created_at: now.toISOString(), addons: [] };
        return json(200, {});
      }
      sub.product_id = body.product_id;
      if (body.proration_billing_mode !== 'do_not_bill') {
        this.charges.push({ subscriptionId: sub.subscription_id, productId: body.product_id, mode: body.proration_billing_mode });
        // Every charged change starts the answer count again (Dodo moves previous_billing_date to now);
        // a longer interval starts a new period.
        sub.previous_billing_date = now.toISOString();
        if (from === 'month' && to === 'year') sub.next_billing_date = addInterval(now, 'year').toISOString();
      }
      return json(200, {});
    }
    if (method === 'DELETE' && (m = u.pathname.match(/^\/subscriptions\/([^/]+)\/change-plan\/scheduled$/))) {
      const sub = this.subscriptions.get(decodeURIComponent(m[1]!));
      if (!sub) return json(422, { message: 'Subscription not found' });
      if (!sub.scheduled_change) return json(404, { message: 'No scheduled plan change found' });
      sub.scheduled_change = null;
      return new Response(null, { status: 204 });
    }
    if (method === 'POST' && (m = u.pathname.match(/^\/customers\/([^/]+)\/customer-portal\/session$/))) {
      return json(200, { link: `${FAKE_DODO_BASE}/portal/${m[1]}` });
    }
    return json(404, { message: `no route ${method} ${u.pathname}` });
  };

  /** The customer pays on the checkout page: Dodo makes the subscription and sends subscription.active. */
  pay(sessionId: string): { subscriptionId: string; hook: SignedWebhook } {
    const c = this.checkouts.get(sessionId);
    if (!c) throw new Error(`no checkout ${sessionId}`);
    const now = this.now();
    const subscriptionId = `sub_${++this.seq}`;
    const interval = intervalOf(c.productId);
    const email = c.email ?? 'payer@example.com';
    if (!this.customers.has(email)) this.customers.set(email, `cus_${++this.seq}`);
    const next = c.trialDays > 0 ? new Date(now.getTime() + c.trialDays * 86_400_000) : addInterval(now, interval);
    const sub: FakeSub = {
      subscription_id: subscriptionId,
      status: 'active',
      product_id: c.productId,
      customer: { customer_id: this.customers.get(email)!, email },
      previous_billing_date: now.toISOString(),
      next_billing_date: next.toISOString(),
      cancel_at_next_billing_date: false,
      metadata: this.copyMetadata ? { ...c.metadata } : {},
      trial_period_days: c.trialDays,
      // With adaptive currency on and no billing_currency, an Indian buyer pays in INR.
      currency: c.currency ?? 'INR',
      scheduled_change: null,
    };
    this.subscriptions.set(subscriptionId, sub);
    return { subscriptionId, hook: this.event('subscription.active', sub) };
  }

  /** The next billing date arrives and the charge goes through; `at` charges early, as test mode does after its date is patched. */
  renew(subscriptionId: string, at?: Date): SignedWebhook {
    const sub = this.sub(subscriptionId);
    // A change waiting for this billing date applies now, and the charge is at its price.
    if (sub.scheduled_change) {
      sub.product_id = sub.scheduled_change.product_id;
      sub.scheduled_change = null;
    }
    const interval = intervalOf(sub.product_id);
    sub.previous_billing_date = at ? at.toISOString() : sub.next_billing_date;
    sub.next_billing_date = addInterval(new Date(sub.previous_billing_date), interval).toISOString();
    sub.status = 'active';
    return this.event('subscription.renewed', sub);
  }

  /** The charge is declined: Dodo puts the subscription on hold. */
  decline(subscriptionId: string): SignedWebhook {
    const sub = this.sub(subscriptionId);
    sub.status = 'on_hold';
    return this.event('subscription.on_hold', sub);
  }

  /** The customer updates the card in the portal and the charge goes through. */
  reactivate(subscriptionId: string): SignedWebhook {
    const sub = this.sub(subscriptionId);
    sub.status = 'active';
    return this.event('subscription.active', sub);
  }

  /** The plan ends (cancelled in the portal at period end, once that date passes). */
  end(subscriptionId: string, status: 'cancelled' | 'expired' = 'cancelled'): SignedWebhook {
    const sub = this.sub(subscriptionId);
    sub.status = status;
    return this.event(`subscription.${status}`, sub);
  }

  /** The customer cancels in the portal: the plan runs to its next billing date. */
  cancelAtPeriodEnd(subscriptionId: string): SignedWebhook {
    const sub = this.sub(subscriptionId);
    sub.cancel_at_next_billing_date = true;
    return this.event('subscription.updated', sub);
  }

  planChanged(subscriptionId: string): SignedWebhook {
    return this.event('subscription.plan_changed', this.sub(subscriptionId));
  }

  /** A webhook signed with a key that isn't Dodo's. */
  forged(subscriptionId: string): SignedWebhook {
    const real = this.event('subscription.cancelled', { ...this.sub(subscriptionId), status: 'cancelled' });
    return { ...real, headers: { ...real.headers, 'webhook-signature': `v1,${signWebhook(`whsec_${Buffer.from('wrong').toString('base64')}`, real.headers['webhook-id']!, real.headers['webhook-timestamp']!, real.body)}` } };
  }

  private sub(id: string): FakeSub {
    const sub = this.subscriptions.get(id);
    if (!sub) throw new Error(`no subscription ${id}`);
    return sub;
  }

  private event(type: string, sub: FakeSub): SignedWebhook {
    const now = this.now();
    const id = `wh_${++this.seq}`;
    const timestamp = String(Math.floor(now.getTime() / 1000));
    const body = JSON.stringify({ business_id: 'bus_fake', type, timestamp: now.toISOString(), data: { payload_type: 'Subscription', ...sub } });
    return { headers: { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signWebhook(FAKE_DODO_SECRET, id, timestamp, body)}` }, body };
  }
}

function intervalOf(productId: string): 'month' | 'year' {
  return Object.values(FAKE_DODO_PRODUCTS).some((p) => p.year === productId) ? 'year' : 'month';
}

function addInterval(d: Date, interval: 'month' | 'year'): Date {
  const out = new Date(d);
  if (interval === 'year') out.setUTCFullYear(out.getUTCFullYear() + 1);
  else out.setUTCMonth(out.getUTCMonth() + 1);
  return out;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
