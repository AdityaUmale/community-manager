---
title: Pricing
path: /pricing
---

# Pricing

Simple plans that grow with you. Every plan includes the full job engine: retries, delays, cron, concurrency keys, rate limits, priorities, the dead-letter queue and webhooks.

## Free — $0

For side projects and trying Hopper.

- 10,000 runs per month (hard cap)
- 5 concurrent runs
- 5 cron schedules
- 1 day of logs
- 2 team members
- Max job timeout 1 hour
- `us-east` region
- Email alerts
- Community support on Discord

## Pro — $29 / month

For production apps.

- 1,000,000 runs per month included, then $0.20 per 10,000
- 50 concurrent runs
- 100 cron schedules
- 7 days of logs
- 5 team members
- Job timeout up to 6 hours
- `us-east` or `eu-west` (beta)
- Slack alerts
- Email support
- 14-day free trial, no card needed

## Team — $99 / month

For teams with several services and higher volume.

- 5,000,000 runs per month included, then $0.15 per 10,000
- 200 concurrent runs
- 500 cron schedules
- 30 days of logs
- 20 team members (Viewers are free)
- OpenTelemetry metrics export and log drains
- PagerDuty and webhook alerts
- SOC 2 Type II report
- Priority email support, with a response within 1 business day

## Enterprise — custom pricing

For companies with security and compliance needs.

- Custom runs, concurrency and limits
- **SAML SSO and SCIM**
- **Audit logs** (1 year)
- 90+ days of logs
- Custom environments
- Pay by invoice
- Dedicated Slack channel with our engineers

Contact sales@hopper.dev.

## Billing FAQ

**What is a run?** One attempt of a job. A job that is retried twice and then succeeds is 3 runs.

**Is there a discount for yearly billing?** Yes, two months free: $290 per year for Pro and $990 per year for Team.

**Can I self-host Hopper to save costs?** No. Hopper is only available as a hosted service.

**Do dev and staging count?** Yes, runs in all environments count. The local dev server (`hopper dev`) is free.

More details: [Billing and plans](/docs/account/billing).
