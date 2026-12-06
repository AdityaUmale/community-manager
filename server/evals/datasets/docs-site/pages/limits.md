---
title: Limits and quotas
path: /docs/limits
---

# Limits and quotas

## Jobs

| Limit | Value |
|---|---|
| Payload size | 512 KB (JSON, UTF-8) |
| Result (return value) size | 512 KB |
| Retries | Default 3, maximum 25 |
| Backoff cap (`max`) | 24 hours |
| Timeout | Default 15 minutes; max 6 hours (Free: 1 hour) |
| Delay | Max 30 days |
| Priority | 1–10, default 5 |
| Idempotency key | 255 characters, 24-hour window |
| Concurrency key | 255 characters |
| Tags | 10 per job, 64 characters each |
| Job name | 128 characters |
| Queue name | 64 characters |
| Batch enqueue | 1,000 jobs per request |
| Logs per run | 1 MB |

Payloads over 512 KB fail at enqueue with `HOPPER_E_PAYLOAD_TOO_LARGE`. Store large data (files, big JSON) in object storage such as S3 and pass a reference in the payload.

## Plan limits

| | Free | Pro | Team | Enterprise |
|---|---|---|---|---|
| Runs per month | 10,000 (hard cap) | 1,000,000 included | 5,000,000 included | Custom |
| Concurrent runs | 5 | 50 | 200 | Custom |
| Cron schedules | 5 | 100 | 500 | Unlimited |
| Log retention | 1 day | 7 days | 30 days | 90 days+ |
| Webhook endpoints per environment | 1 | 10 | 50 | Unlimited |
| Alert rules per environment | 3 | Unlimited | Unlimited | Unlimited |
| Team members | 2 | 5 | 20 | Unlimited |
| API requests per second | 20 | 200 | 1,000 | Custom |

## What counts as a run

Each **attempt** counts as one run. A job that succeeds on its third attempt uses 3 runs. Runs in all environments (dev, staging, prod) count. Runs on the local dev server (`hopper dev`) don't count.

## Hitting a limit

- **Free run cap:** further enqueues fail with `HOPPER_E_QUOTA_EXCEEDED` until the next month. Jobs already queued still run.
- **Paid plans:** there is no hard cap. Runs over the included amount are billed as overage (see [Billing](/docs/account/billing)), unless you set a spend cap.
- **Concurrency:** jobs wait in the queue. Nothing is dropped.
- **API requests:** HTTP 429 with `HOPPER_E_RATE_LIMITED` and `Retry-After`. The SDKs retry automatically.

## Raising limits

Plan limits go up by upgrading. Payload size, timeout and retry limits are the same on all paid plans; Enterprise customers can ask for higher limits. Email support@hopper.dev.
