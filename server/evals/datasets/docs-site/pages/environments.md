---
title: Environments
path: /docs/concepts/environments
---

# Environments

Each Hopper project has three environments: **dev**, **staging** and **prod**. They are fully isolated from each other:

- separate API keys
- separate queues and jobs
- separate cron schedules
- separate dead-letter queues
- separate webhooks and alert rules

A job enqueued in `staging` can only be processed by a worker using a `staging` key.

## Choosing the environment

The environment comes from the API key prefix (`hp_dev_`, `hp_stg_`, `hp_live_`). You can also pass `environment` explicitly as a safety check:

```ts
const hopper = new Hopper({
  apiKey: process.env.HOPPER_API_KEY,
  environment: "prod",
});
```

```python
hopper = Hopper(environment="prod")
```

If the explicit value does not match the key, the client throws `HOPPER_E_ENV_MISMATCH` at startup. This catches the common mistake of deploying a dev key to production.

## In the dashboard

Use the environment switcher in the top-left corner. `prod` is shown with a red badge so you always know when you are looking at production.

## Custom environments

The three environments are fixed on Free, Pro and Team. Enterprise plans can add custom environments (for example `qa` or `preview`). Contact sales for details.

## Local development

For local work you can either use a `dev` key against the hosted service, or run the [local dev server](/docs/local-development) with `hopper dev`, which needs no key at all.

## Usage and billing

Runs in all three environments count toward your monthly run quota. Plan concurrency limits are shared across environments, so a busy `staging` can slow `prod` if you are near your plan limit. Use [queue concurrency limits](/docs/jobs/concurrency) to cap non-production queues.
