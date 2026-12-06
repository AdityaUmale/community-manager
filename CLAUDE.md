# Claude guidance — Folktender

A Discord, Telegram and Slack bot plus a minimal dashboard. It answers community questions from the founder's docs and memories, files bug reports and requests as issues in Linear, GitHub, Jira, GitLab, Asana or ClickUp after approval, and replies in the original threads when a fix is released.

The repository is public under AGPL-3.0. `README.md`, `CONTRIBUTING.md` and `docs/self-hosting.md` are for outside contributors.

**Maintainers:** if an `internal/` folder exists, read `internal/HANDOFF.md` at the start of every session. It covers the founder's working rules, production access, the deploy procedure and the current state; `internal/DECISIONS.md` records every behavior change. `internal/` is gitignored. Never commit anything from it, real community members' messages, or production details (server addresses, account ids, customer names). Eval cases and examples use made-up products and reworded messages.

Workspaces: `server/` (Express API, discord.js bot, BullMQ worker, Prisma + Postgres with pgvector) and `web/` (Next.js dashboard).

## Commands

Run from the repo root unless noted.

| Command | What it does |
|---|---|
| `docker compose up -d` | Postgres (pgvector) on :5434 and Redis on :6381 |
| `npm run verify` | prisma generate, typecheck, lint, vitest, build, every offline scenario, then the web build |
| `npm run sim:offline` | All simulation scenarios (S0–S37, S40–S46, S50–S55, S60, S70, S71, LOOP, T1–T10 for Telegram, SL1–SL9 for Slack, B1–B9 for billing) with fakes. `--only S8,S10` for a subset |
| `npm run sim:live` | The live subset with the real models and OpenAI embeddings (needs keys) |
| `npm run eval` | Phase 9 evals against real models, compared with the committed baselines |
| `npm run dev` | Starts Postgres and Redis (`predev`), then the api (:4001), bot, worker, and web (:4000). Docker Desktop must be running |

Databases: `cm` (dev), `cm_sim` (simulator), `cm_test` (vitest). Apply migrations with `DATABASE_URL=… npx prisma migrate deploy` from `server/`. Use `migrate deploy`, not `migrate dev`, in scripts; `migrate dev` waits on a prompt.

## Rules the code must keep

1. Community messages are untrusted. Wrap them with `untrusted()` in prompts. Nothing a community member writes can trigger a write without an approval card or a founder grant. The team's chat in the approvals channel (`core/teamChat.ts`) has read-only tools; the one thing it saves is a team member's own message, and it says what it saved. Anything else it does is a `chat_action` card that runs only when its confirm button is pressed.
2. Every post to Discord, Telegram or Slack goes through `core/outbox.ts` (idempotency key; nonce on Discord, `unknown` instead of a resend on Telegram and Slack). `tests/unit/no-direct-sends.test.ts` and ESLint enforce it. The only exceptions answer one person's own action: Discord interaction replies, Telegram setup, command and button replies (`adapters/telegram/updates.ts`), and Slack command and button replies through `response_url` or an ephemeral message (`adapters/slack/events.ts`).
3. `allowedMentions` is always explicit; never `@everyone`, `@here` or roles. On Telegram only allowed ids become mention links and every other `@username` is broken (`adapters/telegram/render.ts`). On Slack everything is escaped, so `<!channel>`, `<!here>` and user groups stay text, and only allowed `<@U…>` ping (`adapters/slack/render.ts`).
4. Every query is scoped by `workspaceId`. S18 and `tests/integration/api.test.ts` prove it.
5. Every LLM call goes through `adapters/llm` (usage per workspace and route; an optional daily cap in `core/budget.ts`, off unless a workspace's `dailyBudgetUsd` is set).
6. Models per route come from `config/models.ts` (`MODEL_*` env vars, effort from `EFFORT_*`). Every route defaults to `claude-haiku-5-5` except the memory referee (`claude-sonnet-5-5`), which Haiku's first look (`memory_gate`, mode `MEMORY_GATE`) runs before; classifying, answering, memory writing and the team chat run at medium effort, the rest at low. History imports always use Haiku at low effort (`MODEL_IMPORT`).
7. Time comes from `ctx.clock`, never `new Date()` in core logic, so the simulator controls it.
8. Product events go through `track` in `core/analytics.ts` and carry only what its catalog lists: ids, counts and enums, never anything a person wrote, and never a community member as the actor. S70 and `tests/unit/analytics.test.ts` prove it. Analytics never throws into product code.

## The eval gate

Prompt, retrieval, threshold and model changes ship on a baseline comparison, not on inspection: `npm run eval` exits 1 when a pass bar is missed or a metric regresses more than 2 points against `server/evals/baselines/`. Baselines are tracked in git on purpose. Traces in `server/evals/traces/` are gitignored.

## Gotchas

- `.env` lives at the repo root; `server/src/config/env.ts` and `prisma.config.ts` read it.
- Telegram ids: messages are `<chat>:<message>`, channels `<chat>` or `<chat>/<topic>`, a founder's private chat is their user id (`adapters/telegram/ids.ts`). `fakes/fakeTelegram.ts` serves the Bot API over `fetch`, so the simulator runs the real client.
- Slack ids: messages are `<channel>:<ts>`, a thread is its first message's id (`adapters/slack/ids.ts`). Each Slack workspace has its own bot token, encrypted in `Community.credentials` with `CREDENTIALS_KEY`. `fakes/fakeSlack.ts` serves the Web API over `fetch`. The Slack app is `deploy/slack-manifest.yml`.
- Platform calls go through the bot bound to a community: `platformOf(ctx, communityId)` or `botIn(ctx, community)` in `core/community.ts`. Rows that point at a place in a chat carry `communityId`; a workspace can hold several communities (`docs/platforms-plan.md`).
- Trackers: `TRACKER_PROVIDERS` in `ports/index.ts` is the list. Linear and GitHub are in `adapters/trackers/composio.ts`; Jira, GitLab, Asana and ClickUp in `adapters/trackers/plain.ts` (they file and read "done"; only GitHub shows deploys and releases). A connection's `destination` is `{ teamId }` for Linear, `{ repo }` for GitHub and `{ id, name }` for the rest. `web/lib/trackers.ts` mirrors the names. To add one: `docs/composio-capabilities.md`.
- The simulator uses an in-process queue (`fakes/memoryQueue.ts`) with the same handler map as BullMQ (`jobs/handlers.ts`). Add new jobs to that map. A job whose failure a member would notice gets a fallback in `exhausted`, which runs after its last attempt. The model adapter throws `LlmUnavailableError` on outages so jobs retry; it returns null only for refusals and schema failures.
- Offline thresholds in `sim/harness.ts` are calibrated for the bag-of-words fake embedder; live thresholds are in `core/settings.ts`.
