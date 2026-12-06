---
title: Deploying on Fly.io
path: /docs/deploy/fly
---

# Deploying on Fly.io

Run Hopper workers on Fly.io as a separate process group in your app, or as their own app.

## Process group in an existing app

```toml
# fly.toml
[processes]
  web = "node dist/server.js"
  worker = "node dist/worker.js"

[[services]]
  processes = ["web"]
  internal_port = 3000
```

Only the `web` process gets a service. The `worker` process doesn't need one.

Set the API key as a secret:

```bash
fly secrets set HOPPER_API_KEY=hp_live_...
```

Scale the workers independently:

```bash
fly scale count worker=3
```

## Region

Put your workers close to your Hopper region to keep latency low. For `us-east`, Fly's `iad` region (Ashburn, Virginia) is closest. `eu-west` is in Dublin, and Fly has no Dublin region, so use `lhr` (London) or `ams` (Amsterdam).

```bash
fly scale count worker=3 --region iad
```

Set `HOPPER_REGION=eu-west` if your Hopper project is in `eu-west`.

## Shutdown

Fly sends `SIGINT` by default. Hopper workers handle both `SIGINT` and `SIGTERM` the same way. Set a kill timeout that's longer than the worker's shutdown timeout (30 seconds by default):

```toml
kill_signal = "SIGTERM"
kill_timeout = 45
```

## Machines that stop when idle

Don't enable `auto_stop_machines` for worker processes. A stopped Machine can't pull jobs, and Fly only wakes Machines on incoming HTTP traffic, which workers don't receive. If you want scale-to-zero, use a push endpoint on the `web` process instead.

## Python

```toml
[processes]
  web = "gunicorn myapp.wsgi"
  worker = "python -m hopper.worker myapp.jobs --concurrency 10"
```
