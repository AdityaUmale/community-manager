---
title: Workers
path: /docs/concepts/workers
---

# Workers

Hopper never runs your code. Your code runs on **workers**: processes or endpoints you deploy on your own infrastructure. Hopper stores the queue and tells workers what to run.

There are two kinds of worker.

## Pull workers

A pull worker is a long-running process. It keeps an HTTPS long-poll connection to Hopper and asks for jobs when it has free capacity. Use pull workers on servers and containers: Render, Fly.io, Railway, Kubernetes, ECS, a VM, or Docker anywhere.

```ts
import { createWorker } from "@hopper/sdk/worker";

const worker = createWorker(hopper, {
  jobs: [sendWelcomeEmail, resizeImage],
  queues: ["emails", "images"], // optional, default: all queues of the given jobs
  concurrency: 10,              // jobs at once in this process, default 10
});
await worker.start();
```

```bash
python -m hopper.worker myapp.jobs --concurrency 10 --queues emails,images
```

### Heartbeats and shutdown

Workers send a heartbeat every 15 seconds while a job runs. If Hopper gets no heartbeat for 60 seconds, it marks the attempt as failed with `HOPPER_E_WORKER_HEARTBEAT_LOST` and retries the job.

On `SIGTERM` a worker stops taking new jobs and waits up to 30 seconds (configurable with `shutdownTimeout` / `--shutdown-timeout`) for running jobs to finish. Jobs still running after that are released and retried.

## Push endpoints

A push endpoint is an HTTP route in your app. Hopper sends each job to it as a signed `POST` request. Use push endpoints on serverless platforms such as Vercel, where long-running processes are not possible.

```ts
// app/api/hopper/route.ts (Next.js)
import { serve } from "@hopper/sdk/next";
export const { POST } = serve(hopper, { jobs: [sendWelcomeEmail] });
```

Register the endpoint URL in the dashboard under **Settings → Push endpoints**, or run `hopper endpoints add https://myapp.com/api/hopper`.

With push endpoints, the job timeout is also limited by your platform's function timeout.

## Which should I use?

| | Pull worker | Push endpoint |
|---|---|---|
| Hosting | Long-running server or container | Serverless functions |
| Max job length | Up to 6 hours | Platform function limit |
| Scaling | You scale processes | Platform scales functions |
| Concurrency control | Per process + Hopper limits | Hopper limits only |

You can mix both in one project, but each queue should be served by one kind.
