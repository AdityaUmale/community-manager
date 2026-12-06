---
title: FAQ
path: /docs/faq
---

# Frequently asked questions

### Can I self-host Hopper?

No. Hopper is only available as a hosted service. There's no self-hosted or on-premises version. The `hopper-dev` Docker image is for local development and CI only.

### Does Hopper run my code?

No. Your code runs on your own workers or push endpoints. Hopper stores the queue, schedules runs and tracks results. See [Workers](/docs/concepts/workers).

### Is delivery exactly once?

No, delivery is **at least once**. In rare cases a job can run twice, so make handlers idempotent. Idempotency keys stop duplicate enqueues within 24 hours.

### Which languages are supported?

TypeScript/JavaScript (Node.js 18+) and Python (3.9+). Producers and workers can use different languages, because payloads are JSON. Other languages can enqueue jobs through the REST API at `https://api.hopper.dev/v2/jobs`, but there are no worker SDKs for them.

### Does Hopper work on Cloudflare Workers?

Not yet. Cloudflare Workers isn't supported by the SDK. The Vercel Edge runtime isn't supported either. Use the Node.js runtime.

### Does Hopper work with Deno or Bun?

Not officially. They aren't tested or supported.

### Is there a free plan?

Yes: 10,000 runs per month, 5 concurrent runs and 5 schedules, free forever. See [Pricing](/pricing).

### Is job order guaranteed?

Within one queue and one priority, jobs start in FIFO order. With concurrency greater than 1, they can finish in a different order. For strict per-entity ordering, use a [concurrency key](/docs/jobs/concurrency) with a limit of 1.

### Can I see the payload of a job in the dashboard?

Yes, unless you use [end-to-end encryption](/docs/security). Viewers can see payloads too, so don't put secrets in payloads.

### How do I get more than 512 KB into a job?

You can't raise the payload limit. Put the data in object storage (S3, GCS, R2) and pass the key or URL.

### What happens if Hopper is down?

Enqueue calls fail and the SDKs retry for up to 30 seconds. Running jobs on your workers keep running, and results are reported when the connection comes back. Check https://status.hopper.dev for incidents.

### Where is my data stored?

In `us-east` (Virginia) or `eu-west` (Dublin), depending on your project's region. See [Regions](/docs/regions).

### How do I delete my account?

The Owner can delete the organization under **Settings → Organization → Delete**. All data is deleted within 30 days.

### How do I contact support?

Ask in our Discord community, or email support@hopper.dev. Paid plans get email support; Team gets a response within 1 business day.
