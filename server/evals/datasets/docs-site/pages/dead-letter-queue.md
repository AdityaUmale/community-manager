---
title: Dead-letter queue
path: /docs/jobs/dead-letter-queue
---

# Dead-letter queue

When a job fails its last attempt, or throws a `NonRetryableError`, Hopper moves it to the **dead-letter queue (DLQ)** of its environment. Dead-lettered jobs keep their payload, every attempt's error and stack trace, and their logs, so you can fix the bug and replay them.

## Retention

Dead-lettered jobs are kept for **14 days** on all plans, then deleted. Their logs follow your plan's log retention, so on the Free plan (1 day of logs) a dead-lettered job keeps its payload and errors for 14 days but its logs only for 1 day.

## Viewing the DLQ

In the dashboard, open **Dead letter**. Filter by job name, queue, error code or date. With the CLI:

```bash
hopper dlq list --job send-welcome-email --limit 20
```

## Replaying jobs

Replay sends the job back to its queue with a fresh set of retries and the **original payload**.

- One job: click **Replay** on the job, or `hopper dlq retry job_01J9Z...`
- Many jobs: select them and click **Replay selected** (up to 1,000 at a time), or:

```bash
hopper dlq retry --all --job send-welcome-email --since 2026-10-01
```

To replay with a changed payload, use **Edit & replay** in the dashboard. This creates a new job; the original stays in the DLQ marked as *replayed*.

## Deleting

```bash
hopper dlq purge --job send-welcome-email
```

Purging cannot be undone.

## Turning the DLQ off

```ts
hopper.job({ name: "ping-analytics", deadLetter: false, run });
```

```python
@hopper.job(name="ping-analytics", dead_letter=False)
```

Failed jobs are then only kept as failed runs, for your plan's log retention.

## Notifications

A `job.dead_lettered` [webhook](/docs/webhooks) fires for each dead-lettered job. You can also set an [alert](/docs/observability/alerts) when the DLQ grows past a threshold, for example "more than 50 jobs in 1 hour".

## Limits

There is no limit on the number of jobs in the DLQ. Dead-lettered jobs don't count toward your monthly run quota; replays do.
