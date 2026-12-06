# PostHog analytics plan (final)

Status: steps 1 to 6 are done; live in production at `243cb52` since November 14, 2026. Step 7 (dashboards) is under way. To turn it on, set the `POSTHOG_*` variables in `.env.example`. This replaces the earlier draft in this file; section 11 says what was kept from each draft and what was dropped.

## 1. Goal

Answer five questions with data:

1. Which channels bring founders who set a workspace up?
2. Where does setup fail?
3. Do communities get value (answers delivered, issues filed, "it shipped" replies)?
4. Which workspaces come back each week, and which go quiet?
5. What does a workspace cost in AI spend?

The database stays the source of truth. PostHog is the analysis layer. Not in scope: billing, revenue metrics, a customer-facing analytics page, the parked community digest.

## 2. Principles

- **No content leaves the server.** Events carry ids, counts, enums and durations. Never message, answer, memory, doc or chat text; never names, emails, URLs of sources, file names, repo names, tokens or invite links.
- **Community members are not tracked.** No person, no id, no pseudonym. Their activity appears only as workspace-level counts.
- **The server reports outcomes; the browser reports views and clicks.** A success event is sent from one side only.
- **Delivered is not decided.** `answer_delivered` and `shipped_notice_delivered` fire from the outbox's terminal `sent` status, not when a reply is drafted or queued. `unknown` stays unknown.
- **Analytics never changes product behavior.** A capture never throws, never blocks a job, never rolls back a transaction. With no key set, everything is a no-op.
- **Simple for the founder.** No new settings in the dashboard and no consent banner.

## 3. PostHog setup (through the MCP, after sign-in)

