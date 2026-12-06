---
title: Installation
path: /docs/installation
---

# Installation

## TypeScript / JavaScript SDK

```bash
npm install @hopper/sdk
# or
pnpm add @hopper/sdk
# or
yarn add @hopper/sdk
```

- Requires **Node.js 18 or later**. Node 16 is not supported since v2.0.0.
- Ships ESM and CommonJS builds, and its own TypeScript types (TypeScript 5.0+).
- Subpath exports: `@hopper/sdk/worker` (pull workers), `@hopper/sdk/next`, `@hopper/sdk/express` (push endpoints).

**Edge runtimes:** Cloudflare Workers is not supported yet. The Vercel Edge runtime is also not supported; use the Node.js runtime for routes that serve Hopper jobs.

## Python SDK

```bash
pip install hopper-py
# with framework extras
pip install "hopper-py[fastapi]"
pip install "hopper-py[django]"
```

- Requires **Python 3.9 or later**.
- Supports sync and `async` handlers.
- Works with `pip`, `poetry` and `uv`.

## CLI

The `hopper` CLI is used for login, the local dev server, and managing keys, schedules and the dead-letter queue.

```bash
npm install -g @hopper/cli
# or on macOS / Linux with Homebrew
brew install hopperdev/tap/hopper
```

Check the install:

```bash
hopper --version
# hopper 2.9.1
```

## Environment variables

Both SDKs read these variables:

| Variable | Purpose | Default |
|---|---|---|
| `HOPPER_API_KEY` | Secret API key. Its prefix sets the environment. | — (required) |
| `HOPPER_REGION` | `us-east` or `eu-west` | `us-east` |
| `HOPPER_BASE_URL` | Override the API URL, for example `http://localhost:8288` for the dev server | region URL |
| `HOPPER_LOG_LEVEL` | SDK log level: `debug`, `info`, `warn`, `error` | `info` |

## Versioning

SDKs follow semantic versioning. The API is versioned as v2; v1 SDKs stopped working on April 30, 2026. See the [changelog](/changelog) for release notes.
