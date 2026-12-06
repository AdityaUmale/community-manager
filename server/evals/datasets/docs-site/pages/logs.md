---
title: Logs
path: /docs/observability/logs
---

# Logs

Use `ctx.log` inside a handler to write structured logs that show up on the run in the dashboard.

```ts
run: async (payload, ctx) => {
  ctx.log.info("charging card", { invoiceId: payload.invoiceId, amount: 4900 });
  ctx.log.warn("card expires soon");
  ctx.log.error("charge failed", { code: "card_declined" });
}
```

```python
def handler(payload, ctx):
    ctx.log.info("charging card", invoice_id=payload["invoice_id"], amount=4900)
```

Levels are `debug`, `info`, `warn` and `error`. `debug` logs are dropped unless the job has `logLevel: "debug"` (TypeScript) or `log_level="debug"` (Python).

## console.log and print

- **Pull workers:** `console.log` (TypeScript) and `print` / the `logging` module (Python) are captured during a run and attached to it, at `info` level. Python `logging` records keep their level.
- **Push endpoints:** stdout is **not** captured. Your platform (for example Vercel) keeps it in its own logs. Use `ctx.log` for logs you want in Hopper.

## Limits

- One log line can be up to 16 KB; longer lines are truncated.
- One run can store up to 1 MB of logs. After that, Hopper keeps the first 512 KB and the last 512 KB and adds a *truncated* marker.

## Retention

| Plan | Log and run history retention |
|---|---|
| Free | 1 day |
| Pro | 7 days |
| Team | 30 days |
| Enterprise | 90 days (configurable up to 400 days) |

Retention applies to runs, their payloads, results and logs. Dead-lettered jobs are kept for 14 days regardless of plan, but their logs follow the table above.

## Searching and exporting

Search logs for one run in the dashboard. To read logs from a terminal:

```bash
hopper runs logs job_01J9Z...
```

## Log drains (Team and Enterprise)

Send all job logs to your own provider in near real time. Supported destinations: Datadog, Axiom, Better Stack, and any HTTPS endpoint (JSON lines). Set them up in **Settings → Log drains**. Each log line includes `jobId`, `jobName`, `attempt`, `queue` and `environment`.

## Sensitive data

Don't log secrets or full payloads with personal data. Hopper doesn't scrub log contents. Fields named `password`, `token`, `secret` or `authorization` are masked in `ctx.log` metadata by default (v2.7.2+).
