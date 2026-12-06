---
title: Changelog
path: /changelog
---

# Changelog

Release notes for the Hopper platform, `@hopper/sdk`, `hopper-py` and `@hopper/cli`. SDK and CLI versions move together.

## v2.9.1 — September 29, 2026

**Fixes**
- `hopper-py`: fixed a reconnect loop that could keep a Python worker alive after `SIGTERM`, so deploys hung until the platform killed the process.
- Dashboard: the **Schedules** page showed next run times in UTC instead of the schedule's time zone.
- Dashboard: filtering the dead-letter queue by error code returned no results when the code contained an underscore.
- `@hopper/sdk`: `enqueueMany` now returns per-item errors in the same order as the input.

## v2.9.0 — September 15, 2026

**New**
- The Django integration (`hopper.django`) is now generally available, with `manage.py hopper_worker` and a Django admin page.
- `enqueue_many` in the Python SDK (batch enqueue up to 1,000 jobs).
- `hopper runs tail --json` prints runs as JSON lines.

**Fixes**
- Push endpoints returned HTTP 500 instead of 401 for requests with an expired signature timestamp.

## v2.8.0 — August 20, 2026

**New**
- Per-key rate limits: `rateLimit.key` lets you rate-limit per customer or per token.
- Shared rate-limit groups with `rateLimit.group`.

**Breaking**
- Removed the legacy `X-Hopper-Signature` webhook header, deprecated since v2.4.0. Use `Hopper-Signature`.

## v2.7.2 — July 30, 2026

**Fixes**
- `ctx.log` now masks fields named `password`, `token`, `secret` and `authorization`.
- Fixed a memory leak in long-running TypeScript workers that processed more than about 1 million jobs without restarting.
- The CLI no longer crashes on Windows when `HOME` is not set.

## v2.7.0 — July 8, 2026

**New**
- Priority aging: jobs waiting longer than 10 minutes gain +1 priority every 10 minutes.
- Alerts can now be snoozed from the Slack message.
- `--no-priority-aging` queue option.

## v2.6.0 — June 10, 2026

**New**
- `eu-west` region (Dublin) in public beta for Pro, Team and Enterprise plans.
- Dashboard at `app.eu-west.hopper.dev`.

**Fixes**
- Cron schedules with `@weekly` ran on Monday instead of Sunday.

## v2.5.0 — May 12, 2026

**New**
- OpenTelemetry metrics export over OTLP (Team and Enterprise).
- W3C trace context propagation from enqueue to run in both SDKs.
- New `hopper.queue.oldest_age` metric.

## v2.4.0 — April 7, 2026

**New**
- Webhook signatures now include a timestamp in the `Hopper-Signature` header to prevent replay attacks.
- Webhook secret rolling with a 24-hour overlap.

**Deprecated**
- `X-Hopper-Signature` header. It will be removed in a future release.

**Note:** API v1 and SDKs older than 2.0 stopped working on April 30, 2026.

## v2.3.0 — March 10, 2026

**New**
- `hopper dev --persist` keeps local dev server data between restarts.
- SOC 2 Type II audit completed.
- End-to-end payload encryption in both SDKs.

## v2.2.0 — February 11, 2026

**New**
- Concurrency keys: limit concurrent jobs per tenant, user or any key from the payload.
- `hopper queues set --concurrency` in the CLI.

**Fixes**
- Delayed jobs scheduled exactly at midnight UTC could start up to 60 seconds late.

## v2.1.0 — January 21, 2026

**New**
- Express push endpoints with `@hopper/sdk/express`.
- FastAPI router `hopper.fastapi.hopper_router`.
- Edit & replay in the dead-letter queue.

## v2.0.0 — January 6, 2026

**Breaking**
- New worker protocol over HTTPS long-polling. Workers on SDK 1.x must upgrade.
- Default retries changed from 5 to 3.
- Minimum Node.js version is now 18, minimum Python version is now 3.9.
- `attempts` option renamed to `retries` (and now counts retries, not total attempts).

**New**
- Dead-letter queue with replay.
- Idempotency keys.