- One project, `Community Manager`, in **EU cloud** (the app's data is in Helsinki). If the existing PostHog organization is US-only, stop and ask before creating anything.
- No staging project: there is no staging environment. Only production holds the key. Dev, the simulator, vitest and evals send nothing; the simulator uses a recording fake.
- Group type `workspace`. If group analytics isn't on the plan, every event still carries `workspace_id` and the dashboards break down by it. Don't upgrade a paid plan without asking.

## 4. Identity

| Who | PostHog identity | Notes |
|---|---|---|
| Signed-out visitor | Anonymous, in memory only | No cookie, no local storage, so the privacy page's "no tracking cookies" stays true for visitors |
| Dashboard user | Person `User.id` | Properties: sign-up date, sign-in methods. No name or email; join to the database by id when needed |
| Workspace | Group `workspace` = `Workspace.id` | Properties from the daily rollup (section 7) |
| Bot and worker | Service person `workspace:<id>`, `actor_type=system` | One per workspace, so deleting it deletes that workspace's bot events. Excluded from every human-activity metric |

- The server takes the user, workspace and role from the session, never from what the browser sends.
- Role (`admin`, `member`) is an event property: one person can be admin in one workspace and member in another.
- The browser calls `identify` after sign-in, sets the workspace group in `web/app/w/[wsId]/layout.tsx`, and calls `reset()` on sign-out.
- Telegram sign-in creates users through its own path in `server/src/api/auth.ts`; it must emit `user_signed_up` too.
- Internal workspaces (test and demo) are listed by id in an env variable and tagged `is_internal=true`; dashboards filter them out.

## 5. Web (`web/`)

- `posthog-js` (a stable release), started once from `instrumentation-client.ts`. Read the installed Next.js docs first, as `web/AGENTS.md` requires.
- The key comes from the existing `/api/config`, so it lives in `/opt/cm/.env` and needs no build-time variable.
- **Proxy in Caddy, not a Next rewrite:** `/ingest/*` goes to PostHog EU with the `Cookie` header stripped. A Next rewrite would forward the session cookie to PostHog. Local dev doesn't need the proxy because it sends nothing.
- **URLs are sanitized before capture:** dynamic segments become patterns (`/w/:wsId/feedback/:itemId`), `/invite/[token]` is never captured with its token, and query strings and hashes are dropped except allowlisted `utm_*` values.
- One pageview per route change; check for duplicates on redirects.
- **Signed-out pages** (landing, sign-in, terms, privacy): memory-only persistence, autocapture on, plus `cta_clicked` (location) and `sign_in_started` (method).
- **Dashboard** (`/w/*`): persistent identity after sign-in, autocapture **off** (clicked elements can contain members' words), explicit events only.
- **First-touch attribution without storage:** the landing page's `utm_*` values and referrer host travel in the sign-in callback URL to `/start`, which sends them to the server once; the server attaches them to `user_signed_up` and to the first `workspace_created`. Invited teammates never overwrite a workspace's attribution. Verify Better Auth keeps the callback's query string; if it doesn't, attribution is "unknown", not guessed.
- **Session replay:** on for the landing page, sign-in and onboarding with inputs masked; off everywhere else in the dashboard. Check a real recording before production.
- **Error tracking:** front-end exceptions on, with messages scrubbed of URLs and ids.

Explicit browser events: `cta_clicked`, `pricing_viewed`, `sign_in_started`, `onboarding_step_viewed`, `onboarding_step_submitted`, `onboarding_validation_failed` (step id and a bounded reason only).

## 6. Server (`server/`)

- `posthog-node` behind a new `Analytics` port on `Ctx` (`ports/index.ts`, `core/context.ts`, `entry/context.ts`): the real adapter in production, a recording fake in the simulator, a no-op without a key.
- One typed catalog, `core/analytics.ts`: each event's name, trigger and allowed properties. The adapter drops any property not in the catalog and logs a warning.
- Every event carries: `workspace_id`, `community_id` and `platform` where they apply, `source` (api, bot, worker), `actor_type`, `is_internal`, `app_version` (git commit), `schema_version`. The timestamp comes from `ctx.clock`.
- **Deduplication:** each event's id is derived from the row it describes (for example the `Answer.id` plus the event name), so a retried job sends the same id. Treat PostHog's dedup as best effort; the daily rollup holds the exact numbers.
- **No analytics outbox table.** The SDK's own batching and retries are enough, because every outcome is already a database row and the rollup (section 7) reports exact counts from those rows. Each process (`cm-api`, `cm-bot`, `cm-worker`) flushes on shutdown with a 5-second limit.
- History imports carry `origin=history_import` and never count as activation or value.

### Events

| Stage | Events | Key properties |
|---|---|---|
| Accounts | `user_signed_up`, `user_signed_in`, `sign_in_failed` | method, bounded error category |
| Workspace | `workspace_created`, `workspace_setup_completed`, `workspace_activated` | community type, seconds since creation; each fires once |
| Communities | `community_connected`, `community_connection_failed`, `community_removed`, `community_reconnect_required` | platform, stage, safe error code |
| Knowledge | `knowledge_source_added`, `knowledge_ingestion_completed`, `knowledge_ingestion_failed`, `knowledge_source_removed`, `history_import_completed` | source kind, document and chunk counts, duration |
| Trackers | `tracker_connected`, `tracker_connection_failed`, `tracker_disconnected` | provider |
| Answers | `answer_decided`, `answer_delivered`, `answer_delivery_failed`, `answer_rated`, `answer_corrected` | decision (posted, escalated, silent), latency, citation count, rating |
| Approvals | `card_actioned`, `escalation_resolved` | card kind, action, surface (dashboard or chat), time waiting |
| Feedback | `feedback_captured`, `issue_created`, `issue_creation_failed`, `feedback_declined`, `feedback_marked_shipped` | kind, provider, automatic or approved |
| Ship loop | `shipped_notice_delivered`, `shipped_notice_failed` | platform, delay since shipped |
| Memory | `memory_created`, `memory_updated`, `memory_deleted` | origin, kind |
| Team | `team_invite_created`, `team_invite_accepted`, `team_member_removed`, `team_chat_completed` | role, outcome |
| Settings | `workspace_settings_changed` | names of the settings changed, not their values |
| Reliability | `job_exhausted`, `ai_budget_blocked` | job name, route |
| Lifecycle | `workspace_data_deletion_requested` | none beyond the envelope |

Most team actions already write an `AuditEvent`; the capture goes in the same places, in `core/`, so dashboard and chat actions are both covered.

Not sent as events: one event per community message, and one per model call. Both go through the rollup.

## 7. Daily rollup

A new job in `jobs/handlers.ts`, once a day per active workspace, computed from the database:

- Sets group properties: community type, platforms, communities, team size, sources, tracker connected, setup state, created date.
- Sends one `workspace_daily_stats` event: live messages, questions, answers decided and delivered, escalations opened and still open, issues filed, shipped notices delivered, thumbs up and down, corrections, AI cost and calls by route (from `LlmUsage`).

This gives cost per workspace, health scoring and exact totals without high event volume, and it fills any gap left by a lost event.

## 8. Privacy and deletion

- Update `web/app/privacy/page.tsx` before turning anything on: PostHog as a processor, EU storage, what is collected, that signed-in dashboard use is measured, and how to ask for deletion. Reword the cookie sentence: no advertising cookies; a product-analytics identifier only after sign-in.
- Retention: 12 months for events, 30 days for recordings, if the plan allows setting them.
- **Delete all data** (`core/workspace.ts`) also queues a job that deletes the workspace's service person and its events from PostHog. Deleting a user deletes their person. This needs a PostHog key with person-delete rights in `/opt/cm/.env`; verify the delete-with-events call against a test person first.
- A unit test fails if any event sends a property outside the catalog.

## 9. Metrics and dashboards

**North star: weekly workspaces receiving value.** Workspaces with at least one delivered answer, created issue or delivered shipped notice in seven days, excluding internal workspaces and imports.

| Metric | Definition |
|---|---|
| Setup-ready | An active community, channels chosen, at least one usable source |
| Activation | First value outcome within seven days of `workspace_created` |
| Time to value | Workspace creation to first value outcome: median and share not activated |
| Retention | Activated workspaces receiving value again in week 1 and week 4 |
| Answer delivery rate | Delivered answers / answers decided as posted |
| Escalation rate | Escalated / questions decided |
| Correction rate | Corrected answers / delivered answers |
| Closed-loop rate | Delivered shipped notices / items marked shipped |
| Cost efficiency | AI spend / delivered answers, and spend per value-active workspace |
| At risk | Had value before, none for 14 days; split by whether messages still arrive |

Dashboards, created through the MCP once events flow:

1. **Acquisition and activation:** landing, CTA, sign-up, workspace created, community connected, source added, first value; by referrer and campaign.
2. **Retention:** the north star, week-1 and week-4 cohorts, at-risk workspaces, human activity shown separately.
3. **Product quality:** decisions against deliveries, escalations and how long they wait, corrections, thumbs, issue creation and the ship loop; by platform and community type.
4. **Cost:** AI spend by workspace and route, cost per delivered answer, cost per 1,000 messages.

## 10. Build order

| Step | What | Done when |
|---|---|---|
| 1 | PostHog sign-in, project, group type | Project id and region recorded |
| 2 | Server foundation: port, adapter, fake, catalog, allowlist test, shutdown flush, env names in `.env.example` | `npm run verify` passes; the simulator records events through the fake |
| 3 | Server events and the daily rollup | A new scenario asserts the funnel and outcome events for Discord, Telegram and Slack, each with a `workspace_id`, none with content |
| 4 | Web: init, URL sanitizing, identity, explicit events, attribution, Caddy proxy | Playwright shows one pageview per navigation, no token or query string in any captured URL, nothing stored before sign-in |
| 5 | Privacy page, deletion job | The founder has read the new privacy wording |
| 6 | Deploy when asked (`npm ci` for two new dependencies, keys in `/opt/cm/.env`, the Caddy block) | Real events arrive; outgoing requests checked for private content |
| 7 | Dashboards and cohorts through the MCP | Numbers match a weekly SQL check for one week |

No prompt, retrieval or model change, so no eval run. Web work follows the standing rule: ask before each build step.

Later, when there's a need: LLM traces in PostHog, feature flags and experiments, revenue events once billing exists, a backfill of past outcomes (`is_backfill=true`, original timestamps, never invented pageviews).

## 11. What the cross-check changed

**Kept from the other draft:**
- Delivery events from the outbox's final status, and `unknown` never counted as success.
- URL sanitizing, especially the invite token path.
- The cookie problem with a Next rewrite; the proxy moved to Caddy.
- A service identity per workspace, role as an event property, identity taken from the session.
- Deleting analytics data when a workspace or user is deleted.
- Failure events for setup (`*_failed`), internal-workspace tagging, first-touch attribution, the north-star metric and metric definitions.
- Autocapture off in the dashboard, no names or emails.

**Dropped from the other draft, with the reason:**
- A database analytics outbox with transactional writes, leases, dead letters and reconciliation alerts. It lets an analytics failure roll back product work, and the daily rollup already gives exact numbers from the source rows.
- A staging project. There is no staging environment.
- A consent banner. Signed-out visitors get no cookie or storage instead.
- Per-message and per-model-call events. The rollup covers them at a fraction of the volume.
- Replay fully off. Onboarding recordings are the best view of where the first founders get stuck; the dashboard itself stays unrecorded.
- An analytics-health dashboard and alerts. Revisit when there are more than a handful of workspaces.

## 12. Defaults you can overrule

1. EU region.
2. Replay on for landing, sign-in and onboarding only.
3. No cookie or banner for signed-out visitors; an analytics identifier after sign-in.
4. No names or emails in PostHog.
