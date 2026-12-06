---
title: Migrating from BullMQ
path: /docs/migrate/bullmq
---

# Migrating from BullMQ

If you use BullMQ today, moving to Hopper removes the need to run and scale Redis yourself. Most concepts map directly.

## Concept map

| BullMQ | Hopper |
|---|---|
| `Queue` | A queue name on a job (`queue: "emails"`) |
| `Worker` with a processor function | `hopper.job({ run })` + `createWorker()` |
| `queue.add(name, data)` | `job.enqueue(payload)` |
| `attempts: 5` | `retries: 4` (Hopper counts retries, not attempts) |
| `backoff: { type: "exponential", delay: 1000 }` | `backoff: { type: "exponential", base: "1s" }` |
| `delay: 60000` | `delay: "1m"` (or `60000`) |
| `priority` (1 = highest) | `priority` (10 = highest) |
| `jobId` for deduplication | `idempotencyKey` (24-hour window) |
| `repeat: { pattern }` | `hopper.schedule({ cron })` |
| `limiter: { max, duration }` | `rateLimit: { limit, period }` |
| `removeOnComplete` / `removeOnFail` | Plan log retention |
| Failed set | Dead-letter queue |
| Bull Board | Hopper dashboard |

Watch out for two differences:

- **Attempts vs retries.** BullMQ's `attempts: 5` means 5 tries in total. In Hopper that is `retries: 4`.
- **Priority direction.** In BullMQ a lower number is more urgent. In Hopper a higher number is more urgent. Convert with `hopperPriority = 11 - bullPriority` for priorities 1–10.

## Example

Before:

```ts
const queue = new Queue("emails", { connection });
await queue.add("welcome", { userId }, { attempts: 5, backoff: { type: "exponential", delay: 2000 } });

new Worker("emails", async (job) => sendWelcome(job.data.userId), { connection, concurrency: 10 });
```

After:

```ts
const welcome = hopper.job({
  name: "welcome",
  queue: "emails",
  retries: 4,
  backoff: { type: "exponential", base: "2s" },
  run: async ({ userId }: { userId: string }) => sendWelcome(userId),
});
await welcome.enqueue({ userId });

createWorker(hopper, { jobs: [welcome], concurrency: 10 }).start();
```

## Things without a direct equivalent

- **Flows (parent/child dependencies):** Hopper links child jobs with `ctx.enqueue()`, but a parent doesn't automatically wait for its children.
- **Sandboxed processors:** not needed; run CPU-heavy jobs in a separate worker deployment with `--queues`.
- **Job progress (`job.updateProgress`):** use `ctx.log` instead.

## Migration plan

1. Define Hopper jobs next to your BullMQ processors.
2. Deploy Hopper workers.
3. Switch producers to `enqueue()`.
4. Keep BullMQ workers running until their queues are empty, then remove them and Redis.

Existing BullMQ jobs are not imported. Let them drain.
