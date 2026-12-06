---
title: Regions and data residency
path: /docs/regions
---

# Regions and data residency

Hopper runs in two regions:

| Region | Location | API URL | Status |
|---|---|---|---|
| `us-east` | Northern Virginia, USA | `https://api.hopper.dev` | Generally available (default) |
| `eu-west` | Dublin, Ireland | `https://api.eu-west.hopper.dev` | Public beta |

`eu-west` launched in public beta in v2.6.0 (June 2026). It is available on the Pro, Team and Enterprise plans. Free projects are created in `us-east`.

## Choosing a region

You choose the region when you create a project. **A project's region can't be changed later.** To move, create a new project in the other region, deploy workers pointed at it, and drain the old project.

## Configuring the SDK

```ts
const hopper = new Hopper({ apiKey: process.env.HOPPER_API_KEY, region: "eu-west" });
```

```python
hopper = Hopper(region="eu-west")
```

Or set `HOPPER_REGION=eu-west`. Using a key from one region against the other region fails with `HOPPER_E_UNAUTHORIZED`.

The dashboard for `eu-west` projects is at https://app.eu-west.hopper.dev.

## What stays in the region

For an `eu-west` project, these are stored and processed only in the EU:

- job payloads and results
- logs
- the dead-letter queue
- schedules and webhook deliveries

Account data (your email, organization name, billing details) is stored in `us-east` for all projects. Billing is processed by Stripe.

## Beta notes for eu-west

During the beta, these features are not yet available in `eu-west`:

- log drains
- OpenTelemetry metrics export

Everything else works the same as in `us-east`.

## Other regions

Only `us-east` and `eu-west` are offered today.
