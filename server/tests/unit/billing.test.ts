import { describe, expect, it } from 'vitest';
import { DodoBilling, signWebhook, verifyStandardWebhook } from '../../src/adapters/billing/dodo';
import { answerMonth, changeTiming, limitsOf } from '../../src/core/billing';
import { FAKE_DODO_PRODUCTS, FAKE_DODO_SECRET } from '../../src/fakes/fakeDodo';

const now = new Date('2026-11-18T10:00:00Z');
const ts = String(Math.floor(now.getTime() / 1000));
const body = JSON.stringify({ type: 'subscription.active', timestamp: now.toISOString(), data: { payload_type: 'Subscription', subscription_id: 'sub_1', status: 'active', product_id: 'prod_team_m', metadata: { workspaceId: 'ws-1' } } });
const headers = (sig: string, timestamp = ts) => ({ 'webhook-id': 'wh_1', 'webhook-timestamp': timestamp, 'webhook-signature': sig });

describe('Standard Webhooks signatures (Dodo)', () => {
  const good = `v1,${signWebhook(FAKE_DODO_SECRET, 'wh_1', ts, body)}`;

  it('accepts a good signature, also among several', () => {
    expect(verifyStandardWebhook(FAKE_DODO_SECRET, headers(good), body, now)).toBe(true);
    expect(verifyStandardWebhook(FAKE_DODO_SECRET, headers(`v1,AAAA ${good}`), body, now)).toBe(true);
  });

  it('refuses a changed body, a wrong key, a missing header and an old timestamp', () => {
    expect(verifyStandardWebhook(FAKE_DODO_SECRET, headers(good), body.replace('ws-1', 'ws-2'), now)).toBe(false);
    expect(verifyStandardWebhook(`whsec_${Buffer.from('other').toString('base64')}`, headers(good), body, now)).toBe(false);
    expect(verifyStandardWebhook(FAKE_DODO_SECRET, { 'webhook-id': 'wh_1', 'webhook-timestamp': ts }, body, now)).toBe(false);
    const old = String(Number(ts) - 6 * 60);
    expect(verifyStandardWebhook(FAKE_DODO_SECRET, headers(`v1,${signWebhook(FAKE_DODO_SECRET, 'wh_1', old, body)}`, old), body, now)).toBe(false);
    expect(verifyStandardWebhook(FAKE_DODO_SECRET, headers(`v2,${signWebhook(FAKE_DODO_SECRET, 'wh_1', ts, body)}`), body, now)).toBe(false);
  });

  it('reads the subscription out of a verified webhook', () => {
    const dodo = new DodoBilling({ apiKey: 'k', webhookSecret: FAKE_DODO_SECRET, mode: 'test', products: FAKE_DODO_PRODUCTS });
    const hook = dodo.verifyWebhook(headers(good), body, now);
    expect(hook?.subscription).toMatchObject({ subscriptionId: 'sub_1', status: 'active', metadata: { workspaceId: 'ws-1' } });
    expect(dodo.planOf('prod_team_m')).toEqual({ plan: 'team', interval: 'month' });
    expect(dodo.planOf('prod_growth_y')).toEqual({ plan: 'growth', interval: 'year' });
    expect(dodo.planOf('prod_unknown')).toBeNull();
  });

  it('reads a waiting plan change, and tells "none" apart from "not said"', () => {
    const dodo = new DodoBilling({ apiKey: 'k', webhookSecret: FAKE_DODO_SECRET, mode: 'test', products: FAKE_DODO_PRODUCTS });
    const read = (data: Record<string, unknown>) => {
      const raw = JSON.stringify({ type: 'subscription.updated', timestamp: now.toISOString(), data: { payload_type: 'Subscription', subscription_id: 'sub_1', status: 'active', product_id: 'prod_growth_m', ...data } });
      return dodo.verifyWebhook(headers(`v1,${signWebhook(FAKE_DODO_SECRET, 'wh_1', ts, raw)}`), raw, now)!.subscription!.scheduledChange;
    };
    expect(read({ scheduled_change: { id: 'scp_1', product_id: 'prod_team_m', quantity: 1, effective_at: '2026-12-18T10:00:00Z', created_at: now.toISOString(), addons: [] } })).toEqual({ productId: 'prod_team_m', effectiveAt: new Date('2026-12-18T10:00:00Z') });
    expect(read({ scheduled_change: null })).toBeNull();
    expect(read({})).toBeUndefined();
  });
});

