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

## Your team can't be online all day. Your members are.

People who took the time to report a problem deserve to hear back. Set it up in about 10 minutes, and it answers, sorts and follows up while you're away.

It works with Discord, Telegram and Slack for your community, and Linear, GitHub, Jira, GitLab, Asana or ClickUp for issues. It's built for gaming servers, creator memberships, courses and clubs too, not only software products.

## How it works

1. **You connect your docs.** Point it at your docs site or repo, then pick the channels it should watch.
2. **It answers from your docs.** It answers in the thread. When your docs don't cover the question, it asks you instead of guessing.
3. **It tracks every issue.** Every report and request becomes a card you can follow. It files the issue in your issue tracker on its own, or waits for your yes if you'd rather decide.
4. **It tells everyone it's fixed.** When the issue closes, it drafts a reply to every reporter. Approve it, and it posts in their original threads.

## Know what your community is asking. Just ask.

Ask the bot in your team chat what members asked most this week. Open the dashboard when you want the detail.

- **Approve or skip each card.** Grouped reports and the questions it wasn't sure about wait here as cards. Turn on rules and routine ones stop asking.
- **Check what it said.** Read every automated answer and fix the ones that missed.
- **Teach it once.** What you fix becomes a fact it uses next time. Add what the team knows but never wrote down, and see which docs it reads.
- **Follow every report to "shipped".** Each report keeps its full story, from the first message in your community to the reply that told everyone it was fixed. Status follows your issue tracker on its own.
- **Know what your community asks about most.** Overview groups the same questions into topics and ranks issues by how many people reported them.

## Questions founders ask first

**Will my community feel like it's run by a robot?**
No. It talks like a friendly person on your team, and you give it your own name and picture. It replies only to questions and to messages addressed to it. When it isn't sure, it asks you instead of guessing.

**Do you use it yourselves?**
Yes. We built it for our own community. Our Discord had 3,000 members and we couldn't keep up, so it started answering their questions, filing their bug reports to GitHub, and replying to each person when the fix was released. That community now has 10,000 members.

**Does it post anything without my OK?**
It answers questions on its own, from your docs, with a link to the page it used. Once you connect an issue tracker, it files new bug reports and requests there itself, adds to the existing issue when it's the same problem, and tells your team what it filed. To OK each one first, turn off "File new bug reports and requests automatically" in Settings. "It's fixed" replies post only after you approve them. It never pings @everyone, @here or roles.

**What happens when it doesn't know the answer?**
It doesn't guess. The question lands in your Inbox as a card, and your answer goes back to the member in their thread. Save it to Knowledge and it can answer the next one itself.

**What can it learn from?**
Your docs site, a GitHub repo, or text you paste in. It also reads PDFs members attach to their messages, up to 20 pages, and the corrections you make in the dashboard.

**Will it flood my channels?**
No. It replies to questions and to messages addressed to it, and gives each report a one-line reply. It stays quiet in read-only channels, and limits how often it replies to any one member.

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
