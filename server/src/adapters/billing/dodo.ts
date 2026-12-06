import { createHmac, timingSafeEqual } from 'node:crypto';
import { INTERVALS, SELF_SERVE_PLANS, type Interval, type SelfServePlan } from '../../config/plans';
import type { BillingProvider, BillingWebhook, Fetcher, PlanChangeTiming, ProviderSubscription } from '../../ports';

export type DodoProducts = Record<SelfServePlan, Record<Interval, string | undefined>>;

export interface DodoConfig {
  apiKey: string;
  /** whsec_… from Dodo's webhook settings. */
  webhookSecret: string;
  mode: 'test' | 'live';
  products: DodoProducts;
  /** The simulator passes its fake; production uses global fetch. */
  fetch?: Fetcher;
  /** Overrides the mode's base URL (the simulator's fake). */
  baseUrl?: string;
}

/** Webhooks older or newer than this are refused (Standard Webhooks' replay window). */
const TOLERANCE_MS = 5 * 60_000;

export class DodoError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Dodo Payments over its REST API (docs.dodopayments.com). Dodo is the merchant of record: it shows
 * the checkout, takes the card, charges, and emails invoices. See docs/billing-plan.md for the calls.
 */
export class DodoBilling implements BillingProvider {
  private readonly base: string;
  private readonly fetch: Fetcher;

  constructor(private readonly config: DodoConfig) {
    this.base = config.baseUrl ?? (config.mode === 'live' ? 'https://live.dodopayments.com' : 'https://test.dodopayments.com');
    this.fetch = config.fetch ?? ((url, init) => fetch(url, init));
  }

  productFor(plan: SelfServePlan, interval: Interval): string | null {
    return this.config.products[plan][interval] ?? null;
  }

