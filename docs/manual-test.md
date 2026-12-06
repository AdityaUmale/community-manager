# Manual test on a real Discord server and Telegram group

Everything below already passes in the simulator (`npm run sim:offline`, `npm run sim:live`). This run checks the real integrations: Discord's gateway and REST API, Composio OAuth, Linear and GitHub.

## Before you start

1. **Discord:** do everything in [`discord-setup.md`](./discord-setup.md), and put the three Discord values in the root `.env`.
2. **Composio:**
   1. Put a Composio API key in `COMPOSIO_API_KEY`. The same Composio project as Graspnote is fine.
   2. You don't need to create auth configs. The app reuses the project's Composio-managed **Linear** and **GitHub** auth configs, and creates any that are missing. Set `COMPOSIO_LINEAR_AUTH_CONFIG_ID` or `COMPOSIO_GITHUB_AUTH_CONFIG_ID` only to use your own OAuth app.
   3. Create a test Linear team and a test GitHub repo.
3. **Start everything:** run `docker compose up -d` and `npm run dev` from the repo root, open <http://localhost:4000>, and sign in with Discord.
4. **Connect:** leave `API_URL` at `http://localhost:4001`. After OAuth, Composio sends your browser back to it. Use a public tunnel only if Composio rejects a localhost callback, for example `cloudflared tunnel --url http://localhost:4001`.

## Steps

1. **Onboarding:** invite the bot to a test server, pick read and answer channels, add a docs URL, connect Linear or GitHub, pick the destination and shipped rule, then click **Start history import**. Expect one summary card in `#cm-approvals` and no public posts.
2. From a second Discord account, run these checks:

   | Do this | Expect |
   |---|---|
   | Ask a question your docs answer, in an answer channel | A thread reply with source links and the bot footer |
   | Ask something the docs don't cover | Silence in public, and an **Unanswered question** card. Click **Answer** and type a reply: it posts in the thread mentioning the asker |
   | Ask the same thing again in other words | An answer that cites the team's reply |
   | Report a bug | A feedback card. Click **Create issue**, and the issue appears with the quote, the Discord link and the reporter count |
   | Report the same bug from a third account | The card's reporter count goes to 2, and no new card appears |
   | Move the Linear issue to Done, or publish a GitHub release containing the fix | Within 15 minutes, a **Shipped** card. Click **Post** to get a reply in each original thread, mentioning the reporters |
   | Run `/cm-optout` from one account and repeat the flow | That account isn't mentioned |
   | As the founder, write in a community channel: "heads up: <a new product fact>" | It appears on the dashboard's **Memories** page as a team fact |
3. **Dashboard:** check that every page reflects the steps above. Then use **Settings → Delete all data** and type the server name.

If something fails, check `server` logs, which are JSON from pino, and the `OutboundMessage` table: a `dead` row records why a post failed.

## Billing with Dodo Payments (test mode)

Run end to end against Dodo's test mode on November 25, 2026, twice (results in `docs/billing-plan.md`, "Seen in test mode"). In Dodo's dashboard, **test mode**: create the four products (`docs/billing-plan.md`, Dodo Payments: monthly or yearly, `trial_period_days: 7`, subscription period 20 years, not in one Product Collection), a webhook to `<tunnel>/api/hooks/dodo`, and put the test key, the webhook secret and the four product ids in `.env` with `BILLING=on`. Run behind a tunnel (`cloudflared tunnel --url http://localhost:4000`, `APP_URL=<tunnel>`), or forward webhooks with the Dodo CLI (`dodo wh listen`).

