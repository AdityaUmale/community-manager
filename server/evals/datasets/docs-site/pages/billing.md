---
title: Billing and plans
path: /docs/account/billing
---

# Billing and plans

See the [pricing page](/pricing) for a summary of plans. This page explains how billing works.

## Plans

| Plan | Price | Included runs per month | Overage |
|---|---|---|---|
| Free | $0 | 10,000 | Not available (hard cap) |
| Pro | $29 / month | 1,000,000 | $0.20 per 10,000 runs |
| Team | $99 / month | 5,000,000 | $0.15 per 10,000 runs |
| Enterprise | Custom | Custom | Custom |

Each attempt is one run. See [What counts as a run](/docs/limits#what-counts-as-a-run).

## Free trial

New organizations can try Pro free for **14 days**, with no credit card. At the end of the trial you return to Free unless you add a card.

## Annual billing

Pay yearly and get two months free: Pro is $290 per year and Team is $990 per year. Included runs are still counted per month.

## Paying

Hopper bills through Stripe. Pro and Team are paid by credit or debit card. Enterprise can pay by invoice (bank transfer or ACH) with net-30 terms.

Invoices are emailed to the billing email and are available under **Settings → Billing → Invoices**. To add a VAT ID or company address to invoices, edit **Billing details**; changes apply to future invoices.

## Changing plans

- **Upgrades** take effect immediately. You pay a prorated amount for the rest of the billing period.
- **Downgrades** take effect at the end of the current billing period. If you use more than the lower plan allows (for example 120 schedules when downgrading to Pro's 100), you must remove the extra before the downgrade.
- Only the organization **Owner** can change plans or payment methods.

## Overage and spend caps

On Pro and Team, runs over the included amount are billed at the end of the month. To avoid surprises, set a **spend cap** in **Settings → Billing → Usage**. When overage reaches the cap, new enqueues fail with `HOPPER_E_QUOTA_EXCEEDED` until the next billing period, the same as on Free. You get emails at 50%, 80% and 100% of included runs.

## Cancelling

Downgrade to Free under **Settings → Billing**. Your paid plan stays active until the end of the period you paid for. Hopper doesn't give prorated refunds for partial months.

## Questions

Email billing@hopper.dev.