  planOf(productId: string): { plan: SelfServePlan; interval: Interval } | null {
    for (const plan of SELF_SERVE_PLANS) {
      for (const interval of INTERVALS) if (this.config.products[plan][interval] === productId) return { plan, interval };
    }
    return null;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetch(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.config.apiKey}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) throw new DodoError(res.status, `Dodo ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  async checkout(input: { productId: string; email: string | null; name: string; trialDays: number; returnUrl: string; metadata: Record<string, string> }): Promise<{ sessionId: string; url: string }> {
    const out = await this.call<{ session_id: string; checkout_url: string }>('POST', '/checkouts', {
      product_cart: [{ product_id: input.productId, quantity: 1 }],
      // Prefills the payer's sign-in name and email. Without an email (Telegram sign-ins have none),
      // Dodo's checkout asks for one.
      ...(input.email ? { customer: { email: input.email, name: input.name } } : {}),
      return_url: input.returnUrl,
      metadata: input.metadata,
      subscription_data: { trial_period_days: input.trialDays },
      // Prices are in USD for everyone. With Dodo's adaptive currency on, a buyer would otherwise
      // see their own currency (INR from India); tax such as India's GST is still added on top.
      billing_currency: 'USD',
      // Prefilled fields are locked unless these are set; payers may want receipts at another address.
      feature_flags: { allow_currency_selection: false, allow_customer_editing_email: true, allow_customer_editing_name: true },
    });
    return { sessionId: out.session_id, url: out.checkout_url };
  }

  async getSubscription(subscriptionId: string): Promise<ProviderSubscription> {
    return toSubscription(await this.call<DodoSubscription>('GET', `/subscriptions/${encodeURIComponent(subscriptionId)}`));
  }

  async changePlan(subscriptionId: string, productId: string, opts: { when: PlanChangeTiming }): Promise<void> {
    await this.call('POST', `/subscriptions/${encodeURIComponent(subscriptionId)}/change-plan`, {
      product_id: productId,
      quantity: 1,
      on_payment_failure: 'prevent_change',
      // A change waiting for the next billing date blocks any other change (409) until it's dropped.
      cancel_scheduled_change_plan: true,
      ...prorationFor(opts.when),
    });
  }

  async cancelScheduledChange(subscriptionId: string): Promise<void> {
    await this.call('DELETE', `/subscriptions/${encodeURIComponent(subscriptionId)}/change-plan/scheduled`).catch((err) => {
      if (!(err instanceof DodoError && err.status === 404)) throw err;
    });
  }

  async setMetadata(subscriptionId: string, metadata: Record<string, string>): Promise<void> {
    await this.call('PATCH', `/subscriptions/${encodeURIComponent(subscriptionId)}`, { metadata });
  }

  async cancel(subscriptionId: string, opts: { immediately: boolean }): Promise<void> {
    await this.call('PATCH', `/subscriptions/${encodeURIComponent(subscriptionId)}`, opts.immediately ? { status: 'cancelled' } : { cancel_at_next_billing_date: true });
  }

  async portal(customerId: string, returnUrl: string): Promise<{ url: string }> {
    const out = await this.call<{ link: string }>('POST', `/customers/${encodeURIComponent(customerId)}/customer-portal/session?return_url=${encodeURIComponent(returnUrl)}`);
    return { url: out.link };
  }

  verifyWebhook(headers: Record<string, string | undefined>, rawBody: string, now: Date): BillingWebhook | null {
    if (!verifyStandardWebhook(this.config.webhookSecret, headers, rawBody, now)) return null;
    let body: { type?: unknown; timestamp?: unknown; data?: Record<string, unknown> };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return null;
    }
    if (typeof body.type !== 'string' || !body.data || typeof body.data !== 'object') return null;
    const data = body.data;
    const isSubscription = data.payload_type === 'Subscription' || body.type.startsWith('subscription.');
    const timestamp = typeof body.timestamp === 'string' ? new Date(body.timestamp) : new Date(Number(headers['webhook-timestamp']) * 1000);
    return {
      id: headers['webhook-id']!,
      type: body.type,
      timestamp: Number.isNaN(timestamp.getTime()) ? now : timestamp,
      subscription: isSubscription ? toSubscription(data as unknown as DodoSubscription) : null,
      subscriptionId: typeof data.subscription_id === 'string' ? data.subscription_id : null,
      raw: body,
    };
  }
}

function prorationFor(when: PlanChangeTiming): { proration_billing_mode: string; effective_at?: string } {
  switch (when) {
    case 'trial':
      // In a trial nothing is charged and the trial keeps running (any other mode ends it).
      return { proration_billing_mode: 'do_not_bill' };
    case 'now':
      // The difference for the rest of the period, at once. A move to a longer interval
      // (monthly to yearly) starts a new period instead: the year less the unused month.
      return { proration_billing_mode: 'prorated_immediately_keep_cycle' };
    case 'next_billing_date':
      // Dodo allows only full_immediately with effective_at next_billing_date (422 otherwise): the new
      // price is charged in full at the next billing date, nothing now.
      return { proration_billing_mode: 'full_immediately', effective_at: 'next_billing_date' };
  }
}

interface DodoSubscription {
  subscription_id: string;
  status: string;
  product_id: string;
  customer?: { customer_id?: string } | null;
  next_billing_date?: string | null;
  previous_billing_date?: string | null;
  cancel_at_next_billing_date?: boolean | null;
  metadata?: Record<string, unknown> | null;
  scheduled_change?: { product_id: string; effective_at: string } | null;
}

function toSubscription(s: DodoSubscription): ProviderSubscription {
  const date = (v: string | null | undefined) => (v ? new Date(v) : null);
  const metadata: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.metadata ?? {})) if (v !== null && v !== undefined) metadata[k] = String(v);
  return {
    subscriptionId: s.subscription_id,
    customerId: s.customer?.customer_id ?? null,
    productId: s.product_id,
    status: s.status,
    previousBillingDate: date(s.previous_billing_date),
    nextBillingDate: date(s.next_billing_date),
    cancelAtNextBillingDate: Boolean(s.cancel_at_next_billing_date),
    metadata,
    scheduledChange: s.scheduled_change === undefined ? undefined : s.scheduled_change ? { productId: s.scheduled_change.product_id, effectiveAt: new Date(s.scheduled_change.effective_at) } : null,
  };
}

/**
 * Standard Webhooks (standardwebhooks.com), which Dodo uses: an HMAC-SHA256 of
 * `{webhook-id}.{webhook-timestamp}.{body}` with the base64 secret after `whsec_`, sent as one or
 * more space-separated `v1,<base64>` values. Timestamps more than 5 minutes off are refused.
 */
export function verifyStandardWebhook(secret: string, headers: Record<string, string | undefined>, rawBody: string, now: Date): boolean {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const signatures = headers['webhook-signature'];
  if (!id || !timestamp || !signatures || !secret) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now.getTime() - seconds * 1000) > TOLERANCE_MS) return false;
  const expected = signWebhook(secret, id, timestamp, rawBody);
  return signatures.split(' ').some((part) => {
    const [version, value] = part.split(',');
    if (version !== 'v1' || !value) return false;
    const a = Buffer.from(value);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

/** The base64 signature for one webhook; the simulator's fake signs with it too. */
export function signWebhook(secret: string, id: string, timestamp: string, rawBody: string): string {
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret, 'base64');
  return createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64');
}
