---
title: Alerts
path: /docs/observability/alerts
---

# Alerts

Alerts notify you when something goes wrong with your jobs. Create them in **Alerts → New alert rule**. Rules are per environment.

## Conditions

| Condition | Example |
|---|---|
| Failure rate | More than 5% of `sync-crm` runs failed in 15 minutes |
| Failed runs count | More than 20 failed runs in any job in 10 minutes |
| Dead-letter queue | More than 50 jobs dead-lettered in 1 hour |
| Queue backlog | Oldest waiting job in `emails` older than 5 minutes |
| Queue depth | More than 10,000 jobs waiting in `default` |
| Missed schedule | A cron schedule was missed or skipped because of overlap |
| No workers | No worker connected for a queue for 2 minutes |

Windows can be from 5 minutes to 24 hours.

## Channels

| Channel | Plans |
|---|---|
| Email | All plans |
| Slack | Pro, Team, Enterprise |
| PagerDuty | Team, Enterprise |
| Webhook (`alert.triggered` event) | Team, Enterprise |

Slack alerts post to a channel you choose when you connect the Hopper Slack app in **Settings → Integrations**. Microsoft Teams and Discord are not built-in channels; use the webhook channel to forward alerts to them.

## Behaviour

- An alert **fires** when its condition is true at a check (every minute).
- It **resolves** when the condition has been false for 5 minutes. You get a resolve notification on the same channel.
- While firing, it doesn't send again. Repeat notifications can be enabled every 30, 60 or 240 minutes.
- **Snooze** an alert for 1 hour, 4 hours or 24 hours from the dashboard or from the Slack message.

## Limits

Free plans can have up to 3 alert rules per environment. Paid plans have no limit.

## Example: alert on a stuck queue

1. Go to **Alerts → New alert rule**.
2. Condition: **Queue backlog**, queue `emails`, older than `5m`.
3. Channels: Slack `#ops-alerts`, and PagerDuty for `prod` only.
4. Save.

If your workers stop, the oldest job in `emails` ages and the alert fires within about 6 minutes.
