---
title: Idempotency keys
path: /docs/jobs/idempotency
---

# Idempotency keys

An idempotency key stops the same job from being enqueued twice, for example when a user double-clicks a button or your API request is retried.

```ts
await chargeInvoice.enqueue(
  { invoiceId: "inv_881" },
  { idempotencyKey: "charge:inv_881" },
);
```

```python
charge_invoice.enqueue({"invoice_id": "inv_881"}, idempotency_key="charge:inv_881")
```

## How it works

- If no job with this key was enqueued in the last **24 hours**, Hopper creates the job.
- If one was, Hopper does not create a new job. It returns the existing job's ID with `deduplicated: true`, even if the payload is different.
- Keys are scoped to the **environment and job name**. The same key on two different jobs creates two jobs.
- Keys can be up to **255 characters**.
- The 24-hour window starts at the first enqueue, and it does not depend on whether the job has finished.

```ts
const res = await chargeInvoice.enqueue(p, { idempotencyKey: "charge:inv_881" });
if (res.deduplicated) console.log("already queued as", res.jobId);
```

## Choosing a key

Build the key from what makes the work unique, such as `charge:${invoiceId}` or `welcome-email:${userId}`. Don't use random values or timestamps; they never match.

## Idempotency keys vs idempotent handlers

Hopper delivers jobs **at least once**. In rare cases, such as a worker losing its network connection right after finishing a job, the same job can run twice. An idempotency key prevents duplicate *enqueues*. It doesn't prevent a job from running twice. Make handlers safe to repeat, for example by checking whether the invoice is already paid, or by passing `ctx.jobId` as the idempotency key to Stripe.

## Cron and idempotency

Each cron run has an automatic idempotency key of `schedule:<name>:<scheduledAt>`, so a schedule never enqueues the same run twice.
