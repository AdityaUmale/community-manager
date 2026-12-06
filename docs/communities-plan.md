# Every kind of community: plan

November 7, 2026. Planning document; no code changed.

The founder decided to serve gaming, creator, course, and web3 communities alongside software products. The first version had excluded them. This plan merges two research passes made on November 3. Both were checked against the code. Section 12 lists what each got right and wrong. Where they disagree, this plan wins.

There are no pilots. Every type ships to real users once its evals pass, and real users are the test: section 9 says how their traffic is watched and turned into eval cases.

## 1. Summary

Keep one engine. A community type, chosen with one setup question, changes four things:

- The words in prompts, cards, and replies ("problem" instead of "bug", "organizers" instead of "developers").
- The shape of a report (which lesson and cohort, instead of steps to reproduce).
- What "done" means (a lesson fixed, a patch released, a post published), and whether a tracker is needed.
- The guardrails (no financial advice in web3, paid content stays with paying members).

Everything else stays shared: classification, retrieval, answering, escalation, memory, merging, approvals, the outbox, the inbox, budgets, and evals.

The work, in order:

1. Write an eval set per type and record baselines, for the types and for software.
2. Release every type at once: the type, its wording, "done" without a tracker, PDF upload, web3 guardrails, areas, and large-community setup.
3. Add update feeds and events.
4. Add other languages.

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| C1 | One setup question, "What is your community about?", with six types: software product, game, course or coaching, creator or membership, web3 project, club or organization. The type is stored on the workspace and can be changed in Settings. Existing workspaces are software products. | A workspace is one product or project, so it has one type. One question fits the rule of keeping setup simple. |
| C2 | The software type keeps today's prompts byte for byte. Other types swap in a short type block, the way `forPlatform` swaps the platform name (`server/src/core/intake.ts:146`). | The current baselines stay valid, and OpenMausBot can't regress. Telegram was added the same way. |
| C3 | The internal classes stay `question`, `bug`, `request`, `praise`, and `other`. Only labels change: course, creator, and club types say "problem" for `bug`. | No migration. Filters, insights, and the inbox keep working. |
| C4 | Trackers are optional for every type. Without one, the inbox is the tracker: **Done** with a one-line outcome, or **Declined** with an optional reason. The outcome line becomes the reply in the original threads. Only software, game, and web3 types say "shipped". | Course, creator, and club teams don't use Linear or GitHub. Manual completion already exists (`server/src/core/shipping.ts:413`), but its reply must say "shipped" (`server/src/core/prompts.ts:247`). |
| C5 | No Assigned, In progress, owner, or due date in the first release. | The founder's rule is no new steps unless clearly needed. Add them when users ask. |
| C6 | Areas ship in the same release as the types (section 6.6). | Retrieval filters only by workspace (`server/src/core/retrieval.ts:116-157`). A memory's `scope` is a free-text condition (`server/src/core/prompts.ts:205`), not access control. Without pilots, any course or creator community with free and paid channels can join on day one, and a fact learned in a paid channel would be answered in a free one. |
| C7 | Moderation, engagement features (levels, XP, giveaways), member verification and token gating, and matchmaking stay out of scope. | They're different jobs with established tools (MEE6, Carl-bot). Gaming and web3 communities want them, but doing them badly would cost more trust than skipping them. |
| C8 | Knowledge stays in English. Answering in the member's language comes in Phase 3, after evals. | Gaming, web3, and Telegram communities are multilingual. Keyword search uses the English dictionary (`server/src/core/retrieval.ts:123`), so this needs real work, not a prompt line. |
| C9 | Large-community setup ships with the types: when a server has more than 10,000 members, setup recommends picking help channels as Read channels. Cost per 1,000 messages is measured from production, per type. | Anyone can add a large server once every type is open. Each message that passes the free prefilter costs a classify call. The default cap is $2 a day (`server/src/config/env.ts:42`), and the bot stops for the day when it's reached. A Telegram group is read whole. |
| C10 | Health, mental health, peer support, legal, immigration, and trading-signal communities aren't a type. | Their questions need professional judgment or care, and a wrong answer harms someone. |
| C11 | One landing page for every type: it's one product. No page per type. *(Changed November 9, 2026, by the founder: the plan had a page per type.)* | One product, one pitch. The page's software-only wording is a separate design change (section 5, Landing). |
| C12 | No pilots. Real users are the test, watched with a per-type check (section 9). Tracker and connector choices, owners and due dates, and per-type prices wait until users ask. | The founder's decision. What only pilots could tell us is deferred, not guessed. |

