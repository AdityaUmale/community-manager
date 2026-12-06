---
title: Rate limiting
path: /docs/jobs/rate-limiting
---

# Rate limiting

A rate limit caps how many jobs can start in a time window. Use it to stay under the limits of the APIs your jobs call.

```ts
hopper.job({
  name: "send-sms",
  rateLimit: { limit: 100, period: "1m" },
  run,
});
```

```python
@hopper.job(name="send-sms", rate_limit={"limit": 100, "period": "1m"})
def send_sms(payload, ctx): ...
```

This starts at most 100 `send-sms` jobs per minute in the environment.

## Per-key rate limits

Add a key to rate-limit per customer, per API token, or per anything in the payload:

```ts
rateLimit: {
  limit: 10,
  period: "1s",
  key: (payload: { shopId: string }) => `shopify:${payload.shopId}`,
}
```

```python
rate_limit={"limit": 10, "period": "1s", "key": lambda p: f"shopify:{p['shop_id']}"}
```

Per-key rate limits were added in v2.8.0.

## How it works

- Hopper uses a sliding window. The `period` can be from `1s` to `24h`.
- Jobs over the limit are **delayed, not dropped**. They stay `queued` and start when the window has room.
- Waiting for a rate limit does not use a retry attempt.
- Retries count against the rate limit, because each attempt is a new start.

## Sharing a limit between jobs

To share one limit between several jobs, give them the same `rateLimit.group`:

```ts
const stripeLimit = { group: "stripe-api", limit: 25, period: "1s" };
hopper.job({ name: "charge-card", rateLimit: stripeLimit, run });
hopper.job({ name: "refund-card", rateLimit: stripeLimit, run });
```

## Rate limits on the Hopper API

This page is about limits you set on your own jobs. Hopper's own API also has request limits per plan (Free 20 requests per second, Pro 200, Team 1,000). Requests over that limit get HTTP 429 with `HOPPER_E_RATE_LIMITED` and a `Retry-After` header; the SDKs retry these automatically up to 3 times. See [Limits and quotas](/docs/limits).
