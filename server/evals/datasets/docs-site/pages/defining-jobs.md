---
title: Defining jobs
path: /docs/jobs/defining-jobs
---

# Defining jobs

A job is a named handler function plus options. You define jobs in your code; Hopper learns about them when a worker or push endpoint starts.

## TypeScript

```ts
export const resizeImage = hopper.job({
  name: "resize-image",          // required, unique per environment
  queue: "images",               // default: "default"
  retries: 3,                    // default 3, max 25
  timeout: "5m",                 // default "15m", max "6h"
  priority: 5,                   // default 5, range 1-10
  run: async (payload: { url: string; width: number }, ctx) => {
    const out = await sharp(await fetchImage(payload.url)).resize(payload.width).toBuffer();
    return { bytes: out.length };
  },
});
```

## Python

```python
@hopper.job(name="resize-image", queue="images", retries=3, timeout="5m", priority=5)
async def resize_image(payload, ctx):
    data = await fetch_image(payload["url"])
    return {"bytes": len(resize(data, payload["width"]))}
```

## Naming rules

- Job names: up to 128 characters, lowercase letters, digits, `-`, `_` and `.`.
- Queue names: up to 64 characters, same characters.
- A job name must be unique within an environment. If two different handlers register the same name, the second worker logs a warning and Hopper routes jobs to whichever worker asks first, so avoid it.

## The context object

The handler receives `ctx` as its second argument:

| Field (TS / Python) | What it is |
|---|---|
| `ctx.jobId` / `ctx.job_id` | The job ID, for example `job_01J9Z...` |
| `ctx.attempt` | Attempt number, starting at 1 |
| `ctx.log` | Structured logger, see [Logs](/docs/observability/logs) |
| `ctx.signal` (TS) / `ctx.cancelled` (Python) | Set when the job is cancelled or times out |
| `ctx.enqueue()` | Enqueue a child job, linked to this run in the dashboard |

## Return values

Whatever the handler returns is stored as the run's result and shown in the dashboard. It must be JSON-serializable and at most 512 KB, the same limit as payloads.

## Payload types

Payloads must be JSON. Dates become ISO strings, and `undefined` fields are dropped. In TypeScript, the payload type of `run` is used to type-check `enqueue()` calls. For runtime validation, pass a schema:

```ts
import { z } from "zod";
hopper.job({ name: "resize-image", schema: z.object({ url: z.string().url(), width: z.number() }), run });
```

Invalid payloads are rejected at enqueue time with `HOPPER_E_INVALID_PAYLOAD`.