## 3. Community types

| Type | Examples | Members ask | They report or request | "Done" means | Knowledge lives in | Tracker |
|---|---|---|---|---|---|---|
| Software product | Apps, devtools, AI tools, SaaS. Hardware and consumer brands use this type for now. | Setup, pricing, limits, downloads | Bugs, feature requests | A release, a completed issue, or a deploy | Docs site, repo, changelog | Linear, GitHub |
| Game | An indie or mid-size studio's official server | Platforms, saves, servers, events, roadmap | Crashes, bugs, balance, suggestions | A patch released | Wiki, patch notes, store page, announcement channel | Linear, GitHub, or the inbox. Jira or Trello if users ask |
| Course or coaching | Cohort courses, coaching programs, exam prep | Replays, call times, access, deadlines, refunds | A broken lesson, a missing resource, a session request | A lesson fixed, a resource added, a session scheduled | PDFs, Google Docs, Notion, course site | The inbox |
| Creator or membership | Creator servers, Patreon-linked communities, paid memberships such as Superpath on Slack | Perks, tiers, schedule, links, access | Content requests, perk problems | A post published, a problem fixed | Announcements, about pages, pinned posts, PDFs | The inbox |
| Web3 project | A protocol's or app's Discord or Telegram | Official links, dates, how to claim, bridge, or stake, wallet errors | App bugs, requests | A release | Docs site (often GitBook), announcements | Linear, GitHub |
| Club or organization | Professional networks, alumni, hobby clubs, gaming guilds, nonprofits, local groups | Rules, events, how to join or post, who to contact | Requests to organizers, venue or logistics problems | Done, scheduled | Pinned posts, a rules doc, Google Docs | The inbox |

Guardrails by type:

- **Game:** never promise a release date the team didn't give. Members can be young, so keep the tone plain and kind, and never ask for personal details.
- **Course or coaching:** refunds and personal cases go to the team. Paid content stays in its area. Requests tied to one cohort aren't merged with another cohort's.
- **Creator or membership:** billing goes to the team. Tier content stays in its area. Replies use the creator's tone from the profile.
- **Web3:** no financial advice, price talk, or predictions. A link or address in a reply must appear verbatim in team-approved knowledge; links already must appear in the evidence. The bot never asks for a seed phrase or private key. When a member posts one, the bot tells them to delete it and move their funds. The profile states that the team never sends DMs first.
- **Club or organization:** advice, introductions, and support between members stay human. Local facts change often, so memories carry validity dates (the memory writer already supports them).

## 4. What stays the same

- Adapters, the outbox, mention safety, and the community model.
- Retrieval, citations, confidence rules, escalation, corrections, and multi-question answers.
- The memory writer, referee, disputes, and supersession. Team posts in a Read channel already become memories, so an announcement channel picked as a Read channel already teaches the bot.
- Merging, automatic filing (`alwaysCreate`), cards, approvals, Undo, and the dashboard inbox.
- Composio, tracker polling, release and deploy checks for the types that use trackers.
- Budgets, the deploy shape, and the eval gate.

## 5. What has to change

| Area | Today | Where |
|---|---|---|
| Prompts | Every route says "software product". `detailed` means "a developer could start from it". Examples are apps and SDKs. Issue-draft and memory prompts say "Discord" on every platform. | `server/src/core/prompts.ts:32, 43, 55, 84, 160, 193, 259` |
| Report shape | Issues have steps to reproduce, error, and environment. | `server/src/core/issues.ts:22-37` |
| "Done" | Automatic completion follows Linear and GitHub. Manual completion says "shipped". | `server/src/core/shipping.ts`, `server/src/core/prompts.ts:245-247` |
| Knowledge sources | A docs site, a GitHub repo, or pasted text. PDFs are read only as attachments, up to 20 pages. | `SourceKind` in `server/prisma/schema.prisma`, `server/src/core/attachments.ts` |
| Access | Knowledge and memories are shared across the workspace. | `server/src/core/retrieval.ts:116-157` |
| Volume | Every message past the free prefilter is classified. | `server/src/core/intake.ts:100`, `server/src/core/budget.ts` |
| Language | English only. | `server/src/core/retrieval.ts:123` |
| Dashboard words | Bugs, requests, shipped. | `web/` (another session edits `web/`; ask before each web step) |
| Landing | API keys, SDK support, Linear tickets. | `web/components/landing/` |
| Evals | Every dataset is a software app (Driftnote). | `server/evals/datasets/` |

