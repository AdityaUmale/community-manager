---
title: Deploying on Vercel
path: /docs/deploy/vercel
---

# Deploying on Vercel

Vercel functions can't run long-lived processes, so on Vercel you use a [push endpoint](/docs/concepts/workers): Hopper sends each job to an API route in your app.

## 1. Add the route

For Next.js (App Router):

```ts
// app/api/hopper/route.ts
import { serve } from "@hopper/sdk/next";
import { hopper } from "@/lib/hopper";
import { sendWelcomeEmail, resizeImage } from "@/jobs";

export const runtime = "nodejs";   // the Edge runtime is not supported
export const maxDuration = 300;     // seconds

export const { POST } = serve(hopper, { jobs: [sendWelcomeEmail, resizeImage] });
```

For other frameworks, see the [Next.js](/docs/guides/nextjs) and [Express](/docs/guides/express) guides.

## 2. Set environment variables

In your Vercel project settings, add:

- `HOPPER_API_KEY` — use an `hp_live_` key for Production and an `hp_stg_` key for Preview.
- `HOPPER_SIGNING_SECRET` — the push endpoint signing secret from Hopper.

## 3. Register the endpoint

After deploying, register the URL in **Settings → Push endpoints**, or:

```bash
hopper endpoints add https://myapp.vercel.app/api/hopper --env prod
```

Hopper signs every push request. `serve()` rejects requests without a valid signature with HTTP 401.

## Timeouts

A job on Vercel can run no longer than your function's `maxDuration`. On Vercel's Hobby plan the max is lower than on Pro, so check your Vercel plan. If Vercel stops the function, the attempt fails with `HOPPER_E_ENDPOINT_TIMEOUT` and is retried. Set the Hopper job `timeout` a little below `maxDuration` so Hopper's timeout fires first and your handler gets the cancel signal.

For jobs that need minutes to hours, run a [pull worker](/docs/deploy/docker) on a container platform instead.

## Concurrency

Vercel scales functions automatically, so Hopper's limits are what control concurrency. Set a queue concurrency limit to protect your database:

```bash
hopper queues set default --concurrency 25 --env prod
```

## Preview deployments

Preview URLs change on every deploy. Point the `staging` environment at a stable preview alias, such as `https://staging.myapp.com/api/hopper`, instead of a per-commit URL.

## Vercel Cron vs Hopper cron

You don't need Vercel Cron. [Hopper schedules](/docs/schedules/cron) enqueue jobs that are pushed to the same route, with retries and logs.