| Do this | Expect |
|---|---|
| A new workspace through setup | After Docs, a Plan step: Team and Growth, monthly or yearly, "Start 7-day trial". A question in the community before this gets no answer, and the dashboard's banner says the bot is paused |
| **Start 7-day trial** on Team, pay with `4242 4242 4242 4242` | Dodo's checkout, then back to Setup's last screen: "Your bot is live", Plan "Trial until <date>". Settings, Billing: Team, Trial, 0 of 2,000 answers. A question is answered |
| Check that Dodo copied the workspace id | Dodo's dashboard: the subscription's metadata has `workspaceId`. If not, the return page added it (`docs/billing-plan.md`, "check") |
| Settings, Billing, **Change plan** to Growth during the trial | "Moved to Growth", the trial keeps its date, and Dodo shows no charge |
| Back on Team, add a second community | It shows "Paused" in Settings, Communities, and its messages aren't read |
| **Manage payment**, as the admin who paid | Dodo's portal: card, invoices, cancel |
| In Dodo, move the subscription's next billing date to a minute from now (`PATCH /subscriptions/{id}` with `next_billing_date`) | `subscription.renewed`, then the trial is over: Settings, Billing shows "Next charge on <date>" |
| After the trial, **Change plan** to Team | Dodo schedules Team for the next billing date and charges nothing. Settings, Billing: "Moving to Team on <date>" with **Undo** |
| **Undo** | The line goes; Dodo shows no `scheduled_change` |
| Change plan to Team again, then open Change plan | Growth's button reads "Stay on Growth" and Team's "Starts <date>". **Stay on Growth** drops the change, as Undo does |
| Change plan, **Yearly**, Growth | Charged now (the year less the unused month, plus any tax); the next charge is a year out |
| Change plan, **Monthly**, Growth | "Moving to Growth, monthly on <date a year out>", and nothing charged |
| Open Settings, Billing as a second admin (not the one who paid) | "Payment is managed by <name>. Only they can change the card, see invoices or cancel." No Manage payment button; `POST /billing/portal` answers 403 |
| Remove the payer from the team, then open Settings, Billing as the owner | "Payment was managed by <name>, who has left the team", and **Take over payment**. Taking over: "Cancelled. It runs until <date>", and Dodo shows `cancel_at_next_billing_date: true` |
| Any billing notice (a failed payment, the plan ended) | It's in the Inbox under Notices, with **Open Billing** and **Dismiss**, until someone dismisses it |
| Checkout from an Indian address | The price is in USD ($49.00 or $99.00) with GST added in USD, and no currency switch |
| Change the card to `4000 0000 0000 0341` in the portal (Edit, Add Payment Method; a name without digits) and force the next charge | A "payment failed" card in the approvals channel, the banner says "Update card", and questions aren't answered. Fixing the card in the portal brings the bot back |
| Cancel in the portal (at period end) | Settings, Billing: "Cancelled. It runs until <date>". After that date, a "plan ended" card |
| Two days before a trial's end (move the date) | A "Your trial ends on…" card, and an email to the owner when SMTP is set |

## Jira, GitLab, Asana and ClickUp

Not tried against real accounts yet (built November 14, 2026). For each one, with a test project that has at least one open issue:

| Do this | Expect |
|---|---|
| Setup, step 6: **Connect Jira** (or GitLab, Asana, ClickUp) | Composio's sign-in page, then the tracker's own. Jira asks for your site's subdomain first. Back in Setup: "Jira connected" |
| Pick a project and save | "Saved. New issues go to <project name>." Settings → Issue trackers shows the name, and **Test** says how many projects it can file into |
| Report a bug in the community and click **Create issue** | The issue appears in that project with the sections, the quote and the link back. In Jira it's a Bug where the project has that type. In Asana the text is plain, with links written out |
| Report something an open issue already covers, with automatic filing on | A comment on that issue, and no new one |
| On a feedback item, **Link existing** with the issue's link | It links (a link from another GitLab project doesn't) |
| Close the issue (Jira: Done; GitLab: close; Asana: mark complete; ClickUp: a done or closed status) | Within 15 minutes, an "is it live yet?" card. **It's live** leads to the reply in the original thread |
| Jira only: resolve an issue as "Won't do" | No card and no reply |
| ClickUp only: the picker lists every list as "Space / Folder / List"; the filed task's description shows bold headings, and the comment is assigned to nobody | |

## Telegram

Everything here passes in the simulator (scenarios T1–T9). This run checks the real Bot API and your accounts. You need two Telegram accounts: yours, and a second one as a community member.

### Before you start