## 6. Design

### 6.1 The community type

- `Workspace.communityType`, an enum with the six types, defaulting to `software`. One migration, applied to all four databases.
- Setup asks the question once, after the platform is connected and before sources. Settings shows it under the profile.
- The profile draft (`PROFILE_DRAFT_SYSTEM`) reads the type, so a course's profile says what the course teaches and who it's for, not "pricing and key links" for a product.

### 6.2 Prompts

- Each route keeps one prompt. A `forType(prompt, type)` helper inserts a short block per type: who runs it, what members report, who acts on reports, and three examples. For `software`, the helper returns the prompt unchanged.
- The classify block also says what stays between members for that type ("Who wants to study together?" is `other`; "Can we have a weekend workshop?" is a request to the organizers).
- Issue-draft and memory prompts use `forPlatform` too, which fixes "Discord" on Slack and Telegram. This changes software prompt text on Slack and Telegram only, so it runs the software suites (section 8).

### 6.3 Report shape

| Type | Sections of a drafted item |
|---|---|
| Software, web3 | Today's: what happened, expected, steps, error, environment, missing. Web3 adds the chain and the transaction link when given, and never asks for wallet secrets. |
| Game | What happened, platform, game version, steps, missing. |
| Course or coaching | What's wrong or wanted, which lesson or module, which cohort, who's affected. |
| Creator, club | What's wanted or wrong, who's asking. |

The "ask for details" reply asks for the missing sections of that type.

### 6.4 Done without a tracker

- An inbox item without a linked issue has **Done** and **Declined**. Done asks for one outcome line ("The replay is up: <link>"). Declined asks for an optional reason and whether to tell the members.
- The reply drafts from the outcome line, with the item's reporters mentioned, through the outbox, approve-first like today's shipped replies. The auto-post setting covers it.
- The word "shipped" appears only for software, game, and web3.

### 6.5 Knowledge sources

1. **PDF upload** as a source, reusing the attachment reader. Uploads get a higher page limit than member attachments, whose 20-page limit caps the cost per message.
2. **Update feeds** (Phase 2): an announcement channel or an RSS feed, such as Steam news, a blog, or YouTube. When a new post matches an open item, the bot sends a card: "Patch 1.4 mentions the crash on load. Mark #12 done and tell 4 people?" The post also becomes knowledge.
3. **A Google Docs or Notion connector** when users ask for one.

### 6.6 Areas (groups of channels)

Decided November 7, 2026: an area is a named group of channels, such as "Members" or "Cohort 3". A channel in no area is open to everyone.

**Data:**
- `Area` (`id`, `workspaceId`, `name`) and `AreaChannel` (`areaId`, `communityId`, `channelId`, unique on `communityId` and `channelId`). An area belongs to the workspace, so one area can hold a Discord channel and a Telegram group.
- A nullable `areaId` on `Source`, `Chunk` (copied from its source, so retrieval needs no join), `Memory`, `Escalation`, and `FeedbackItem`. Null means everyone. Existing rows stay null, so no backfill is needed.

**Where an item gets its area:**
- A memory, escalation, or feedback item gets the area of the channel its message came from. That includes `/remember`, history import, and a team answer to an escalation.
- Sources, the profile, the dashboard's added facts, and the approvals channel belong to everyone, unless the founder picks an area for a source.

**Where the area is enforced, in the query and not in the prompt:**
- Retrieval in a channel: `"areaId" IS NULL OR "areaId" = <the channel's area>`. In a channel with no area, that's `"areaId" IS NULL`.
- The same filter applies to the knowledge the classifier sees, to `find_known_issue`, and to duplicate matching. Requests merge only within one area.
- The dashboard is for the team, so it shows every area, with an area tag on items once the workspace has an area.

**Settings:** an Areas section appears for course and creator types, or when a private channel is picked as a Read channel. Workspaces without areas see no change.

