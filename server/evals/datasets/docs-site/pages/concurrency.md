---
title: Concurrency and concurrency keys
path: /docs/jobs/concurrency
---

# Concurrency and concurrency keys

Hopper limits how many jobs run at once at four levels. A job starts only when all of them have room.

1. **Plan limit**: concurrent runs across the whole project — Free 5, Pro 50, Team 200, Enterprise custom.
2. **Queue limit**: an optional cap per queue.
3. **Concurrency key**: an optional cap per key, such as per customer.
4. **Worker concurrency**: how many jobs one worker process takes (default 10).

## Queue limits

```bash
hopper queues set emails --concurrency 20
```

Or open **Queues → emails → Settings** in the dashboard. Queue limits apply per environment.

## Concurrency keys

A concurrency key groups jobs and limits how many in each group run at once. A common use: one customer's big import shouldn't block everyone else.

```ts
hopper.job({
  name: "import-contacts",
  concurrency: {
    key: (payload: { tenantId: string }) => payload.tenantId,
    limit: 2,
  },
  run,
});
```

```python
@hopper.job(
    name="import-contacts",
    concurrency_key=lambda p: p["tenant_id"],
    concurrency_limit=2,
)
def import_contacts(payload, ctx): ...
```

With this, each tenant runs at most 2 `import-contacts` jobs at the same time. Jobs from other tenants are not affected.

### Details

- The key function runs at enqueue time, in the producer, so it must be a pure function of the payload. The resulting key is stored with the job.
- Keys can be up to 255 characters.
- A limit of `1` makes the jobs for each key run one at a time, in enqueue order (FIFO per key).
- Up to 10,000 distinct keys can have running jobs at the same time per queue.
- Concurrency keys were added in v2.2.0.

## Waiting jobs

Jobs that can't start because of a limit stay `queued`. They don't use retries and don't time out while waiting. The dashboard shows the reason, for example *Waiting: concurrency key tenant_42 (2/2)*.

## Concurrency vs rate limits

Concurrency limits how many jobs run **at the same time**. A [rate limit](/docs/jobs/rate-limiting) limits how many jobs **start per time period**. You can use both on one job.
