---
title: Deploying on Render
path: /docs/deploy/render
---

# Deploying on Render

On Render, run your Hopper worker as a **Background Worker** service. Background Workers have no public URL, which is what you want: Hopper workers only make outbound connections.

## Steps

1. In Render, click **New → Background Worker** and connect your repository.
2. Set the start command:
   - TypeScript: `node dist/worker.js` (build command `npm ci && npm run build`)
   - Python: `python -m hopper.worker myapp.jobs --concurrency 10`
3. Under **Environment**, add `HOPPER_API_KEY` with an `hp_live_` key. For a staging service, use an `hp_stg_` key.
4. Deploy.

The worker appears in the Hopper dashboard under **Queues → Workers** within a few seconds.

## Using render.yaml

```yaml
services:
  - type: worker
    name: hopper-worker
    runtime: node
    buildCommand: npm ci && npm run build
    startCommand: node dist/worker.js
    envVars:
      - key: HOPPER_API_KEY
        sync: false
```

## Deploys and shutdown

Render sends `SIGTERM` on each deploy and waits 30 seconds by default before killing the old instance. The Hopper worker's default shutdown timeout is also 30 seconds. If your jobs often run longer than that, raise Render's `maxShutdownDelaySeconds` (up to 300) and the worker's `--shutdown-timeout` to match. Jobs that are cut off are retried automatically.

## Scaling

Increase the instance count of the Background Worker to add capacity. Each instance runs up to `concurrency` jobs. Remember that your Hopper plan caps concurrent runs (Free 5, Pro 50, Team 200).

## Web service + worker

A typical Render setup has two services from the same repo: a Web Service that enqueues jobs (with an `enqueue`-scoped key) and a Background Worker that runs them (with a `full` key).
