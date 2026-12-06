---
title: Migrating from Celery
path: /docs/migrate/celery
---

# Migrating from Celery

Hopper replaces Celery, the broker (Redis or RabbitMQ) and Celery beat. You keep writing plain Python functions.

## Concept map

| Celery | Hopper |
|---|---|
| `@app.task` | `@hopper.job(name=...)` |
| `task.delay(*args)` | `job.enqueue(payload)` |
| `task.apply_async(countdown=60)` | `job.enqueue(payload, delay="60s")` |
| `apply_async(eta=dt)` | `enqueue(payload, run_at=dt)` |
| `autoretry_for`, `max_retries=5` | `retries=5` (all exceptions retry by default) |
| `retry_backoff=True` | default exponential backoff |
| `self.retry(countdown=30)` | `raise RetryAfterError(..., delay="30s")` |
| `time_limit` | `timeout` |
| `rate_limit="10/m"` | `rate_limit={"limit": 10, "period": "1m"}` |
| Celery beat `beat_schedule` | `hopper.schedule(cron=...)` |
| `celery -A proj worker -c 8` | `python -m hopper.worker proj.jobs --concurrency 8` |
| Flower | Hopper dashboard |

## Arguments become one payload

Celery tasks take positional and keyword arguments. Hopper jobs take one JSON payload dict.

Before:

```python
@app.task(bind=True, max_retries=5)
def send_receipt(self, order_id, resend=False):
    ...

send_receipt.delay(42, resend=True)
```

After:

```python
@hopper.job(name="send-receipt", retries=5)
def send_receipt(payload, ctx):
    order_id = payload["order_id"]
    resend = payload.get("resend", False)
    ...

send_receipt.enqueue({"order_id": 42, "resend": True})
```

Payloads are JSON, so pickled arguments (datetimes, model instances, sets) must be converted. Pass IDs, not ORM objects.

## Canvas (chains, groups, chords)

Hopper doesn't have Celery canvas primitives. To chain, enqueue the next job at the end of a handler with `ctx.enqueue()`. To fan out, use `enqueue_many`. To fan in, track completion in your database and have the last child enqueue the follow-up job.

## Result backend

Hopper stores each job's return value (up to 512 KB) for your plan's retention. Read it with `hopper.jobs.get(job_id).result`. There's no blocking `AsyncResult.get()`; don't wait for jobs inside a web request.

## Django projects

Use the [Django integration](/docs/guides/django), which replaces `celery.py` and `django-celery-beat`.

## Migration plan

1. Port tasks one queue at a time, keeping names stable.
2. Run Hopper workers next to Celery workers.
3. Switch producers from `.delay()` to `.enqueue()`.
4. Move beat schedules to `hopper.schedule()` and turn off beat, so jobs don't run twice.
5. When Celery queues are empty, remove Celery and the broker.
