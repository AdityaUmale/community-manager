---
title: Metrics and OpenTelemetry
path: /docs/observability/metrics
---

# Metrics and OpenTelemetry

## Dashboard metrics

The **Metrics** page charts, per queue and per job:

- throughput (runs started, succeeded, failed)
- failure rate
- duration at p50, p95 and p99
- queue depth and age of the oldest waiting job
- concurrency in use against your plan limit

Free plans see the last 24 hours. Paid plans see history up to their retention (7, 30 or 90 days).

## OpenTelemetry export (Team and Enterprise)

Hopper can push metrics to any OTLP endpoint, such as Grafana Cloud, Honeycomb, Datadog or your own OpenTelemetry Collector. Metrics export was added in v2.5.0.

In **Settings → Observability → OpenTelemetry**, enter:

- OTLP endpoint URL (HTTP/protobuf, for example `https://otlp-gateway.grafana.net/otlp`)
- headers, such as an `Authorization` header with your token

Metrics are exported every 60 seconds.

### Exported metrics

| Metric | Type | Labels |
|---|---|---|
| `hopper.job.runs` | counter | `job`, `queue`, `status`, `environment` |
| `hopper.job.duration` | histogram (ms) | `job`, `queue`, `environment` |
| `hopper.job.attempts` | histogram | `job`, `environment` |
| `hopper.queue.depth` | gauge | `queue`, `environment` |
| `hopper.queue.oldest_age` | gauge (s) | `queue`, `environment` |
| `hopper.dlq.size` | gauge | `job`, `environment` |
| `hopper.concurrency.used` | gauge | `environment` |

A Prometheus scrape endpoint is not available. Use an OpenTelemetry Collector with the Prometheus exporter if you need Prometheus.

## Tracing

The SDKs support OpenTelemetry tracing on **all plans**, because traces are produced by your own code:

- When you enqueue inside an active span, the SDK stores the W3C `traceparent` with the job.
- When the job runs, the SDK starts a `hopper.run <job name>` span linked to the enqueuing span.

Enable it by installing the OpenTelemetry SDK in your app and passing `tracing: true` (TypeScript) or `tracing=True` (Python) to the `Hopper` client. Spans are sent to your own tracer provider, not to Hopper.

```ts
const hopper = new Hopper({ apiKey: process.env.HOPPER_API_KEY, tracing: true });
```