1. In BotFather, send `/newbot` and make a dev bot (not the production one: Telegram allows one poller per token). Send `/setprivacy`, pick the bot, and choose **Disable**, so it reads every message in groups it joins after this.
2. Put the token in the root `.env` as `TELEGRAM_BOT_TOKEN`.
3. In Telegram, make a test group. Optional: turn on **Topics** in its settings to test forum topics.
4. Start everything with `DISCORD_BOT_TOKEN= DISCORD_APP_ID= npm run dev` while `.env` holds the production Discord keys, and open <http://localhost:4000>.

### Steps

| Do this | Expect |
|---|---|
| On the home page, click **Sign in with Telegram**, then in Telegram tap the number the dashboard shows | The page signs you in by itself |
| Tap a wrong number on a fresh sign-in | "That didn't match", and the link stops working |
| Click **Add a Telegram group** → **Open the bot in Telegram** → tap the number shown | "Linked" in the dashboard |
| Click **Add the bot to your group** and pick the test group | A private message: "Connected to <group>…"; the group appears under **Your Telegram groups** |
| Finish setup: add a docs URL; in a forum group, tick the topics to read | The checklist reaches "live" |
| From the second account, ask a question your docs answer | A reply to the question with source links and "🤖 Automated reply" in italics |
| Ask something the docs don't cover | Silence in the group, and a card in your private chat. Tap **Answer it**, reply to the bot's prompt, and the answer posts in the group mentioning the asker |
| Report a bug, with a screenshot | One "Thanks for reporting this" in the group, and a card in your private chat. Tap **Create issue** |
| Reply to the bot's answer with a follow-up ("and on mobile?") | The bot treats it as addressed to it and uses the earlier messages |
| From the second account, run `/cm_optout` | A reply only that account sees |
| As yourself, write "heads up: <a new product fact>" in your private chat with the bot | It appears on the **Knowledge** page |
| Make the bot an admin, then react 👍 to an answer | The answer's 👍 count in **Answers** goes up |
| Remove the bot from the group | The group shows as removed in **Settings → Communities** |


## Slack

Everything here passes in the simulator (scenarios SL1–SL8). This run checks the real Web API, OAuth and your accounts. Slack needs a public https address for its events and the install, so the stack runs behind a tunnel.

### Before you start

1. Make a free test Slack workspace (not one your team uses).
2. Start a tunnel to the dashboard: `cloudflared tunnel --url http://localhost:4000`. Note the `https://….trycloudflare.com` address; it changes every time the tunnel starts.
3. At <https://api.slack.com/apps>, choose **Create New App → From a manifest**, pick the test workspace, and paste `deploy/slack-manifest.yml` with every `APP_URL` replaced by the tunnel address. Use a dev app, not the production one.
4. Put the app's Client ID, Client Secret and Signing Secret in the root `.env` as `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_SIGNING_SECRET`, and set `CREDENTIALS_KEY` to a long random string.
5. Start everything with the tunnel as the app's address: `APP_URL=https://….trycloudflare.com DISCORD_BOT_TOKEN= DISCORD_APP_ID= npm run dev`, and open the tunnel address (not localhost, so the sign-in cookie matches).

### Steps

| Do this | Expect |
|---|---|
| Sign in (Telegram or Slack), then click **Add to Slack** and approve | Back on the dashboard's setup page; the workspace appears under **Your Slack workspaces** |
| Pick #general as Read and Answer, and add a docs URL | The bot joins #general; a private #cm-approvals appears in Slack with you in it |
| From a second account, ask a question your docs answer | A reply in the question's thread, with source links and "🤖 Automated reply" in small text |
| Ask something the docs don't cover | Silence in #general, and a card in #cm-approvals. Click **Answer it**, fill in the form, and the answer posts in the question's thread mentioning the asker |
| Report a bug, with a screenshot | One "Thanks for reporting this" in the thread, and a card in #cm-approvals. Click **Create issue** |
| Reply in the bot's thread with a follow-up ("and on mobile?") | The bot uses the earlier messages |
| Run `/cm-optout` from the second account | A reply only that account sees |
| In #cm-approvals, write "heads up: <a new product fact>" | The bot replies in the thread "Saved. I'll use this when I answer members:" with the fact, and it appears on the **Knowledge** page |
| In #cm-approvals, ask "what are the most asked questions?", then "and last week?" | A short friendly answer with the same counts as the Overview, then the same for 7 days |
| Reply to a question's card in #cm-approvals with the answer (on Slack, in the card's thread) | A card "Post this as the team's answer?" with your words. **Post it** posts it in the member's thread; **Cancel** posts nothing |
| After a "Saved." reply, write "forget that" | A card "Forget this fact?"; **Forget it** removes it from the **Knowledge** page |
| Write "mark #<item number> as shipped" | A card naming the item; **Mark as shipped** marks it |
| In #cm-approvals, write "maybe we should offer free onboarding" | The bot asks whether to save it. "no" saves nothing; "yes" saves the first message |
| React 👍 to an answer | The answer's 👍 count in **Answers** goes up |
| In Settings, pick the second account as team, then have it run `/cm-remember <a fact>` | "Saved" |
| Remove the app from the Slack workspace | The workspace shows as removed in **Settings → Communities** |

