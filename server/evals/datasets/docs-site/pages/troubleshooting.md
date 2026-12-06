---
title: Troubleshooting and error codes
path: /docs/troubleshooting
---

# Troubleshooting and error codes

Every Hopper error has a stable code. The SDKs throw `HopperError` (TypeScript) or `hopper.HopperError` (Python) with a `.code` property.

## Error codes

| Code | HTTP | Meaning and fix |
|---|---|---|
| `HOPPER_E_UNAUTHORIZED` | 401 | API key missing, revoked, or from another region. Check `HOPPER_API_KEY` and `HOPPER_REGION`. |
| `HOPPER_E_FORBIDDEN` | 403 | The key's scope doesn't allow this. `enqueue` keys can't run workers. |
| `HOPPER_E_ENV_MISMATCH` | — | The `environment` option doesn't match the key prefix. |
| `HOPPER_E_PAYLOAD_TOO_LARGE` | 413 | Payload or result over 512 KB. Store the data in S3 or similar and pass a reference. |
| `HOPPER_E_INVALID_PAYLOAD` | 422 | Payload failed the job's schema, or isn't valid JSON. |
| `HOPPER_E_INVALID_OPTIONS` | 422 | An option is out of range, such as `retries: 30` or a timeout above your plan's max. |
| `HOPPER_E_BATCH_TOO_LARGE` | 422 | More than 1,000 jobs in one `enqueueMany`. Split the batch. |
| `HOPPER_E_DELAY_TOO_LONG` | 422 | Delay or `runAt` more than 30 days ahead. |
| `HOPPER_E_INVALID_CRON` | 422 | Bad cron expression, often a 6-field expression with seconds. |
| `HOPPER_E_INVALID_TIMEZONE` | 422 | Not an IANA time zone name. Use `America/New_York`, not `EST`. |
| `HOPPER_E_JOB_NOT_FOUND` | 404 | No worker has registered a job with this name in this environment. |
| `HOPPER_E_QUOTA_EXCEEDED` | 402 | Free plan run cap or your spend cap reached. |
| `HOPPER_E_RATE_LIMITED` | 429 | Too many API requests. SDKs retry with `Retry-After`. |
| `HOPPER_E_TIMEOUT` | — | The job ran past its timeout. The attempt is retried. |
| `HOPPER_E_ENDPOINT_TIMEOUT` | — | Your push endpoint didn't respond before the platform killed it. |
| `HOPPER_E_WORKER_HEARTBEAT_LOST` | — | No heartbeat from the worker for 60 seconds (crash, OOM kill, network). The attempt is retried. |
| `HOPPER_E_SIGNATURE_INVALID` | 401 | Webhook or push signature doesn't match. Usually the body was parsed before verifying. |
| `HOPPER_E_UNSUPPORTED_RUNTIME` | — | The SDK is running on an unsupported runtime, such as the Edge runtime or Cloudflare Workers. |

## Common problems

### Jobs stay `queued` forever

1. Is a worker running and connected? Check **Queues → Workers**.
2. Is the worker using a key for the **same environment** as the producer? A `hp_dev_` worker never sees `prod` jobs.
3. Is the worker listening to the right queue? Check `--queues`.
4. Is the queue paused, or is a concurrency key at its limit? The run page shows the reason.

### `HOPPER_E_JOB_NOT_FOUND` when enqueueing by name

The producer enqueued a name that no worker has registered yet. Start a worker that includes the job at least once, or check for typos. Names are case-sensitive.

### Jobs run twice

Hopper delivers at least once. A job can run twice if a worker lost its heartbeat but kept running. Make handlers idempotent; see [Idempotency](/docs/jobs/idempotency).

### Worker keeps getting `HOPPER_E_WORKER_HEARTBEAT_LOST`

Usually the process is blocked. A CPU-heavy sync loop in Node.js blocks the event loop and stops heartbeats. Move CPU work to a worker thread, or `await` regularly. In Python, a sync handler that holds the GIL in a C extension for over 60 seconds can do the same.

### Python worker hangs on shutdown

Fixed in hopper-py 2.9.1: a reconnect loop could keep the worker alive after `SIGTERM`. Upgrade with `pip install -U hopper-py`.

### Still stuck?

Check https://status.hopper.dev, ask in Discord, or email support@hopper.dev with your project slug and a job ID.
