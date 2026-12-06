---
title: Dashboard
path: /docs/dashboard
---

# Dashboard

The Hopper dashboard is at https://app.hopper.dev (or https://app.eu-west.hopper.dev for `eu-west` projects). Use the switcher in the top-left corner to change project and environment.

## Pages

### Runs

A live list of jobs and their status: `queued`, `delayed`, `running`, `succeeded`, `failed`, `dead_lettered`, `cancelled`. Click a run to see its payload, result, each attempt with errors and stack traces, logs, and child jobs.

Search by job ID, job name, tag or idempotency key. Searching inside payload contents is not supported.

Actions on a run: **Replay**, **Cancel**, **Run now** (for delayed jobs) and **Copy as CLI command**.

### Queues

Every queue with its depth, oldest waiting job, throughput and concurrency limit. You can pause a queue: workers stop taking jobs from it, and enqueues still succeed.

### Schedules

All cron schedules with their next 5 run times, last run status, and pause/resume buttons. Orphaned schedules (no longer in code) are flagged.

### Dead letter

The [dead-letter queue](/docs/jobs/dead-letter-queue), with bulk replay and **Edit & replay**.

### Metrics

Charts for throughput, failure rate, duration (p50/p95/p99) and queue depth. Free plans see the last 24 hours; paid plans see up to your log retention. See [Metrics](/docs/observability/metrics).

### Alerts

Create and manage [alert rules](/docs/observability/alerts).

### Settings

API keys, webhooks, push endpoints, team members, billing, and (Enterprise) SSO and audit logs.

## Bulk actions

Select up to 1,000 runs at a time to cancel or replay.

## Sharing a run

Every run has a stable URL like `https://app.hopper.dev/p/acme/prod/runs/job_01J9Z...`. Only members of your organization can open it.

## Keyboard shortcuts

Press `?` to see shortcuts. `g r` goes to Runs, `g q` to Queues, `/` focuses search, and `e` switches environment.