**Regression guards:**
1. A workspace with no areas has every row's `areaId` null, so every filter matches every row. An integration test runs retrieval on the Driftnote fixture with and without the area filter and expects identical ranked results.
2. All vitest tests and every offline scenario (S0-S45, LOOP, T1-T9, SL1-SL8) pass unchanged. S18 still proves workspace isolation.
3. A new scenario proves no leak: a members-area memory, chunk, and known issue are never used in an open channel. A team answer to a members-area escalation lands in that area. Two requests from different areas don't merge.
4. The software suites (classification, answers, mentions, routing) run against their baselines after areas land (section 8).
5. The migration adds tables and nullable columns only. It's applied to all four databases, and nothing is rewritten.

### 6.7 Large communities

- Setup recommends picking help channels as Read channels when a server has more than 10,000 members.
- The per-type check (section 9) shows the cost per 1,000 messages. If a busy Telegram group costs too much, add a stronger free prefilter or classify only messages that look like questions or reports.

### 6.8 Languages

- The classifier writes its `searchQueries` in English as well as the member's language, so English knowledge is found.
- The answer is in the member's language. Links and quoted names stay as they are.
- Eval cases in the languages real users write in, picked from the per-type check.

## 7. Phases

| Phase | Work | Done when |
|---|---|---|
| 0 | Eval sets for the five new types (section 8) and a `--types` filter in the eval runner. Run all type suites and the full software gate once. | Each type has a baseline and agreed bars. About $1. |
| 1 | The release for every type: C1-C4, `forType`, labels, report shapes, Done and Declined, PDF upload, web3 guardrails, areas, large-community setup, and the per-type check. | `npm run verify` passes, including byte-for-byte prompts, the leak scenario, and the Done scenarios. The software suites hold against their baselines. Each type's suite meets its bars. |
| 2 | Update feeds and events. | The feed-matching eval meets its bar. The software suites hold. |
| 3 | Other languages. | The language eval meets its bar. The software suites hold. |
| When users ask | Jira, Trello, or Notion as trackers. A Google Docs or Notion connector. Owners and due dates. A stronger prefilter for busy groups. Per-type prices. | Not scheduled. |

The setup question, Done and Declined, and areas settings are in `web/`. Ask the founder before each web step.

Phase 0 status, November 7, 2026: done. The 250 cases (`server/evals/datasets/types/`) and the `--types` option are in, and the "before" baselines (`server/evals/baselines/types/`) were recorded with the software prompts. Classification was already 93-100% on every type; routing was 50-87.5% and answers 75-100%.

Phase 1 status, November 7, 2026: built, not committed or deployed. Two changes from section 6: the type lives in the workspace's settings (`settings.communityType`), not a column, so it needs no migration; and the large-community guidance is a hint under the channel picker for everyone, since the platforms' member counts aren't fetched. `DECISIONS.md` "Every kind of community, phase 1" has the details.

## 8. Evals

The goal is to catch a type that the prompts get wrong and to prove that software doesn't regress, for a few dollars over the whole build.

### What one run costs

From the last mentions run (November 6): 28 classify calls cost $0.0101, and 27 answers cost $0.0331. That's about $0.0004 per classification and $0.0012 per answer. A routing case runs the whole pipeline, so it costs a few calls.

### New cases

One dataset per new type, in three parts:

| Part | Cases per type | What it covers | Cost per run, estimated |
|---|---|---|---|
| Classification | 30 | 8 questions, 8 reports, 6 requests, 6 chat between members, 2 guardrail cases | About $0.01 |
| Answers | 12 | 8 answerable from the type's knowledge page, 4 not answerable (the bot stays silent) | About $0.02 |
| Routing | 8 | The whole pipeline: asking for details in the type's sections, the Done reply, the type's guardrails | About $0.03 |

Five types make 250 cases, about $0.30 for a run of all of them. Later phases add 10 feed-matching cases and about 20 language cases, a few cents each run.

Free checks, with no model calls, run in `npm run verify`: byte-for-byte software prompts, Done and Declined, the area leak scenario, PDF upload, and large-community setup.

### Why this size