## Team and Sign in with Google

Checks the team list and Google sign-in. It works on localhost; no domain needed.

### Before you start

1. In Google Cloud Console, create a project. Under **OAuth consent screen**, pick **External**, leave it in **Testing**, and add your email and a teammate's as test users.
2. Under **Credentials**, create an **OAuth client ID** of type **Web application** with the redirect URI `http://localhost:4000/api/auth/callback/google` (and `https://2-29-113-255.sslip.io/api/auth/callback/google` for production).
3. Put its client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then restart `npm run dev`.
4. Use a second browser profile (or a private window) for the teammate.

### Steps

| Do this | Expect |
|---|---|
| Signed out, open the home page | **Sign in with Google** first, then Discord, Telegram and Slack |
| Sign in with Discord as the founder and open your server | It opens; **Settings → People** lists you as Admin |
| Under **People**, pick **Member** and click **Create invite link** | A link, and "Links not used yet" shows one Member invite |
| In the teammate's window, open the link | "Join <workspace>", who invited them, and the sign-in buttons |
| Sign in with Google there, then click **Join** | The workspace's Overview opens. The sidebar has no Setup, and Settings shows only People with a note that admins change settings |
| As the teammate, skip a card in the Inbox | It works. In #cm-approvals the card shows the decision |
| Open the same invite link again in a third window | "This invite link was already used" |
| As the founder, make the teammate an Admin, then make yourself a Member | Both work |
| As the teammate, now the only admin, make yourself a Member | "The workspace needs at least one admin" |
| As the teammate, make the founder an Admin again | Works |
| As the founder, **Remove** the teammate | The teammate's next page load says they're not on the team |
| Give another Discord account Manage Server, sign in with it, and open the server | "You're not on this workspace's team. Ask one of its admins for an invite link." |
| On the home page, under **Your account**, click **Add Google** | Back on the home page, which now says you sign in with Discord and Google |
| With `SMTP_URL` and `EMAIL_FROM` set, type the teammate's email under **People**, pick Member and click **Send invite** | "Invite sent to …", the email arrives with a Join link, and "Links not used yet" shows the address. Join from the email as the teammate |
| As the teammate, link Discord from the prompt at the top of **Settings → People**, then ask a question in a channel the bot answers in | The bot doesn't answer it (the teammate is team now) |
| As the founder, remove the teammate, then have them ask again | The bot answers as it would anyone |

## One dashboard for every platform

Checks that one dashboard can hold several communities. Use a workspace you're the admin of, and a second Discord server you manage where the bot isn't yet.

| Do this | Expect |
|---|---|
| Open the home page | Your workspace is listed with its platforms and **Add a community**. Adding the bot elsewhere is folded under **Start another product** |
| In the workspace, open **Settings → Communities** | "Add another community to this workspace", with your Discord servers that don't have the bot, then Telegram and Slack |
| Click **Add bot to this workspace** next to the second server | Discord opens with that server already picked and can't be changed. Add the bot |
| Come back to the dashboard tab | "The bot was added to …", and the server is listed under Communities. The home page doesn't show a new workspace |
| Pick its channels under **Channels**, then post a bug report in each community | Feedback shows each item with "Discord · …" or "Telegram · …", and the community filter shows only one community's items |
| Open the Inbox and Answers | Cards and questions carry the same tags, and the same filter works |
| Try to add a server that already has its own workspace | It isn't offered; the list says it's already in its own workspace |
