---
title: Enqueueing jobs
path: /docs/jobs/enqueueing
---

# Enqueueing jobs

## From a job definition

```ts
const { jobId } = await resizeImage.enqueue({ url, width: 800 });
```

```python
job = resize_image.enqueue({"url": url, "width": 800})
```

## By name

When the producer does not import the job code (for example, a Python service enqueueing a job that a TypeScript worker runs), enqueue by name:

```ts
await hopper.enqueue("resize-image", { url, width: 800 }, { queue: "images" });
```

```python
hopper.enqueue("resize-image", {"url": url, "width": 800}, queue="images")
```

Producers and workers can use different languages. Payloads are plain JSON.

## Enqueue options

| Option (TS / Python) | Description |
|---|---|
| `delay` | Run after a duration, for example `"10m"`. See [Delays](/docs/jobs/delays). |
| `runAt` / `run_at` | Run at a specific time |
| `priority` | 1–10, overrides the job's default |
| `idempotencyKey` / `idempotency_key` | Skip duplicates for 24 hours. See [Idempotency](/docs/jobs/idempotency). |
| `queue` | Override the queue |
| `tags` | Up to 10 string tags, searchable in the dashboard |

## Batch enqueue

Send up to **1,000 jobs** in one request:

```ts
await resizeImage.enqueueMany(images.map((img) => ({ payload: { url: img.url, width: 800 } })));
```

```python
resize_image.enqueue_many([{"payload": {"url": u, "width": 800}} for u in urls])
```

More than 1,000 items fails with `HOPPER_E_BATCH_TOO_LARGE`. A batch is not atomic: each item succeeds or fails on its own, and the response lists the result per item. `enqueue_many` was added to the Python SDK in v2.9.0.

## What enqueue returns

`enqueue` resolves once Hopper has durably stored the job. It returns the job ID and, if an idempotency key matched an existing job, `deduplicated: true`.

## Enqueue inside a transaction

Hopper is not part of your database transaction. If you enqueue inside a transaction that later rolls back, the job still exists. Enqueue after commit, or use an idempotency key derived from the row ID.

## Checking status

```ts
const job = await hopper.jobs.get(jobId);
console.log(job.status); // "queued" | "delayed" | "running" | "succeeded" | "failed" | "dead_lettered" | "cancelled"
```

## Cancelling

```ts
await hopper.jobs.cancel(jobId);
```

Queued and delayed jobs are removed. A running job gets its cancel signal (`ctx.signal` in TS, `ctx.cancelled` in Python); the handler should stop as soon as practical.