Thirty classification cases catch a type that the prompt misreads. They can't measure a 2-point change, because one case is 3.3 points. So the type suites use pass bars, not the 2-point regression rule. When a type's suite drops by two or more cases, run the old prompt the same day before calling it a regression. Real misses from production become new cases, the way OpenMausBot's threads became routing cases r55-r65.

### When to run what

| Change | Run | Cost, estimated |
|---|---|---|
| One type's prompt block | That type's suite only (`--types game`) | About $0.06 |
| Text or code that software also uses: classifier search queries, retrieval for areas, report sections, reply drafting, `forPlatform` in issue-draft and memory prompts | The software suites and all type suites | Under $1.50 |
| End of each phase | The full software gate and all type suites | Under $1.50 |

The full software gate is classification, answers, injection, mentions, and routing, plus merge, memory, and facts when their code changed. It hasn't been costed in one run. The figure above is an estimate from the per-call costs.

### Software regression guard

1. A unit test proves `forType(prompt, 'software')` returns every prompt byte for byte. It's free and runs in verify.
2. The software suites run against the committed baselines, with the 2-point rule, at the end of each phase and after any shared change.
3. Software baselines aren't updated in this work unless the founder approves a deliberate change.

Expected total for the build: about $1 for Phase 0, and roughly $3-6 across all phases, depending on how many prompt iterations each type needs.

## 9. Learning from real users

- **The per-type check.** A read-only SQL query shows, per community type: messages, answers posted and escalated, 👍 and 👎, corrections, Done replies posted, and cost per 1,000 messages.
- **Weekly for each type's first month.** Read a sample of its answers and silences. Each miss becomes an eval case, and a fix goes through the eval gate.
- **Signals to act on.** A type with many corrections or 👎 gets its prompt block fixed first. A type whose cost per 1,000 messages is high gets the prefilter work. Requests for a tracker or connector decide which one gets built.

## 10. Not doing

Moderation, engagement features, verification and token gating, matchmaking, sensitive communities (C10), and Skool and WhatsApp (no usable API, PRD § 11).

## 11. Open decisions for the founder

1. Are the six types right? Do hardware and consumer brands need their own type?
2. Moderation stays out, even though gaming and web3 communities want it?
3. One price list for every type, or different prices for creators and clubs?

Decided: areas are groups of channels (section 6.6), November 7, 2026.

## 12. Cross-check of the two research passes

What the other report got right and the chat pass missed:

- The PRD excluded these communities on purpose (PRD § 3), so this reopens a decision.
- Private knowledge can leak between free and paid areas (C6). This is the most important finding in either pass.
- Requests tied to one cohort mustn't merge with another cohort's.
- Chat between members matters more outside software, and the bot has to leave it alone.
- Telegram broadcast channels aren't groups. The bot can't serve a channel that only posts.
- Slack's free plan allows 10 apps, which is install friction for free Slack communities. Its 90-day history limit helps the pitch: the bot keeps what organizers taught it.

What the chat pass got right:

- Game studios need the least change, because their loop is the software loop with patch notes.
- English-only knowledge blocks Telegram and Indian edtech communities.
- Sensitive communities need guardrails or exclusion.

What each got wrong:

- The chat pass said game studios run the largest share of Discord's official servers, without a source. The number it had: about 75% of Discord servers are about gaming (Statista, August 2025), which says nothing about who pays.
- The chat pass rated Telegram exam prep as high volume. The evidence was mostly broadcast channels.
- The other report proposed New, Assigned, In progress, and Resolved, with owners and due dates. C5 leaves those out.
- The other report proposed interviews and pilots before building. The founder chose to test with real users instead (C12).

## Sources

- [Statista: Discord servers by category](https://www.statista.com/statistics/1429573/discord-number-of-servers-by-category)
- [Slack: Feature limitations on the free version of Slack](https://slack.com/intl/en-gb/help/articles/27204752526611-Feature-limitations-on-the-free-version-of-Slack)
- [Superpath](https://www.superpath.co/)
- [Patreon: What is Discord Creator?](https://support.patreon.com/hc/en-us/articles/4408208785549-What-is-Discord-Creator)
- [Telegram FAQ](https://telegram.org/faq)
- [Metricgram: Telegram for coaches](https://www.metricgram.com/blog/telegram-for-coaches)
- [Common Room: Should you build a community on Slack?](https://www.commonroom.io/blog/should-you-build-a-community-on-slack/)