describe('when a plan change takes effect', () => {
  const at = (plan: string, interval: string) => ({ plan, interval });

  it('is free and at once during the trial', () => {
    expect(changeTiming(at('growth', 'year'), at('team', 'month'), true)).toBe('trial');
    expect(changeTiming(at('team', 'month'), at('growth', 'year'), true)).toBe('trial');
  });

  it('charges now for a bigger plan or a longer interval', () => {
    expect(changeTiming(at('team', 'month'), at('growth', 'month'), false)).toBe('now');
    expect(changeTiming(at('team', 'month'), at('team', 'year'), false)).toBe('now');
    // Cheaper a month, but a year paid at once: a longer interval is charged now.
    expect(changeTiming(at('growth', 'month'), at('team', 'year'), false)).toBe('now');
  });

  it('waits for the next billing date for a smaller plan or a shorter interval', () => {
    expect(changeTiming(at('growth', 'month'), at('team', 'month'), false)).toBe('next_billing_date');
    expect(changeTiming(at('team', 'year'), at('team', 'month'), false)).toBe('next_billing_date');
    // Bigger, but monthly: the paid year is kept, so it waits too (Dodo refuses to keep the cycle).
    expect(changeTiming(at('team', 'year'), at('growth', 'month'), false)).toBe('next_billing_date');
  });
});

describe('the answer month', () => {
  const at = (s: string) => new Date(s);

  it('is the billing period of a monthly plan', () => {
    const sub = { interval: 'month', periodStart: at('2026-11-10T00:00:00Z'), periodEnd: at('2026-12-10T00:00:00Z'), createdAt: at('2026-11-10T00:00:00Z') };
    expect(answerMonth(sub, at('2026-11-20T00:00:00Z'))).toEqual({ start: sub.periodStart, end: sub.periodEnd });
  });

  it('resets every month inside a yearly plan, on the day it started', () => {
    const sub = { interval: 'year', periodStart: at('2026-03-10T08:00:00Z'), periodEnd: at('2027-03-10T08:00:00Z'), createdAt: at('2026-03-10T08:00:00Z') };
    expect(answerMonth(sub, at('2026-11-18T00:00:00Z'))).toEqual({ start: at('2026-11-10T08:00:00Z'), end: at('2026-12-10T08:00:00Z') });
    expect(answerMonth(sub, at('2026-11-10T07:59:00Z'))).toEqual({ start: at('2026-10-10T08:00:00Z'), end: at('2026-11-10T08:00:00Z') });
    expect(answerMonth(sub, at('2026-12-10T08:00:00Z'))).toEqual({ start: at('2026-12-10T08:00:00Z'), end: at('2027-01-10T08:00:00Z') });
  });

  it('keeps a start on the 31st inside short months', () => {
    const sub = { interval: 'year', periodStart: at('2026-01-31T00:00:00Z'), periodEnd: at('2027-01-31T00:00:00Z'), createdAt: at('2026-01-31T00:00:00Z') };
    expect(answerMonth(sub, at('2026-02-28T12:00:00Z'))).toEqual({ start: at('2026-02-28T00:00:00Z'), end: at('2026-03-31T00:00:00Z') });
  });

  it('uses Scale limits set by hand, and plan limits otherwise', () => {
    expect(limitsOf({ plan: 'team', answersLimit: null, communitiesLimit: null })).toEqual({ answers: 2_000, communities: 1 });
    expect(limitsOf({ plan: 'growth', answersLimit: null, communitiesLimit: null })).toEqual({ answers: 5_000, communities: 3 });
    expect(limitsOf({ plan: 'scale', answersLimit: 20_000, communitiesLimit: 8 })).toEqual({ answers: 20_000, communities: 8 });
  });
});
