---
title: API keys
path: /docs/account/api-keys
---

# API keys

Every request from an SDK, worker or the CLI is authenticated with a secret API key. Keys belong to exactly one [environment](/docs/concepts/environments).

## Key prefixes

| Prefix | Environment |
|---|---|
| `hp_dev_` | dev |
| `hp_stg_` | staging |
| `hp_live_` | prod |

The SDK reads the environment from the prefix, so you never set the environment separately.

## Scopes

| Scope | Can do |
|---|---|
| `full` | Enqueue jobs, run workers, manage schedules, read runs |
| `enqueue` | Enqueue jobs and read the status of jobs it enqueued |

Use `enqueue` keys in services that only produce jobs, such as a public API server. Workers need a `full` key.

## Creating a key

In the dashboard, open **Settings → API keys** and click **Create key**. Or use the CLI:

```bash
hopper keys create --env prod --scope enqueue --name "api-server"
```

The full key is shown **once**. Hopper stores only a hash, so a lost key cannot be recovered; create a new one.

Only Owners and Admins can create `prod` keys. Developers can create `dev` and `staging` keys. See [Team members and roles](/docs/account/team-members).

You can have up to 50 active keys per environment.

## Rotating a key

Keys do not expire. To rotate:

1. Create a new key.
2. Deploy it to your services and workers.
3. Revoke the old key in **Settings → API keys** or with `hopper keys revoke <key-id>`.

Revoking takes effect within 60 seconds. Requests with a revoked key fail with `HOPPER_E_UNAUTHORIZED`.

## If a key leaks

Revoke it right away. Then check **Runs** for jobs you did not enqueue. If you think data was accessed, email security@hopper.dev.

Never put a secret key in browser or mobile app code. Hopper has no publishable (client-side) keys; enqueue jobs from your backend.
