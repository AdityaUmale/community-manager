---
title: Deploying workers with Docker
path: /docs/deploy/docker
---

# Deploying workers with Docker

A [pull worker](/docs/concepts/workers) is a normal long-running process, so it runs anywhere you can run a container: Kubernetes, ECS, Nomad, a VM, Render, Fly.io or Railway.

## TypeScript

```dockerfile
FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY dist ./dist
CMD ["node", "dist/worker.js"]
```

## Python

```dockerfile
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
CMD ["python", "-m", "hopper.worker", "myapp.jobs", "--concurrency", "10"]
```

## Configuration

Pass the API key as an environment variable or secret, never baked into the image:

```bash
docker run -e HOPPER_API_KEY=hp_live_... -e HOPPER_REGION=us-east myorg/worker:latest
```

Workers only make outbound HTTPS connections to Hopper on port 443. They don't need an open inbound port.

## Graceful shutdown

On `SIGTERM`, a worker stops taking new jobs and waits up to 30 seconds for running jobs. Make your orchestrator wait at least that long before killing the container:

- Kubernetes: `terminationGracePeriodSeconds: 45`
- Docker: `docker stop --time 45`
- ECS: `stopTimeout: 45`

If your jobs run longer, raise `--shutdown-timeout` and the grace period together. Jobs that are killed mid-run are retried after the 60-second heartbeat timeout.

## Health checks

Start the worker with `--health-port 8080` (Python) or `healthPort: 8080` (TypeScript). `GET /healthz` returns 200 while the worker is connected to Hopper and 503 when it is not.

## Scaling

Each worker process takes up to its `concurrency` jobs at a time (default 10). Add processes to scale out. The total is still limited by your plan's concurrent runs (Free 5, Pro 50, Team 200). Running more worker capacity than your plan allows doesn't speed anything up.

The **Queues** page shows the oldest waiting job per queue, which is the best signal for autoscaling. It is also exported as the `hopper.queue.oldest_age` metric.

## Running several job types

One worker image can serve all queues, or you can run separate deployments per queue with `--queues` to isolate slow jobs from fast ones.
