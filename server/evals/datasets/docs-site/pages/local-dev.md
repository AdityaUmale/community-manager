---
title: Local development
path: /docs/local-development
---

# Local development with `hopper dev`

`hopper dev` runs a local Hopper server on your machine. It needs no account, no API key and no internet connection, and it doesn't count toward your quota.

```bash
hopper dev
# Hopper dev server running at http://localhost:8288
# Dashboard:                    http://localhost:8288
```

## Point your app at it

Set `HOPPER_BASE_URL`:

```bash
HOPPER_BASE_URL=http://localhost:8288
```

When `HOPPER_BASE_URL` points at localhost, the SDKs accept any API key, or none.

Then start your worker as usual:

```bash
npx tsx src/worker.ts
# or
python -m hopper.worker myapp.jobs
```

## Push endpoints locally

If you use push endpoints (for example the Next.js `serve()` route), tell the dev server where your app is:

```bash
hopper dev --push-url http://localhost:3000/api/hopper
```

## Options

| Flag | Default | Description |
|---|---|---|
| `--port` | `8288` | Port for the API and dashboard |
| `--persist` | off | Keep data in `.hopper/dev.db` between restarts (added in v2.3.0) |
| `--push-url` | — | URL of a local push endpoint |
| `--no-ui` | off | Don't serve the local dashboard |

Without `--persist`, all jobs, runs and schedules are in memory and are lost when you stop the server.

## Differences from the hosted service

- Plan limits (concurrency, rate limits on the API, quotas) are not enforced. Your own job concurrency keys and rate limits are enforced.
- Cron schedules run on your machine's clock. Use `hopper dev --cron-speed 60` to run time 60× faster for testing schedules.
- Webhooks are not sent. The local dashboard shows the events that would have been sent.
- Only one environment exists.

## Docker Compose

```yaml
services:
  hopper:
    image: ghcr.io/hopperdev/hopper-dev:2.9
    ports: ["8288:8288"]
```

The `hopper-dev` image is for local development and CI only. It is not a production server; Hopper can't be self-hosted.

## Testing

For unit tests, call your handler directly with a fake context from the SDK: `createTestContext()` in TypeScript, `hopper.testing.make_context()` in Python.
