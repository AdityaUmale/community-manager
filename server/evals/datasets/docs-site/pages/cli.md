---
title: CLI reference
path: /docs/cli
---

# CLI reference

Install with `npm install -g @hopper/cli` or `brew install hopperdev/tap/hopper`.

Global flags: `--env <dev|staging|prod>`, `--project <slug>`, `--json` (machine-readable output), `--region <us-east|eu-west>`.

## Auth

| Command | Description |
|---|---|
| `hopper login` | Log in through the browser |
| `hopper login --api-key <key>` | Log in with an API key (for CI) |
| `hopper logout` | Remove stored credentials |
| `hopper whoami` | Show the current user, project and environment |
| `hopper env use <env>` | Set the default environment for this directory |

Credentials are stored in `~/.config/hopper/credentials.json`. In CI, set `HOPPER_API_KEY` instead of logging in.

## Local development

| Command | Description |
|---|---|
| `hopper dev` | Start the [local dev server](/docs/local-development) on port 8288 |
| `hopper init` | Add a starter `hopper.ts` or `hopper_jobs.py` to your project |

## Jobs and runs

| Command | Description |
|---|---|
| `hopper jobs list` | List registered job definitions |
| `hopper jobs enqueue <name> --payload '<json>'` | Enqueue a job |
| `hopper runs list --status failed` | List runs |
| `hopper runs get <job-id>` | Show one run with its attempts |
| `hopper runs tail` | Stream runs live (add `--json` for JSON lines, v2.9.0+) |
| `hopper runs logs <job-id>` | Print a run's logs |
| `hopper runs cancel <job-id>` | Cancel a job |

## Queues

| Command | Description |
|---|---|
| `hopper queues list` | Depth and throughput per queue |
| `hopper queues set <queue> --concurrency <n>` | Set a queue concurrency limit |
| `hopper queues pause <queue>` / `resume <queue>` | Pause or resume a queue |

## Dead-letter queue

| Command | Description |
|---|---|
| `hopper dlq list` | List dead-lettered jobs |
| `hopper dlq retry <job-id>` | Replay one job |
| `hopper dlq retry --all [--job <name>] [--since <date>]` | Replay many |
| `hopper dlq purge [--job <name>]` | Delete dead-lettered jobs |

## Schedules

| Command | Description |
|---|---|
| `hopper schedules list` | List schedules and next runs |
| `hopper schedules sync [--prune]` | Sync schedules from code |
| `hopper schedules pause <name>` / `resume <name>` | Pause or resume |
| `hopper schedules delete <name>` | Delete a schedule |

## Keys and endpoints

| Command | Description |
|---|---|
| `hopper keys list` | List API keys (prefix only) |
| `hopper keys create --env <env> --scope <full|enqueue>` | Create a key |
| `hopper keys revoke <key-id>` | Revoke a key |
| `hopper endpoints add <url>` | Register a push endpoint |

## Exit codes

`0` success, `1` error, `2` invalid usage, `3` authentication failed.
