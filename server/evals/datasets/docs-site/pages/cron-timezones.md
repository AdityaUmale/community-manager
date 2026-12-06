---
title: Time zones in cron
path: /docs/schedules/timezones
---

# Time zones in cron

By default, cron expressions are evaluated in **UTC**. Set `timezone` to any IANA time zone name to run in local time:

```ts
hopper.schedule({ name: "morning-digest", cron: "0 8 * * *", timezone: "Europe/Berlin", job: digest });
```

```python
hopper.schedule(name="morning-digest", cron="0 8 * * *", timezone="Asia/Kolkata", job=digest)
```

Use IANA names like `America/Los_Angeles`, `Europe/London` or `Asia/Tokyo`. Abbreviations such as `PST`, `IST` or `CET` are rejected with `HOPPER_E_INVALID_TIMEZONE`, because they are ambiguous and do not track daylight saving time. Fixed offsets are allowed as `Etc/GMT-5` style names, but note the inverted sign convention of the `Etc/` zones.

## Daylight saving time

When a schedule's time zone changes its clocks:

- **Spring forward (an hour is skipped):** runs due in the skipped hour run once, at the first valid minute after the change. For example, a `30 2 * * *` schedule in `America/New_York` runs at 03:00 on the day clocks jump from 02:00 to 03:00.
- **Fall back (an hour repeats):** runs due in the repeated hour run **once**, on the first occurrence.

Schedules with `*` or step values in the hour field (such as `0 * * * *`) run once per real hour, so on fall-back days they run 25 times and on spring-forward days 23 times.

## Per-customer time zones

A schedule has one time zone. To send something at 9 AM in each user's local time, use one hourly schedule that finds the users whose local time is 9 AM and enqueues a job per user, or enqueue each user's job with `runAt`.

## In the dashboard

The **Schedules** page shows each schedule's next 5 run times in the schedule's time zone, and in your browser's time zone on hover. A display bug that showed UTC instead of the schedule's zone was fixed in v2.9.1.

## Changing a time zone

Changing `timezone` in code and syncing takes effect from the next run. Runs already enqueued are not moved.
