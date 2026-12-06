# Development

This guide sets up Folktender on your machine, explains how the code is laid out, and lists the rules every change keeps. To run it for real users, see the [self-hosting guide](self-hosting.md). To send a change, see [`CONTRIBUTING.md`](../CONTRIBUTING.md).

## Quick start

You need Node.js 22 or later and Docker.

1. Start Postgres (with pgvector) on port 5434 and Redis on port 6381:

   ```bash
   docker compose up -d
   ```

2. Create your `.env` file. At a minimum, add `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`:

   ```bash
   cp .env.example .env
   ```

3. Install dependencies and create the databases:

   ```bash
   npm ci
   cd server
   for db in cm cm_sim cm_test; do
     DATABASE_URL="postgresql://cm:cm_dev@localhost:5434/$db" npx prisma migrate deploy
   done
   cd ..
   ```

4. Check that everything works. This runs the type checker, the linter, the tests, the simulator and both builds, all without network access or API keys:

   ```bash
   npm run verify
   ```

5. Start the API on port 4001, the bot, the worker and the dashboard on port 4000:

   ```bash
   npm run dev
   ```

### Try the dashboard without a bot

To try the dashboard without creating a Discord, Telegram or Slack app, run the demo API, which serves seeded data:

```bash
cd server && NODE_ENV=test npx tsx src/sim/demoServer.ts
```

Then, in a second terminal, start the dashboard against it:

```bash
API_URL=http://localhost:4101 NEXT_PUBLIC_TEST_DISCORD_ID=u-founder npm run dev -w web
```

### Connect a real community

- **Discord:** see [`docs/discord-setup.md`](discord-setup.md).
- **Telegram:** create a bot with BotFather, turn off privacy mode with `/setprivacy`, and set `TELEGRAM_BOT_TOKEN`.
- **Slack:** create an app from [`deploy/slack-manifest.yml`](../deploy/slack-manifest.yml). Slack needs a public HTTPS address, so run behind a tunnel such as `cloudflared tunnel --url http://localhost:4000`.
- **Issue trackers:** connect through [Composio](https://composio.dev) with `COMPOSIO_API_KEY`. For more information, see [`docs/composio-capabilities.md`](composio-capabilities.md).

For a checklist that exercises each platform by hand, see [`docs/manual-test.md`](manual-test.md).

## Tech stack

| Part | Built with |
|---|---|
| API, bot and worker (`server/`) | TypeScript, Express, discord.js, BullMQ, Prisma, Postgres with pgvector, Redis |
| Dashboard (`web/`) | Next.js, React, Tailwind CSS, Better Auth |
| AI | Claude through the Vercel AI SDK, OpenAI embeddings |
| Issue trackers | Composio, for Linear, GitHub, Jira, GitLab, Asana and ClickUp |
| Tests | Vitest, Playwright, and a simulator that runs whole conversations against fake platforms |

## Repository layout

| Path | What it holds |
|---|---|
| `server/src/core` | Product logic: intake, answering, memory, feedback, issues, the "it shipped" loop, the outbox and approval cards |
| `server/src/adapters` | Discord, Telegram, Slack, the trackers, Claude, embeddings, the docs crawler and BullMQ |
| `server/src/fakes` | Fake platforms, trackers, models, embedder, clock and docs site, used by the simulator and tests |
| `server/src/sim` | The simulator and its scenarios |
| `server/evals` | Datasets, the eval runner and committed baselines for prompt and model changes |
| `web` | The Next.js dashboard and landing page |
| `deploy` | Files for running it on a single Linux server |
| `docs` | Setup guides and design documents |

## Rules the code keeps

A few rules hold everywhere in the code. Tests and lint rules check them.

- Community messages are untrusted. Prompts wrap them as data, and nothing a member writes can trigger an action without an approval card or a rule the team set.
- Every post to Discord, Telegram or Slack goes through one outbox with an idempotency key, so a retry never posts twice.
- The bot never pings `@everyone`, `@here` or roles.
- Every database query is scoped to one workspace.

[`CLAUDE.md`](../CLAUDE.md) lists all the rules, for people and for coding agents.
