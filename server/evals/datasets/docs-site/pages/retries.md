---
title: Retries and backoff
path: /docs/jobs/retries
---

# Retries and backoff

When a handler throws an error, times out, or its worker stops sending heartbeats, the attempt fails and Hopper retries the job.

## Defaults

- **Retries:** 3, which means up to 4 attempts in total. (Before v2.0.0 the default was 5.)
- **Maximum:** 25 retries. Higher values fail with `HOPPER_E_INVALID_OPTIONS`.
- **Backoff:** exponential, starting at 10 seconds, doubling each time, capped at 1 hour, with ±20% jitter.

With the defaults, retries happen roughly 10 s, 20 s and 40 s after each failure.

## Configuring

```ts
hopper.job({
  name: "sync-crm",
  retries: 10,
  backoff: { type: "exponential", base: "30s", max: "2h" },
  run: async (payload, ctx) => { /* ... */ },
});
```

```python
@hopper.job(name="sync-crm", retries=10, backoff={"type": "exponential", "base": "30s", "max": "2h"})
def sync_crm(payload, ctx): ...
```

Backoff types:

| Type | Delay before retry *n* |
|---|---|
| `exponential` | `base × 2^(n-1)`, capped at `max` |
| `linear` | `base × n`, capped at `max` |
| `fixed` | always `base` |

The `max` cap can be at most 24 hours. Set `jitter: false` to turn jitter off.

## Stop retrying

Throw a non-retryable error when retrying cannot help, for example on a validation error:

```ts
import { NonRetryableError } from "@hopper/sdk";
throw new NonRetryableError("user not found");
```

```python
from hopper import NonRetryableError
raise NonRetryableError("user not found")
```

The job fails right away and goes to the [dead-letter queue](/docs/jobs/dead-letter-queue).

## Retry at a specific time

If an upstream API tells you when to come back, throw `RetryAfterError`:

```ts
throw new RetryAfterError("rate limited by Stripe", { delay: "45s" });
```

```python
raise RetryAfterError("rate limited by Stripe", delay="45s")
```

This still counts as one attempt.

## After the last retry

When all attempts fail, the job's status becomes `failed`, a `job.failed` webhook fires, and the job moves to the dead-letter queue (unless `deadLetter: false`). Each attempt and its error are shown in the dashboard.

## Manual retries

Retry any failed or dead-lettered job from the dashboard, or with `hopper dlq retry <job-id>`. A manual retry starts a fresh set of attempts.
