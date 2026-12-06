---
title: Timeouts
path: /docs/jobs/timeouts
---

# Timeouts

Every attempt has a timeout. If the handler is still running when it expires, the attempt fails with `HOPPER_E_TIMEOUT` and is retried like any other failure.

## Defaults and limits

| | Value |
|---|---|
| Default timeout | 15 minutes |
| Maximum timeout (Pro, Team, Enterprise) | 6 hours |
| Maximum timeout (Free) | 1 hour |
| Minimum timeout | 1 second |

## Setting a timeout

```ts
hopper.job({ name: "generate-report", timeout: "2h", run });
```

```python
@hopper.job(name="generate-report", timeout="2h")
def generate_report(payload, ctx): ...
```

A timeout above your plan's maximum fails when the worker registers the job, with `HOPPER_E_INVALID_OPTIONS`.

## What happens on timeout

Hopper cannot stop code running on your worker. When the timeout expires:

1. Hopper marks the attempt as failed and schedules a retry.
2. The SDK aborts the handler's signal: `ctx.signal` is aborted in TypeScript, and `ctx.cancelled` becomes `True` in Python.
3. If your handler ignores the signal, it keeps running, but its result is discarded.

Pass the signal to anything that supports it:

```ts
run: async (payload, ctx) => {
  const res = await fetch(payload.url, { signal: ctx.signal });
}
```

```python
async def handler(payload, ctx):
    for page in pages:
        ctx.check_cancelled()  # raises if the job timed out or was cancelled
        await process(page)
```

## Push endpoints and serverless

On [push endpoints](/docs/concepts/workers), the effective timeout is the lower of the Hopper timeout and your platform's function limit. On Vercel, that is your function's `maxDuration`. If the platform kills the function first, the attempt fails with `HOPPER_E_ENDPOINT_TIMEOUT`.

## Long jobs

For work longer than 6 hours, split it into smaller jobs: for example, one job per 1,000 rows, enqueued by a parent job with `ctx.enqueue()`.
