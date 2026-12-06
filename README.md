<p align="center">
  <img src="web/public/brand/mascot.svg" alt="" width="96" height="96">
</p>

<h1 align="center">Folktender</h1>

<p align="center">
  The 24/7 community manager that's always there for your members.<br>
  It answers their questions, tracks every problem they raise, and tells them when it's resolved.
</p>

<p align="center">
  <a href="https://folktender.com">Website</a> ·
  <a href="docs/self-hosting.md">Self-hosting</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
  <a href="https://github.com/AdityaUmale/community-manager/actions/workflows/ci.yml"><img src="https://github.com/AdityaUmale/community-manager/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

<p align="center">
  <img src="docs/images/dashboard-inbox.png" alt="The Folktender dashboard's Inbox: a member's bug report from Telegram, ready to become an issue in Linear" width="900">
</p>

## About Folktender

Folktender is a bot and a small dashboard for founders who run a Discord, Telegram or Slack community and haven't hired a community manager. It does the following:

- **Answers questions from your docs.** It reads your docs site, PDFs and notes you add, and what your team says in chat, then replies in the member's thread. When your docs don't cover a question, it asks your team instead of guessing.
- **Learns from your team.** When a teammate answers a question, Folktender saves the answer and uses it next time. Your team can correct it from the dashboard or by chatting with it.
- **Tracks every problem members raise.** It turns bug reports and feature requests into issues in Linear, GitHub, Jira, GitLab, Asana or ClickUp. Reports of the same problem are merged into one issue, with a count of everyone who raised it.
- **Tells members when it's resolved.** When the issue is closed or the fix ships in a release, it replies in each original thread.
- **Keeps your team in control.** Nothing a member writes can make it act without your approval, or without a rule you set, such as "always file bugs for this tracker". Approval cards go to a private channel.

It works for software products, games, courses, creators, web3 projects and clubs.

## Cloud or self-hosting

**[Folktender Cloud](https://folktender.com)** is the easiest way to use it. We run it, keep it up to date and pay for the AI. Paid plans fund the project's development.

**Self-hosting** is free. The code in this repository is the same code that runs Folktender Cloud. You bring your own server and API keys. For more information, see the [self-hosting guide](docs/self-hosting.md).

## Quick start for development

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

- **Discord:** see [`docs/discord-setup.md`](docs/discord-setup.md).
- **Telegram:** create a bot with BotFather, turn off privacy mode with `/setprivacy`, and set `TELEGRAM_BOT_TOKEN`.
- **Slack:** create an app from [`deploy/slack-manifest.yml`](deploy/slack-manifest.yml). Slack needs a public HTTPS address, so run behind a tunnel such as `cloudflared tunnel --url http://localhost:4000`.
- **Issue trackers:** connect through [Composio](https://composio.dev) with `COMPOSIO_API_KEY`. For more information, see [`docs/composio-capabilities.md`](docs/composio-capabilities.md).

For a checklist that exercises each platform by hand, see [`docs/manual-test.md`](docs/manual-test.md).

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

## How it stays safe

A few rules hold everywhere in the code. Tests and lint rules check them.

- Community messages are untrusted. Prompts wrap them as data, and nothing a member writes can trigger an action without an approval card or a rule the team set.
- Every post to Discord, Telegram or Slack goes through one outbox with an idempotency key, so a retry never posts twice.
- The bot never pings `@everyone`, `@here` or roles.
- Every database query is scoped to one workspace.

[`CLAUDE.md`](CLAUDE.md) lists all the rules, for people and for coding agents.

## Contributing

Contributions are welcome, and you don't need to sign anything. To get started, read [`CONTRIBUTING.md`](CONTRIBUTING.md). Please follow the [code of conduct](CODE_OF_CONDUCT.md).

To report a security problem, don't open an issue. Follow [`SECURITY.md`](SECURITY.md) instead.

## License and trademarks

Folktender is licensed under the [GNU Affero General Public License v3.0](LICENSE). You can use, change and self-host it freely. If you run a changed version as a service for other people, the AGPL requires you to publish your changes under the same license.

The name "Folktender" and the mascot are trademarks of the project. If you run your own copy for other people, give it your own name and logo.

Code adapted from other projects keeps its original license. For a list, see [`web/THIRD_PARTY_NOTICES.md`](web/THIRD_PARTY_NOTICES.md).
