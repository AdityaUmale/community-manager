---
title: Webhooks
path: /docs/webhooks
---

# Webhooks

Hopper can send an HTTP `POST` to your endpoint when something happens to a job or schedule.

## Events

| Event | When |
|---|---|
| `job.succeeded` | A job finished successfully |
| `job.failed` | A job failed its final attempt |
| `job.dead_lettered` | A job moved to the dead-letter queue |
| `schedule.missed` | Hopper could not run a schedule on time |
| `alert.triggered` | An [alert rule](/docs/observability/alerts) fired |

`job.failed` fires once per job, after the last attempt, not on every failed attempt.

## Adding an endpoint

In the dashboard, open **Settings → Webhooks → Add endpoint**, enter an HTTPS URL, and pick events. Endpoints are per environment. Plans allow 1 endpoint (Free), 10 (Pro), 50 (Team) or unlimited (Enterprise) per environment.

## Payload

```json
{
  "id": "evt_01JA2...",
  "type": "job.failed",
  "createdAt": "2026-10-03T14:22:11Z",
  "environment": "prod",
  "data": { "jobId": "job_01J9Z...", "name": "sync-crm", "attempts": 4, "error": { "code": "HOPPER_E_TIMEOUT", "message": "..." } }
}
```

## Verifying signatures

Every request has a `Hopper-Signature` header:

```
Hopper-Signature: t=1760000000,v1=5f2c8a...
```

`v1` is an HMAC-SHA256 of `"{t}.{raw request body}"`, using your endpoint's signing secret (it starts with `whsec_`, shown in the endpoint settings). Reject requests where `t` is more than **5 minutes** old to prevent replays.

Use the SDK helper. Always pass the **raw** body, not parsed JSON:

```ts
import { verifyWebhook } from "@hopper/sdk";

export async function POST(req: Request) {
  const body = await req.text();
  const event = verifyWebhook(body, req.headers.get("hopper-signature"), process.env.HOPPER_WEBHOOK_SECRET!);
  // throws HOPPER_E_SIGNATURE_INVALID if the signature or timestamp is bad
  return new Response("ok");
}
```

```python
from hopper.webhooks import verify_webhook

event = verify_webhook(request.body, request.headers["Hopper-Signature"], WEBHOOK_SECRET)
```

The old `X-Hopper-Signature` header (no timestamp) was deprecated in v2.4.0 and removed in v2.8.0.

## Delivery and retries

- Respond with any 2xx status within **10 seconds**.
- Failed deliveries are retried up to **8 times** over about 24 hours with exponential backoff.
- An endpoint that fails every delivery for 5 days is disabled, and the project Owner gets an email.
- Delivery is at least once and not ordered. Use the event `id` to deduplicate.

## Rotating the secret

Click **Roll secret**. The old secret keeps working for 24 hours, and both signatures are sent during that time as two `v1=` values.
