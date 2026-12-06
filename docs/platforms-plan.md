# Slack and Telegram: final plan

October 27, 2026. Planning document; no code changed.

This plan merges two drafts: two plans written on October 27. Both were checked against the code and against the Slack and Telegram docs. Section 13 lists what each draft got right and wrong. Where this plan and the other draft disagree, this plan wins.

## 1. Summary

Keep one bot engine. Add Slack and Telegram as adapters behind the `CommunityPlatform` port (`server/src/ports/index.ts:95`). The core logic stays shared: classification, answering, retrieval, memory, feedback merging, issue filing, ship detection, budgets, approvals, the dashboard inbox, and evals.

A product workspace owns many communities: a Discord server, a Slack workspace, a Telegram group. Docs, memories, trackers, feedback items, cards, and the budget belong to the workspace. Rows that point at a place in a chat belong to a community.

The work, in order:

1. Short spike with real Slack and Telegram test communities, to capture event fixtures.
2. A Discord-only refactor onto the community model, with no behavior change.
3. Telegram.
4. Slack, then the Slack Marketplace once the app has 10 active installs.

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| P1 | One workspace per product. A new `Community` table holds each connected Discord server, Slack workspace, or Telegram group. | A founder on two platforms pastes docs once, connects Linear once, and teaches the bot once. The same bug reported on Discord and Telegram becomes one issue, and each reporter hears "it shipped" on their own platform. |
| P2 | The table is named `Community` and the column `communityId`. | `LinkedIssue.connectionId` already means a tracker connection; a second `connectionId` would be ambiguous. |
| P3 | Knowledge is shared across a workspace's communities. There are no per-memory visibility rules in the first release. | Memories only come from places the founder picks: Read channels, the approvals channel, `/remember`, the dashboard, and answers to escalations. Inside one Discord server this already works the same way. The channel picker warns when a private channel is picked as a Read channel. Section 12 asks the founder to confirm. |
| P4 | Dashboard access follows D13: a manager in any of the workspace's communities manages the workspace, checked live on the platform. There's no membership table. | It keeps "no separate roles system". To keep the group small, "manager" is narrow on each platform (section 6.8). |
| P5 | Adapters return message ids that are unique within a workspace. Slack: `C123:1730000000.000100`. Telegram: `-1001234567890:42`. Discord ids stay as they are. | Every existing lookup on `(workspaceId, platformMessageId)` keeps working, and Discord rows need no rewrite. |
| P6 | A Telegram forum topic maps to a channel, not a thread. Telegram has no threads; the bot replies to the message. | A topic is long-lived and holds many unrelated conversations. As a thread key it would merge unrelated "it shipped" replies. |
| P7 | Telegram updates arrive by long polling in the `cm-bot` process, not by webhook. | Telegram keeps an update until the next `getUpdates` call moves the offset past it, which gives at-least-once delivery without a new table or a public URL. Dev and production use the same path. |
| P8 | Slack events arrive over HTTPS in `cm-api` and go straight into BullMQ before the 200 reply. There's no `InboundEvent` table. | Production Redis runs with `appendonly yes` and `noeviction` (`deploy/docker-compose.prod.yml`), so a queued job survives restarts. |
| P9 | Telegram approval cards go to the founder's private chat with the bot. Text actions use force-reply. The dashboard works everywhere. | Answering escalations is how the bot learns. Last week 26 of 30 escalation cards on Discord went unanswered, so a dashboard-only flow would be worse. Section 12 asks the founder to confirm. |
| P10 | Sign-in adds Slack (Better Auth's built-in provider) and Telegram (Login Widget with a small server-side check). It doesn't add email magic links. | Each founder already has an account on the platform they're adding. Email sending is out of scope in `PLAN.md`. |
| P11 | Telegram ships before Slack. | Nothing outside the code gates Telegram. Slack's Marketplace review needs 10 active installs held through the review, so Slack's public launch is gated anyway. |
| P12 | No Slack Connect, no Enterprise Grid, no Telegram broadcast channels, no Telegram Communities in the first release. | Each one changes identity or routing rules, and none is needed to reuse the core. |

## 3. What stays the same

- Retrieval, citations, confidence rules, escalation, corrections, and multi-question answers.
- The memory writer, referee, disputes, and supersession.
- Classification, vague-report questions, duplicate merging, issue drafts, automatic filing (`alwaysCreate`), and its per-member cap.
- Composio, tracker polling, release and deploy checks, and the "is it live?" card.
- Card kinds, `handleCardAction`, atomic decisions, Undo, and the dashboard inbox.
- Budgets, Postgres and pgvector, Redis and BullMQ, the worker, the API, and the deploy shape.
- Stored text stays in Discord markdown. Adapters convert it when they send and normalize incoming text to it, so the dashboard's `RichText` component keeps working.

## 4. Differences between the platforms

| | Discord | Slack | Telegram |
|---|---|---|---|
| Install | Invite link, one global token | OAuth "Add to Slack", one bot token per Slack workspace, stored encrypted | `t.me/<bot>?startgroup=<code>`, one global token |
| Events | Gateway in `cm-bot` | Signed HTTPS in `cm-api`, reply within 3 s, retried on failure | Long polling in `cm-bot` |
| What the bot reads | Every channel it can view | Channels it's a member of | Whole group, with privacy mode off or as an admin |
| Message id | Snowflake | `ts`, unique per channel | Integer, unique per chat |
| Threads | Thread on a message | `thread_ts` | None; a forum topic acts as a channel |
| Reply to the bot | Reply reference | None; @mention only | `reply_to_message` |
| Reading history | Free | 1 request per minute, 15 messages, for unlisted apps | Not available |
| Buttons, forms | Yes, yes | Yes, yes (open a form within 3 s) | Yes, no forms; force-reply instead |
| Private replies | Ephemeral | Ephemeral through `response_url` | Ephemeral messages (Bot API 10.2), delivery not guaranteed |
| Approvals | Private `#cm-approvals` | Private channel the bot creates | The founder's private chat with the bot |
| Manager | Manage Server | Owner, admin, or the installer | Creator, or admin with `can_promote_members` |
| Team | Managers and team roles | Managers and picked members | All admins |
| Mentions | `<@id>`, enforced by Discord | `<@U…>`, enforced by nobody | `tg://user?id=` link; any `@username` pings |
| Format, length | Markdown, 2,000 | mrkdwn, 3,000 per section block | HTML, 4,096 |
| Send dedupe | `nonce` + `enforce_nonce` | None | None |
| Edits, deletes | Both | Both | Edits only |
| Reactions | Yes | Yes | Only when the bot is an admin |
| Attachments | Public CDN URL | `url_private`, needs the token | `file_id`; the download URL contains the bot token |
| Per-server name, logo | Yes | Per message (`chat:write.customize`) | No (one global bot) |
| Commands | `/cm-remember` | `/cm-remember` | `/cm_remember` (letters, digits, underscores only) |
| Removed | `GuildDelete` | `app_uninstalled`, `tokens_revoked` | `my_chat_member`; `migrate_to_chat_id` changes the chat id |

## 5. Data model

Write one migration, apply it to all four local databases (`cm`, `cm_sim`, `cm_test`, `cm_eval`), and rehearse it on a copy of production first.

**New `Community` table:**
- `id`, `workspaceId`, `platform`, `externalId`, `name`, `status` (`active`, `removed`, `reconnect_needed`), `removedAt`, `approvalChannelId`.
- `credentials`: Slack only. It holds the bot token, encrypted with AES-256-GCM using a key from `CREDENTIALS_KEY`.
- `meta`: the Slack team domain and bot user id; the Telegram chat type, the linking founder's Telegram id, and the cached admin ids.
- `settings`: `readChannelIds`, `answerChannelIds`, `teamRoleIds`, `teamUserIds`, `botName`, `botAvatarUrl`, `historyImportedAt`, `historyCursor`.
- Unique on `(platform, externalId)`.

**Changes to existing tables:**
- `Workspace` gets `approvalCommunityId`. `guildId`, `guildName`, `approvalChannelId`, and `platform` stay one release for rollback, then go.
- Workspace-level settings keep budgets, thresholds, and `autoPostShipped`. The channel, team, and appearance settings move to `Community.settings`.
- `CommunityMessage`, `OutboundMessage`, `FeedbackReport`, `ShippedNotice`, and `MentionOptOut` get a `communityId`.
- `Memory.createdByDiscordId` becomes `createdByUserId`. Add `Memory.sourceMessageId`, so `jobs/handlers.ts:24` stops parsing Discord URLs.

**Backfill:**
1. Create one Discord community per workspace.
2. Copy the guild id, name, approval channel, and channel and team settings into it.
3. Set `communityId` on every row.
4. Make `communityId` required in the same migration.

Queued jobs carry row ids, and Discord ids don't change, so jobs already in the queue still run after the deploy.

## 6. Architecture

### 6.1 Port and adapters

- `ctx.platform` becomes `ctx.platforms.for(community)`. It returns an adapter bound to one community, because Slack has a token per workspace. Bound methods drop the `guildId` argument. A job that holds only a row id resolves the community through that row.
- Each adapter declares its capabilities, and core checks capabilities rather than platform names:

  ```ts
  {
    threads: boolean;
    history: 'remote' | 'throttled' | 'none';
    forms: 'modal' | 'force_reply';
    approvals: 'private_channel' | 'founder_chat';
    botProfile: 'per_community' | 'per_message' | 'none';
    sendRecovery: 'nonce' | 'lookup' | 'none';
    maxChars: number;
    label: string;
  }
  ```

- New methods:
  - `render(content, mentions)` converts the stored markdown for the platform.
  - `downloadAttachment(ref)` replaces the Discord CDN allowlist in `core/attachments.ts:11`.
  - `findRecentByNonce` stays, used where `sendRecovery` is `lookup`.
- History returns `{ messages, nextCursor }`. Unsupported methods throw `PlatformError('unsupported')` instead of returning empty success.
- New code goes in `adapters/slack/{client,oauth,events,normalize,render}.ts` and `adapters/telegram/{client,poller,normalize,render,setup}.ts`. Use `@slack/web-api` with retries off for `chat.postMessage`, so a timeout can't post twice. Use a thin `fetch` client for Telegram with `@grammyjs/types` for types. Don't use Bolt: the repo's adapters are thin, and Slack's signature check is about 20 lines.

### 6.2 Receiving events

- **Discord:** unchanged.
- **Telegram:** a `getUpdates` loop in `cm-bot`, alongside the Discord gateway.
  - Normalize each update, call `onMessage`, then move the offset forward.
  - Use a separate bot token for development. Telegram allows one poller per token (two processes on one Discord token double every reply for the same reason).
- **Slack:**
  - Routes: `/api/hooks/slack/events`, `/api/hooks/slack/interactions`, and `/api/hooks/slack/commands`.
  - Mount the routes before `express.json` (`api/app.ts:103`). The signature check needs the raw body, and interactions and commands are form-encoded.
  - Exclude the routes from the dashboard's 300-per-minute IP limit (`api/app.ts:99`). Slack sends events from shared IPs, and too many failed deliveries make Slack turn off the app's event subscription.
  - The handler does five steps: verify the signature, reject timestamps older than 5 minutes, drop retries by `event_id` in Redis, enqueue a `platform.event` job, and return 200.
  - Add `platform.event` to `jobs/handlers.ts` so the simulator runs it too.
- **Slack subscriptions:** `message.channels`, `message.groups`, `reaction_added`, `reaction_removed`, `member_joined_channel`, `app_uninstalled`, and `tokens_revoked`. Don't subscribe to `app_mention`: the message events already include mentions in the channels the bot is in, and a second event type would need its own dedupe.
- **Health:** each transport writes its own heartbeat, and `/health` reports `discord`, `telegram`, and `slack` separately. A quiet Slack endpoint isn't a failure; report the age of the oldest queued job instead.
- **Ignored messages:** messages from bots, including the bot's own echoes. Also Slack subtypes other than `message_changed`, `message_deleted`, `file_share`, and `thread_broadcast`.

### 6.3 Conversation context

Today `readConversation` (`core/conversation.ts`) fetches recent history from Discord before classification. Slack throttles that call and Telegram doesn't offer it.

When `history` isn't `remote`, build the context from Postgres instead:
- Every in-scope message is already stored, including trivial and team ones, so read the `CommunityMessage` rows from the last 30 minutes in the same channel or thread.
- Read the bot's own posts from `OutboundMessage`.
- When the parent message isn't stored, use the `replyToText` that Telegram sends inside `reply_to_message`.

This adds no new store and no new privacy surface.

Because the bot's stored posts carry the footer as `-# …`, change `core/conversation.ts:10` to drop the footer by matching `brand.botFooter`.

Don't send a member's follow-up to Slack's `conversations.replies`. At 1 request per minute, that call can't run on every message.

### 6.4 Sending (the outbox)

The outbox stays the only send path (rule 2). These parts change:

- **Length:** stop truncating to Discord's 2,000 characters when a message is queued (`core/outbox.ts:56`). Each adapter truncates to its own `maxChars` when it sends.
- **Threads:** with `threads: false`, `createThreadName` is ignored, and the bot replies to the message.
- **Crash recovery:**
  - Discord keeps the `nonce`.
  - Slack attaches the nonce as message `metadata` and looks it up before a resend.
  - Telegram can't check. A row found in `sending` after a crash is marked `unknown` instead of being resent, and an inbox card shows it. "Never post twice" holds on every platform.
- **Rate limits:** a 429 with `retry_after` or `Retry-After` re-queues the row with that delay and doesn't count as a failed attempt.
- **Lint and tests:** `tests/unit/no-direct-sends.test.ts` and ESLint also block `chat.postMessage`, `chat.update`, `sendMessage`, and `editMessageText` outside the adapters, and `platform.send` outside the outbox.

### 6.5 Rendering and mention safety (rule 3)

- **Core text:** core keeps writing `<@id>` for the people it means to ping (`core/shipping.ts:241`, `core/answer.ts:373`) and passes `allowedUserIds`.
- **Slack:**
  - Escape `&`, `<`, and `>` in everything.
  - Restore `<@U…>` only for allowed ids. This blocks `<!channel>`, `<!here>`, `<!everyone>`, and `<!subteam^…>`, whether a member or the model wrote them.
  - Never set `link_names`.
  - Convert `**bold**` to `*bold*` and `[label](url)` to `<url|label>`. The `-# ` footer becomes a context block.
- **Telegram:**
  - Use HTML parse mode with escaping. Allowed ids become `<a href="tg://user?id=…">Name</a>`.
  - Break every other `@username` with a zero-width space, the same method as `neutralizeForTracker`.
- **Cards:** card text names people instead of tagging them, so a card decided on one platform reads correctly on another. Change `core/actions.ts:87`, `core/answer.ts:382`, and `core/issues.ts:188` to use display names.
- **Inbound text:**
  - Slack's `<url|label>`, `&amp;`, and user mentions become the stored format.
  - Telegram's `text_mention` and `text_link` entities become `<@id>` and `[label](url)`.
  - The emoji regex in `core/intake.ts:90` also strips Slack `:shortcode:` emoji.

### 6.6 Cards, forms, and commands

**Slack:**
- Cards become Block Kit messages: header, section, fields, context, and actions.
- Each `MODAL_ACTIONS` entry becomes a Slack modal. Open it with `views.open` inside the 3-second window, before any slow work.
- Check that the user is a manager before showing prefill text, and check again on submit.
- Command replies are ephemeral.

**Telegram:**
- Cards are HTML messages with inline buttons in the founder's private chat with the bot. `callback_data` holds `cardId:action`, at most 50 bytes, under the 64-byte limit. Button results show as `answerCallbackQuery` text.
- One-field actions (Answer it, Link, Edit reply, Write the fact) send a force-reply prompt. The founder's reply runs the action.
  - Intake matches a reply to a pending prompt before anything else, so the reply doesn't also become a team fact.
- **Edit & create** needs two fields, so its button opens that card in the dashboard.
- Other text the founder sends the bot privately becomes a team fact, as text in `#cm-approvals` does today (D19c). `/cm_remember` works the same way.
- Commands are registered with `is_ephemeral` (Bot API 10.2), so `/cm_optout` and `/cm_status` replies are visible only to the sender.
- Ephemeral messages may not arrive and can expire, so never send a card as one.

**Actors:**
- Each card action carries a verified actor: the platform user in the community where they clicked, or the dashboard user's linked account.
- A Telegram anonymous admin (`sender_chat` equal to the group) counts as team for learning but can't act on cards or commands.
- A post auto-forwarded from the group's linked channel (`is_automatic_forward`) counts as a team message, so release announcements teach the bot.

### 6.7 History import

- **Discord:** unchanged.
- **Slack:**
  - Page by cursor at 1 request per minute. 5,000 messages at 15 per call takes about 5.5 hours.
  - Fix the stop condition in `core/importHistory.ts:36` (`page.length < 100`), which stops after Slack's first 15-message page.
  - Store the cursor in `Community.settings.historyCursor`, so the import resumes after a restart.
  - The dashboard says the import is slow.
- **Telegram:** skipped. The dashboard says the bot starts from when it was added.

### 6.8 Dashboard, sign-in, and access

**Sign-in:**
- Keep Discord.
- Add Sign in with Slack, using Better Auth's Slack provider.
- Add Sign in with Telegram, using the Login Widget. Verify its hash on the server with the bot token, which needs `/setdomain` in BotFather. Don't use the community `better-auth-telegram` plugin until someone has reviewed its code.
- Linked accounts let one founder use all three.

**Manager on each platform:**
- Discord: Manage Server.
- Slack: owner or admin, or the installer.
- Telegram: the creator, or an admin with `can_promote_members`. Many groups make their moderators admins, so this is narrower than "any admin".

**`requireWorkspace` (`api/app.ts:126`):** the user must be a manager in at least one of the workspace's communities, checked live with the matching linked account.

**`/me` (`api/app.ts:137`):**
- Discord: as today.
- Slack: the communities for the user's Slack team.
- Telegram: communities whose cached admin ids include the user. The cache refreshes from `getChatAdministrators` when the group is linked, on `chat_member` updates, and every hour. Telegram has no "my groups" API.

**Adding a community:**
- The founder adds a community from the home page, which creates a new workspace, or from Settings, which attaches it to the current workspace.
- Only a manager of that workspace can generate the setup code.
- Attaching shows a notice: what the team says in this community's Read channels can be used in answers in the other communities.

**Settings:**
- A Communities list, with a channel picker per community. Telegram lists the group and the forum topics the bot has seen; the Bot API has no method to list topics.
- Slack offers a team-member picker.
- The team-roles field shows on Discord only.
- The bot name and logo are per message on Slack and hidden on Telegram. Slack's `icon_url` needs a public URL, so the API serves the uploaded logo.

**Copy:**
- Text that says "Discord" in the onboarding, settings, home, terms, and privacy pages depends on the platform.
- `core/answer.ts:347`, `core/issues.ts:45`, `core/issues.ts:212`, and `config/brand.ts:9` use the adapter's `label`.
- `core/prompts.ts:23`, `:44`, `:69`, `:98`, and `:140` take the platform name. The Discord text stays byte-for-byte the same.

### 6.9 Lifecycle

- **Removal:** when the bot leaves a community, that community is marked `removed`. After 7 days its rows are deleted (messages, outbound messages, reports, notices, opt-outs). The workspace is purged only when its last community has been gone 7 days. Update `purgeRemovedWorkspaces` and delete-all to match.
- **Slack:** `tokens_revoked` marks the community `reconnect_needed` without deleting anything. Pending sends to it pause.
- **Telegram:** on `migrate_to_chat_id`, the `externalId` changes and the message id prefix changes from then on.
- **Removing one community** leaves the docs and the other communities untouched.

## 7. Setup flows

### Telegram

1. In BotFather, turn privacy mode off (it only applies to groups the bot joins afterward), set the commands, and set the dashboard domain.
2. The founder signs in to the dashboard and clicks **Add Telegram**.
3. The founder taps **Open the bot** (`t.me/<bot>?start=<code>`). This starts the private chat that carries approval cards and links the founder's Telegram id. The code is single-use, expires in 10 minutes, and belongs to the browser session.
4. The founder taps **Add to your group** (`t.me/<bot>?startgroup=<code>`).
5. In the group, the bot checks with `getChatMember` that the sender of the code is the founder linked in step 3 and a manager of the group. Then it creates the community. A group that adds the bot without a valid code gets no replies.
6. The dashboard shows whether the bot receives all messages. Otherwise it explains how to make the bot an admin, or how to remove and add it again.

### Slack

1. Commit an app manifest (`deploy/slack-manifest.yml`).
   - Bot scopes: `channels:history`, `channels:read`, `channels:join`, `groups:history`, `groups:read`, `groups:write`, `chat:write`, `chat:write.customize`, `commands`, `reactions:read`, `users:read`, `files:read`, and `team:read`.
   - Include the event subscriptions from section 6.2 and the URLs for interactivity, commands, and OAuth.
2. The founder clicks **Add to Slack**. The OAuth `state` is single-use, expires, and belongs to the session and the workspace.
3. The callback calls `oauth.v2.access` and stores the encrypted token, team id and domain, and bot user id. It checks with `users.info` that the installer is an owner or admin. If they aren't, the installer becomes the only manager until an admin signs in.
4. When the founder picks channels, the bot joins the public ones. The picker marks private channels with "invite the bot with `/invite`" and warns that the bot learns from them.
5. The bot creates the private `cm-approvals` channel and invites the installer.
6. Development uses a separate cm-dev Slack app with Socket Mode, so it needs no tunnel. Production uses HTTPS, because Socket Mode apps can't be listed in the Marketplace.

## 8. Migration and deploy

1. Take a `pg_dump` in addition to the nightly backup.
2. Run the additive migration and backfill from section 5.
3. Deploy the code that reads communities, with a deploy that restarts all four services together.
4. Watch a live community for a day: answers, cards, and a test bug report the founder posts.
5. Drop the old `Workspace` columns in a later release.
6. Add the new environment variables to `.env.example` and `/opt/cm/.env`, and make the Discord variables optional so one platform can run alone:
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`
   - `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`
   - `SLACK_APP_TOKEN` (development only)
   - `CREDENTIALS_KEY`
7. Caddy already routes `/api/*`, so it needs no change. The Slack request URLs and the Telegram Login Widget domain must change when a real domain replaces sslip.io.

Rollback: before any Slack or Telegram data exists, revert the code and keep the migrated data, because the old columns are still filled. After that, turn the new platform off instead of reverting.

## 9. Core changes

| File | Change |
|---|---|
| `core/context.ts`, `entry/context.ts` | `platforms` registry instead of one `platform`; Discord optional |
| `core/workspace.ts:12`, `:36`, `:62`, `:76` | Lookup, join, leave, approvals, and `memberRoles` work per community; add `teamUserIds` |
| `core/intake.ts` | Resolve the community; match force-reply prompts first; Telegram anonymous admins; `:90` emoji regex |
| `core/outbox.ts:56`, `:89`, `:107` | Per-platform length; skip threads; recovery by capability; the `unknown` status |
| `core/conversation.ts` | Context from Postgres when history isn't remote; `:10` footer match |
| `core/attachments.ts:11` | `downloadAttachment` through the adapter |
| `core/cards.ts` | Post to the workspace's approval community |
| `core/actions.ts:87`, `core/answer.ts:382`, `core/issues.ts:188` | Names instead of `<@id>` on cards |
| `core/answer.ts:347`, `core/issues.ts:45`, `:212`, `config/brand.ts:9` | Platform label |
| `core/answer.ts:451` (`onReaction`) | Find the community first, then the outbound row in that workspace; today it searches every workspace |
| `core/feedback.ts:28` (`placeName`) | `#name` without the Discord-only `<#id>` |
| `core/shipping.ts` | Mentions checked in each notice's community |
| `core/importHistory.ts:36` | Cursor paging and the stop condition |
| `core/commands.ts` | Command names per platform; same handler |
| `core/prompts.ts` | Platform name as a variable |
| `jobs/handlers.ts:24` | Use `sourceMessageId` |
| `api/app.ts`, `api/auth.ts`, `entry/api.ts` | Hook routes, limiter exemption, sign-in providers, access checks, `/me` |

## 10. Tests

**Simulator:**
- Split `FakeDiscord` into a shared fake world and FakeDiscord, FakeSlack, and FakeTelegram subclasses.
- Each fake enforces its platform's rules: id formats, no history or throttled history, no nonce, mention syntax, length limits, no forms on Telegram, topics as channels.
- Add `--platform discord|slack|telegram|all` to the simulator run. Scenarios skip what a platform can't do.
- About 40 places in the harness and scenarios use `.discord.` directly. The rest already go through `guild`, `say`, `click`, `command`, and `publicIn`.

**New scenarios:**

| Area | Cases |
|---|---|
| Identity | Same message number in two Telegram chats; anonymous admin; forwarded setup code; non-manager setup; a user from workspace A can't open workspace B |
| Inbound | Slack retry with the same `event_id`; duplicate Telegram update; edit before classification; bot echo ignored |
| Routing | Slack thread reply; Telegram topic as channel; deleted parent; two reports in one Telegram topic get two "it shipped" replies |
| Context | A Telegram follow-up uses stored messages and the bot's last reply; no `conversations.replies` call per Slack message |
| Outbound | Crash after a Telegram send is marked `unknown`, not resent; 429 waits without counting an attempt; revoked Slack token pauses sends |
| Safety | `<!channel>`, `<!subteam^…>`, and `@username` injected by a member or the model never ping |
| Approvals | The same action from the dashboard, Discord, Slack, and Telegram gives the same result; double click; forged callback; non-manager modal prefill |
| Cross-platform | One bug reported on Discord and Telegram becomes one issue and one reply on each platform; removing Telegram leaves Discord working |
| Lifecycle | Group migrates to a supergroup; one community removed while another stays live |

**Unit and integration tests:**
- Unit: renderers, id codecs, Slack signature check, Telegram login hash, credential encryption.
- Integration: `tests/integration/api.test.ts` covers the new access rules.

**Evals:**
- The Discord prompt text is unchanged, so the Discord baselines don't need a rerun.
- Run the `mentions` and `answers` suites once with the platform set to Slack and once to Telegram, about $0.15 each.

**Fixtures and manual tests:**
- Phase 0 captures real event payloads, with personal data removed, as adapter fixtures.
- `docs/manual-test.md` gets Slack and Telegram sections. The founder posts the test messages.

## 11. Phases

| Phase | Scope | Gate |
|---|---|---|
| 0. Spike | Register the cm-dev Slack app and a dev Telegram bot. The founder creates a test Slack workspace and Telegram group and posts sample messages. Capture fixtures; confirm privacy mode, topics, anonymous admins, ephemeral commands, and Slack's history limit on the app's own install. | Fixtures in the repo; the section 4 table confirmed or corrected |
| 1. Foundation | Section 5 migration, registry and capabilities, `onReaction` scoping, `sourceMessageId`. Built October 27 on branch `platforms-foundation`. Moved to phase 2: per-community channel settings, card names, the prompt variable and simulator `--platform`, since each only matters once a second platform exists | `npm run verify` passes with no scenario changes; deployed; a live community watched for a day |
| 2. Telegram | Adapter, poller, setup flow, cards and force-reply in private chats, context from Postgres, FakeTelegram, dashboard setup, attaching to an existing workspace. Built October 27 on branch `platforms-foundation`. Changed from this plan: channel settings stay on the workspace (ids can't collide across platforms); sign-in goes through the bot instead of the Login Widget, which needs a registered domain; Telegram scenarios T1–T9 instead of `--platform` on every scenario | All scenarios pass; the founder runs the Telegram manual test |
| 3. Slack | OAuth, events, Block Kit, modals, slow import, FakeSlack, Sign in with Slack. Built October 27 on branch `platforms-foundation`. Changed from this plan: HTTPS events through a tunnel in development instead of Socket Mode; a thin `fetch` client instead of `@slack/web-api`; no history import and `unknown` instead of a metadata lookup, since history is throttled; one bot name and logo; Slack scenarios SL1–SL8 | Same; the app collects 10 active installs |
| 4. Launch | Marketplace submission, privacy and terms updates, real domain | Marketplace review passed for public Slack listing |

The other draft estimated 21 to 33 engineer-days for a larger scope: five new tables, a dual-write bridge, an inbound event table, and per-memory visibility. This plan drops those. Estimate again after phase 0.

Fix these existing gaps separately; this plan doesn't need them:

- A crash between storing a message and queueing its classification (`core/intake.ts:74`) leaves the message unclassified. A repeatable job that queues unclassified messages older than a few minutes would close it.
- The same gap exists between classification and the answer and feedback jobs.

## 12. Open decisions for the founder

1. **Shared knowledge (P3).** Decided October 27, 2026: yes. One workspace's communities share its docs and memories.
2. **Telegram approvals (P9).** Decided October 27, 2026: cards go to the founder's private chat with the bot.
3. **Order (P11).** Decided October 27, 2026: Telegram first, then Slack.
4. **Slack listing.** Run Slack as an unlisted app until it has 10 active installs. Until then, Slack history import is slow.

When work starts, update `docs/manual-test.md` and the privacy and terms pages, which name Slack and Telegram as processors.

## 13. Cross-check of the two drafts

**Taken from the other draft:**
- Telegram topics aren't threads (P6).
- `onReaction` searches every workspace (`core/answer.ts:451`).
- The import stop condition (`core/importHistory.ts:36`).
- The outbox truncates to Discord's limit when a message is queued (`core/outbox.ts:56`).
- Exempt the Slack hooks from the IP limiter.
- Turn off SDK retries on sends.
- Anonymous Telegram admins.
- Underscore command names.
- Exclude Slack Connect and Enterprise Grid.
- Build context from stored messages instead of a cache.
- The `unknown` delivery state.
- A spike before building.
- Telegram's ephemeral messages and Communities. Verified: Bot API 10.2, July 14, 2026.
- Slack's 10-install Marketplace rule. Verified: changelog of September 1, 2026.

**Simplified from the other draft:**
- `PlatformInstallation`, `WorkspaceMembership`, `PlatformIdentity`, and `InboundEvent` aren't needed. A Slack install is one community, D13 keeps live checks, Better Auth's `account` table maps identities, and the BullMQ queue is persistent.
- The dual-read bridge and job versioning aren't needed. Discord ids and job payloads don't change.
- The new unique key `(connectionId, channelId, platformMessageId)` is replaced by workspace-unique ids (P5), which avoids touching every lookup.
- The Telegram webhook is replaced by polling (P7).
- Email magic links are replaced by platform sign-in (P10).
- Per-memory visibility rules are replaced by shared knowledge with a warning (P3).
- Dashboard-only Telegram approvals are replaced by approvals in the founder's private chat (P9).
- `app_mention` isn't subscribed, so there's no overlap to dedupe.
- Slack ships after Telegram (P11).

**Corrected from the first draft:**
- Telegram has had ephemeral messages since Bot API 10.2.
- Telegram topics are channels, not threads.
- The Redis message buffer is replaced by context from Postgres.
- Cards show names instead of `<@id>`.
- Telegram "manager" is narrowed to the creator or admins who can promote members.

## Sources

- [Telegram Bot API changelog](https://core.telegram.org/bots/api-changelog): ephemeral messages and Communities (10.2), member tags (9.5), no method to list forum topics.
- [Telegram Bot API](https://core.telegram.org/bots/api): `EphemeralMessageParameters`, `getUpdates`, `getFile`.
- [Slack: rate limit changes for non-Marketplace apps](https://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps/): 1 request per minute and 15 objects for `conversations.history` and `conversations.replies`.
- [Slack: Marketplace install requirement](https://docs.slack.dev/changelog/2026/09/01/slack-marketplace-install-requirement): 10 active workspace installs, held for the whole review.
- [Better Auth: Slack provider](https://better-auth.com/docs/authentication/slack).
- [better-auth-telegram](https://github.com/vcode-sh/better-auth-telegram): community plugin, not reviewed.
