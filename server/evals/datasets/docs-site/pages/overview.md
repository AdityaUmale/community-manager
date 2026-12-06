---
title: What is Hopper?
path: /docs
---

# What is Hopper?

Hopper is a hosted service for background jobs, queues and cron schedules in TypeScript and Python apps. You define jobs in your own codebase, enqueue them from anywhere, and run them on your own workers. Hopper stores the queue, schedules runs, retries failures, and gives you a dashboard to see what happened.

Hopper is made by Hopper Labs. It is a hosted product only: there is no self-hosted or on-premises edition.

## How it works

1. **Define a job** with the SDK: a name, a handler function, and options such as retries and timeout.
2. **Enqueue** the job from your API, a script or another job. Hopper stores the payload (up to 512 KB) in the queue.
3. **A worker runs it.** Workers are your own processes. They either pull jobs from Hopper over HTTPS (a long-running *pull worker*) or receive them over HTTP (a *push endpoint*, for serverless platforms such as Vercel).
4. **Hopper tracks the run.** If the handler throws, Hopper retries with backoff. If every retry fails, the job goes to the dead-letter queue.

## Main features

- Retries with exponential, linear or fixed backoff (up to 25 retries)
- Delayed jobs (up to 30 days ahead)
- Cron schedules with time zones
- Concurrency keys and rate limits, for example "two jobs at a time per customer"
- Priorities from 1 to 10
- Idempotency keys to avoid duplicate jobs
- A dead-letter queue with one-click replay
- Signed webhooks for job events
- Logs, metrics, OpenTelemetry export and alerts
- Separate `dev`, `staging` and `prod` environments per project
- Two regions: `us-east` and `eu-west` (beta)

## SDKs and tools

| Tool | Package | Minimum version |
|---|---|---|
| TypeScript / JavaScript SDK | `@hopper/sdk` on npm | Node.js 18 |
| Python SDK | `hopper-py` on PyPI | Python 3.9 |
| CLI | `@hopper/cli` on npm, or Homebrew | — |

Framework guides cover Next.js, Express, FastAPI and Django.

## Next steps

- [Quickstart for TypeScript](/docs/quickstart/typescript)
- [Quickstart for Python](/docs/quickstart/python)
- [Pricing](/pricing)

Need help? Ask in our Discord community, email support@hopper.dev, or check service health at https://status.hopper.dev.
