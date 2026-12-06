---
title: Priorities
path: /docs/jobs/priorities
---

# Priorities

Priority decides which ready job a worker gets first within a queue.

- Priorities are integers from **1 to 10**.
- **Higher numbers run first.** 10 is the most urgent, 1 the least.
- The default is **5**.
- Jobs with the same priority run in FIFO order (oldest first).

## Setting priority

On the job definition:

```ts
hopper.job({ name: "send-password-reset", queue: "emails", priority: 9, run });
```

Or per enqueue, which overrides the default:

```ts
await sendNewsletter.enqueue(payload, { priority: 2 });
```

```python
send_newsletter.enqueue(payload, priority=2)
```

## What priority does not do

- **No preemption.** A running low-priority job is never stopped to make room for a high-priority one.
- **Only within a queue.** Priority does not compare jobs across queues. A worker serving several queues takes from them round-robin. For strict separation, run separate workers per queue.
- Priority is applied after concurrency and rate limits. A priority-10 job that is blocked by its concurrency key waits, and lower-priority jobs that are not blocked can start before it.

## Aging

To prevent starvation, a job that has waited in the queue longer than 10 minutes gains +1 priority for every 10 minutes it keeps waiting, up to 10. Aging was added in v2.7.0. Turn it off per queue with:

```bash
hopper queues set newsletters --no-priority-aging
```

## Delayed jobs

A delayed job enters priority ordering when its delay ends. Its waiting time for aging starts then, not at enqueue time.
