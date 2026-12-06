---
title: Delayed jobs
path: /docs/jobs/delays
---

# Delayed jobs

Delay a job by a duration or schedule it for an exact time.

```ts
// in 10 minutes
await sendReminder.enqueue({ userId }, { delay: "10m" });

// at an exact time
await sendReminder.enqueue({ userId }, { runAt: new Date("2026-11-01T09:00:00Z") });
```

```python
from datetime import datetime, timezone

send_reminder.enqueue({"user_id": user_id}, delay="10m")
send_reminder.enqueue({"user_id": user_id}, run_at=datetime(2026, 11, 1, 9, tzinfo=timezone.utc))
```

Durations accept `s`, `m`, `h` and `d` units (`"90s"`, `"2h"`, `"7d"`). In TypeScript a number is read as milliseconds; in Python a number is read as seconds, or pass a `timedelta`.

## Limits

- The maximum delay is **30 days**. A longer delay or a `runAt` more than 30 days ahead fails with `HOPPER_E_DELAY_TOO_LONG`. For longer horizons, store the date in your database and use a daily [cron schedule](/docs/schedules/cron) to enqueue jobs that are due.
- A `runAt` in the past is accepted and runs right away.
- `run_at` values without a time zone are rejected in Python; always pass an aware `datetime`.

## Precision

A delayed job becomes ready at its scheduled time and normally starts within one second, if a worker has free capacity. Delays are not a hard real-time guarantee: queue backlog, priorities, rate limits and concurrency limits can make a job start later.

## Changing or cancelling a delayed job

You cannot change the run time of a job after it is enqueued. Cancel it and enqueue a new one:

```ts
await hopper.jobs.cancel(jobId);
```

Delayed jobs are shown in the dashboard under **Runs** with the status `delayed`, and can be cancelled or started immediately with **Run now**.

## Delays and retries

The `delay` only applies to the first attempt. Delays between retries are controlled by [backoff](/docs/jobs/retries).
