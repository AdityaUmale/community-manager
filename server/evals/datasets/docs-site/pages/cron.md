---
title: Cron schedules
path: /docs/schedules/cron
---

# Cron schedules

A schedule enqueues a job on a recurring cron expression.

```ts
import { dailyReport } from "./jobs/daily-report";

hopper.schedule({
  name: "daily-report",
  cron: "0 9 * * 1-5",          // 09:00 Monday to Friday
  job: dailyReport,
  payload: { format: "pdf" },
  timezone: "America/New_York",  // default "UTC"
});
```

```python
hopper.schedule(
    name="daily-report",
    cron="0 9 * * 1-5",
    job=daily_report,
    payload={"format": "pdf"},
    timezone="America/New_York",
)
```

## Syncing schedules

Schedules defined in code are synced when a worker or push endpoint starts. You can also sync from CI:

```bash
hopper schedules sync --env prod
```

Schedules that are in Hopper but no longer in your code are **not** deleted automatically; the dashboard flags them as *orphaned*. Remove them with `hopper schedules delete <name>` or pass `--prune` to `sync`.

## Syntax

Hopper uses standard 5-field cron: minute, hour, day of month, month, day of week.

```
┌ minute (0-59)
│ ┌ hour (0-23)
│ │ ┌ day of month (1-31)
│ │ │ ┌ month (1-12)
│ │ │ │ ┌ day of week (0-6, Sunday = 0)
* * * * *
```

Shortcuts: `@hourly`, `@daily`, `@weekly`, `@monthly`.

- The minimum interval is **1 minute**. A 6-field expression with seconds fails with `HOPPER_E_INVALID_CRON`.
- Each run gets a payload plus `ctx.scheduledAt`, the time it was due.

## Overlap

If the previous run is still going when the next one is due, the `overlap` option decides:

| `overlap` | Behaviour |
|---|---|
| `"skip"` (default) | Skip the new run and record it as skipped |
| `"allow"` | Start the new run anyway |
| `"queue"` | Queue the new run until the previous one ends |

## Pausing

Pause a schedule in the dashboard under **Schedules**, or:

```bash
hopper schedules pause daily-report
hopper schedules resume daily-report
```

Runs missed while a schedule is paused are not backfilled. If Hopper itself misses a run (for example during an incident), it runs once as soon as possible and fires a `schedule.missed` webhook.

## Limits per plan

Free 5 schedules, Pro 100, Team 500, Enterprise unlimited. Limits count active schedules across all environments.

See [Time zones in cron](/docs/schedules/timezones) for daylight saving time details.
