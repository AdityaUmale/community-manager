# Billing plan

Status: decided November 17–18, 2026; plans changed November 25 (Starter removed, Growth added). Built; run end to end against Dodo's test mode on November 25, 2026 (findings under Dodo Payments, marked "Seen in test mode"). Five more changes decided and built the same day (see "Decided on November 25, 2026"), and run against test mode again.

Paid plans with a 7-day trial and the card taken up front, sold through Dodo Payments. The bot answers only for a workspace with a trial or a paid plan, and only up to its plan's answers each month.

## Decisions (from the founder, November 17, 2026)

| | Team | Growth | Scale |
|---|---|---|---|
| Monthly | $49 a month | $99 a month | Talk to us |
| Yearly (2 months free) | $490 a year | $990 a year | — |
| Communities | 1 | 3 | Set by hand |
| Answers a month | 2,000 | 5,000 | Set by hand |
| Issue filing | Yes | Yes | Yes |
| Trial | 7 days, card up front | 7 days, card up front | None (invoiced by hand) |

- **No free plan, and no small plan.** (November 25) A small community doesn't need the bot; its founder can keep up alone. The buyer is a busy community whose team can't, and who has money to spend. The $19 Starter plan is gone.
- **Payments go through Dodo Payments**, the merchant of record. Dodo is the legal seller, so it collects and files sales tax and VAT, then pays the founder out.
- **The card is asked for after the setup wizard.** The order is: sign in, then the wizard (community, channels, docs), then a new "Start your trial" step. The bot is in the community from the "connect" step on, but it reads nothing until the trial starts.
- **The bot goes quiet,** and stops reading, filing and posting entirely:
  - without a live plan: no trial, the trial ended unpaid, a card failed, or the plan was cancelled;
  - when it reaches its answers for the month. Out of answers works the same as no plan.
- **Yearly plans keep the monthly answer allowance.** The count resets each month on the subscription's start day, not once a year.
- **Trial reminder:** an email 2 days before the first charge, plus a card in the dashboard and the approvals channel. This needs `SMTP_URL` and `EMAIL_FROM` in production.
- **Communities: Team 1, Growth 3.** (November 25) A business usually has one community per app (Discord, Slack, Telegram), so Growth's 3 covers all three and Team covers one.
- **Moving from Team to Growth during the trial keeps the trial.** The first charge, on day 7, is for Growth.
- **The pricing cards list only what's built.** SSO, the audit log and retention controls come off.
- **Existing workspaces subscribe like everyone else.** They go quiet on the day billing is switched on, until a trial starts in each.

Basis: production costs about 1¢ per answered question, so Growth used in full costs about $50 of AI plus about $7 of Dodo's fee on $99. Mava, the closest competitor, has a free plan for 100 requests, then charges about $83–99 a month; Runbear starts at $79 a month.

## What counts as an answer

One `Answer` row with `decision = 'posted'`: a reply the bot posted in a community. That includes clarifying questions and short chat replies. It doesn't include:
- silent decisions (`decision = 'silent'`);
- escalation notices;
- "it's fixed" replies;
- replies to the team in the approvals channel;
- answers the team writes in the dashboard and the bot posts for them.

These are counted from existing rows, so the meter needs no new table. The count covers the current **answer month**:
- A monthly plan's answer month is its billing period, from `periodStart` to `periodEnd` (see Data).
- A yearly plan's answer month is the month inside the year that contains today, starting on the same day of the month as `periodStart`. For example, a plan started on March 10 counts from the 10th of one month to the 10th of the next.
- During the trial, the plan's full monthly allowance applies.

## How "quiet" works

The daily budget gate in `server/src/core/budget.ts` already stops the bot when a workspace has a daily spending limit. Billing adds a second gate next to it, in a new `server/src/core/billing.ts`:

```ts
type Entitlement =
  | { live: true; plan: PlanId; answersUsed: number; answersLimit: number; communitiesLimit: number; periodEnd: Date }
  | { live: false; reason: 'no_plan' | 'payment_failed' | 'ended' | 'out_of_answers' };

entitlement(ctx, workspaceId): Promise<Entitlement>
```

Being out of answers is a reason to be quiet, like having no plan, so every gate below checks one thing: `live`.

Where each gate goes:

| Place | When the workspace isn't live |
|---|---|
| `processMessage` (`core/intake.ts`, before classifying) | Stops. The message is stored but not classified, so nothing costs money and nothing is filed. |
| `answerMessage` (`core/answer.ts`, next to `withinDailyBudget`) | `decide(… { decision: 'silent', reason: 'plan' })`, for a message classified just before the plan stopped |
| Background jobs (`deferredForBudget` in `jobs/handlers.ts`) | Skipped, not deferred |
| Auto-filing, "it's fixed" replies (`ship.check`, `ship.check_due`), me-too counting, the issue comment batch | Skipped |
| Outbox | Messages already queued are still sent, so a reply the bot started isn't cut in half |
| Team chat (`core/teamChat.ts`) | One reply: "The bot is paused: <reason>. Settings → Billing." |
| History import (`history.import`) | Waits until the trial starts |
| Docs sync (`source.sync`) | Runs, so the wizard can show docs read before the card step. Embeddings cost little. |

**Messages from a quiet period aren't processed later.** When a plan starts or a new month begins, only new messages are processed. Otherwise a backlog of week-old questions would be answered all at once.

**Notices** go out as cards in the approvals channel and the Inbox, like `budget_notice`, one per event:
- `plan_notice` at 80% and 100% of the month's answers (each stays open in the Inbox until dismissed);
- the trial ends in 2 days;
- a payment failed;
- the plan was cancelled or expired.

The card text says what stopped and links to Settings → Billing. Members never see a billing message.

## Data

Migration `2026111x_billing`, applied to `cm`, `cm_sim`, `cm_test` and `cm_eval`.

```prisma
model Subscription {
  id                     String   @id @default(uuid())
  workspaceId            String   @unique
  provider               String   @default("dodo")
  providerSubscriptionId String?  @unique
  providerCustomerId     String?
  plan                   String   // team | growth | scale
  /// Dodo's status: pending | active | on_hold | past_due | paused | cancelled | failed | expired.
  /// "In trial" is computed: active and before trialEndsAt.
  status                 String
  checkoutSessionId      String?
  trialEndsAt            DateTime?
  /// The timestamp of the last webhook applied, so an older one arriving late is ignored.
  lastEventAt            DateTime?
  periodStart            DateTime?
  periodEnd              DateTime?
  cancelAtPeriodEnd      Boolean  @default(false)
  /// Who started the checkout; only they open Dodo's portal (November 25).
  payerUserId            String?
  /// A plan change waiting for the next billing date (November 25).
  scheduledPlan          String?
  scheduledInterval      String?
  scheduledAt            DateTime?
  /// Scale only: limits set by hand. Null uses the plan's.
  answersLimit           Int?
  communitiesLimit       Int?
  createdAt              DateTime @default(now())
  updatedAt              DateTime @updatedAt
}

/// Every webhook Dodo sent, kept so a redelivery is applied once.
model BillingEvent {
  id          String   @id            // Dodo's webhook-id header
  type        String
  workspaceId String?
  payload     Json
  receivedAt  DateTime @default(now())
}
```

- A plan is live while `status` is `active`, including during the trial. A cancellation set for the period end stays live until `periodEnd`.
- `on_hold` and `past_due` (a failed charge) count as quiet. That's the founder's "go quiet" rule. Dodo's optional grace period (`past_due`) stays off, so a failed charge goes straight to `on_hold`.
- **One trial per owner.** A new workspace whose owner already had a trial anywhere gets a checkout with no trial days. `User.trialUsedAt` records it.
- The plans and their limits live in `server/src/config/plans.ts`. Dodo product ids come from the env vars `DODO_PRODUCT_TEAM_MONTH`, `DODO_PRODUCT_TEAM_YEAR`, `DODO_PRODUCT_GROWTH_MONTH` and `DODO_PRODUCT_GROWTH_YEAR`.
- "Delete all data" cancels the Dodo subscription first, then deletes the row. Dodo keeps its own invoices, as the law requires of the seller.

## Dodo Payments

From Dodo's docs (docs.dodopayments.com), read on November 17, 2026. Items marked **check** need testing in test mode before we rely on them.

**Products:**
- Four products: Team at $49 a month and $490 a year, and Growth at $99 a month and $990 a year:
  - `recurring_price` with `payment_frequency_interval` set to `"Month"` or `"Year"`;
  - `tax_category: "saas"`;
  - `trial_period_days: 7`.
- **Set `subscription_period_count: 20, subscription_period_interval: "Year"`.** A subscription period equal to the billing frequency makes the subscription expire after one charge.
- Don't put the products in the same Product Collection. Customers would then be able to change plans in Dodo's portal, which would skip our community-limit check. Plan changes go through the dashboard only.

**Checkout:**
- `POST /checkouts` with:
  - `product_cart: [{ product_id, quantity: 1 }]`;
  - `customer: { email, name }`, from the owner;
  - `return_url`;
  - `metadata: { workspaceId }`;
  - `subscription_data: { trial_period_days }`.
- The response is `{ session_id, checkout_url }`. The URL works once and expires after 24 hours.
- On the way back, Dodo adds `subscription_id`, `status` and `email` to the return URL's query string.
- Passing `trial_period_days` turns off Dodo's own trial-abuse check, which is why we keep one trial per owner ourselves (see Data).
- The card is required by default: a $0 authorization at checkout, then the first charge when the trial ends.
- **Seen in test mode (November 25, 2026):** checkout metadata is copied onto the subscription, its webhooks and its payments, so `workspaceId` arrives on the first event. The return page's fallback (match by `subscription_id`, then `PATCH` the metadata) stays for safety.
- **The checkout showed the buyer's currency** until `billing_currency: "USD"` was added (see "Decided on November 25, 2026"). From an Indian address it showed INR with 18% GST (₹4,703.22 + ₹846.58 for Team); after choosing the United States it shows $49.00 with $0.00 sales tax (California). Charges below were all in USD with $0 tax.
- What fires at checkout: with a trial, `subscription.updated`, `subscription.active` and a $0 `payment.succeeded`; without a trial, `payment.succeeded` ($49.00), `subscription.updated`, `subscription.active` and `subscription.renewed`. `payment.succeeded` can arrive before the subscription events.

**Trials aren't a status in Dodo.** A subscription in its trial is `active`, and there are no trial webhook events. We compute the trial ourselves: `trialEndsAt` is when `subscription.active` first arrived plus the trial days, matching `next_billing_date`. At the end of the trial, Dodo sends `payment.succeeded` and `subscription.renewed`.

**Webhooks:**
- Signed with Standard Webhooks:
  - headers `webhook-id`, `webhook-timestamp` and `webhook-signature` (`v1,<base64>`, space-separated);
  - the signature is an HMAC-SHA256 of `{id}.{timestamp}.{rawBody}`, keyed with the base64-decoded secret after `whsec_`;
  - timestamps more than 5 minutes off are rejected.
- We verify by hand, as `verifySlackSignature` does, with no new dependency.
- Dodo retries anything that isn't a 2xx response, 8 times over about a day. Events can arrive out of order, so we keep the `timestamp` of the last applied event and ignore older ones. The `webhook-id` is the `BillingEvent` key.
- The events we act on:

| Event | What we do |
|---|---|
| `subscription.active` | Live. Saves the subscription id, customer id and plan (from `product_id`). Sets `periodStart`/`periodEnd` from `previous_billing_date`/`next_billing_date`, and `trialEndsAt` on the first one. |
| `subscription.renewed` | Live. A new period starts, which resets the answer count. |
| `subscription.updated` | Copies `status`, `cancel_at_next_billing_date` and the dates. |
| `subscription.plan_changed` | Saves the new plan from `product_id`. |
| `subscription.on_hold`, `subscription.past_due` | Quiet, with a "payment failed" card. The card can be updated in the portal, which makes it active again. |
| `subscription.cancelled`, `subscription.expired`, `subscription.failed` | Quiet, with a "plan ended" card. A cancellation set for the period end stays live until `periodEnd`. |
| `payment.failed` | A "payment failed" card only. The status comes from the subscription events. |

**Plan changes:**
- `POST /subscriptions/{id}/change-plan` with `product_id`, `quantity: 1` and `on_payment_failure: "prevent_change"`.
- **During the trial, use `proration_billing_mode: "do_not_bill"`.** Any other mode ends the trial and charges at once.
- After the trial:
  - an upgrade uses `prorated_immediately_keep_cycle`, which charges the difference for the rest of the month;
  - a downgrade uses `effective_at: "next_billing_date"` with **`full_immediately`**. Dodo refuses any other mode with that timing (422 `INVALID_PRORATION_MODE_WITH_NEXT_BILLING_DATE`). Nothing is charged at the time; the lower price is charged at the next billing date.
- Changes are refused while a subscription is `past_due`.
- **Seen in test mode (November 25, 2026):**
  - Team to Growth during the trial: a $0.00 `plan_change` payment, the next billing date unchanged, then `subscription.plan_changed` and `subscription.updated`.
  - Team to Growth after the first charge, a minute into the month: **$49.99** at once (proration factor 0.99976, $0 tax), the billing date kept, then `subscription.plan_changed` and `subscription.renewed`.
  - Growth monthly to Growth yearly (preview only): $891.01 at once ($990 less the unused month), and the next charge a year out.
  - A downgrade becomes the subscription's `scheduled_change` and sends **no webhook**; the dashboard saves it itself and shows it with Undo (see "Decided on November 25, 2026"). While it waits, any other change gets 409 "A scheduled plan change already exists". The adapter sends `cancel_scheduled_change_plan: true` with every change, and choosing the current plan again calls `DELETE /subscriptions/{id}/change-plan/scheduled`.
  - Every plan change moves Dodo's `previous_billing_date` to the time of the change, so the answer count starts again then.
  - Docs: `prorated_immediately_keep_cycle` returns 422 for a change to a shorter interval (yearly to monthly), so that move is scheduled for the next billing date instead (tried in the second run).

**Customer portal:**
- `POST /customers/{customer_id}/customer-portal/session?return_url=…` returns `{ link }`, valid for 24 hours.
- There the customer updates the card (which also reactivates an `on_hold` subscription), cancels, or downloads invoices.

**Cancelling:**
- From the portal, or `PATCH /subscriptions/{id}` with `{ cancel_at_next_billing_date: true }`.
- "Delete all data" cancels immediately with `{ status: "cancelled" }`.
- **Seen in test mode (November 25, 2026):** cancelling in the portal at the period end sends `subscription.updated` with `cancel_at_next_billing_date: true`. At the end, `subscription.updated` with status `cancelled`, then `subscription.cancelled`, and no charge.
- The portal belongs to the Dodo customer, not the subscription: it lists every subscription that customer pays for, across workspaces.

**Test mode:**
- Base URL `https://test.dodopayments.com`; keys start with `dodo_test_`. Live is `https://live.dodopayments.com` with `dodo_live_` keys.
- Products, keys and webhooks are separate per mode. A product can be copied from test to live.
- Test cards: `4242 4242 4242 4242` succeeds; `4000 0000 0000 0341` declines at the next renewal.
- A renewal can be forced by patching `next_billing_date` to a minute ahead (Dodo refuses a date in the past). The charge followed 5 to 40 seconds after that time.
- With `4000 0000 0000 0341` on the subscription, the forced charge fails: `payment.failed`, then `subscription.on_hold` about 10 seconds later, and Dodo still moves the billing dates on. Choosing a good card in the portal charges the missed amount at once ($99.00) and sends `subscription.active` and `subscription.renewed`.
- Cards are added in the portal through "Edit", then "Add Payment Method". The cardholder name can't contain digits.
- Local webhooks come through the Dodo CLI's `dodo wh listen`. The dashboard's Testing tab sends signed sample events.

**Fees** (dodopayments.com/pricing):
- 4% + 40¢, plus 1.5% for cards from outside the US, plus 0.5% for subscriptions. A non-US card on a monthly plan comes to about 6% + 40¢.
- $1 per refund and $30 per dispute.
- Payouts arrive in USD twice a month: $5 if under $1,000, and $25 for a USD SWIFT wire. Registering the bank with the "Local" method avoids the SWIFT fee. INR payouts were discontinued.

**Env:** `DODO_API_KEY`, `DODO_WEBHOOK_SECRET`, `DODO_MODE` (`test` or `live`), `DODO_PRODUCT_TEAM_MONTH`, `DODO_PRODUCT_TEAM_YEAR`, `DODO_PRODUCT_GROWTH_MONTH`, `DODO_PRODUCT_GROWTH_YEAR`, `BILLING` (`on` or `off`).

The adapter lives in `server/src/adapters/billing/dodo.ts`, behind a `BillingProvider` port in `ports/index.ts`:

```ts
interface BillingProvider {
  checkout(input: { workspaceId: string; plan: PlanId; email: string; trialDays: number; returnUrl: string }): Promise<{ url: string }>;
  portal(customerId: string): Promise<{ url: string }>;
  changePlan(subscriptionId: string, plan: PlanId): Promise<void>;
  cancel(subscriptionId: string): Promise<void>;
  verifyWebhook(headers: Record<string, string>, rawBody: string): BillingWebhook | null;
}
```

The simulator gets `server/src/fakes/fakeDodo.ts`, which serves Dodo's API over `fetch` the way `fakeSlack.ts` does. That way the real client runs in scenarios.

## API

All routes are scoped by `workspaceId` (rule 4). Billing actions are for admins.

| Route | What it does |
|---|---|
| `GET /api/w/:ws/billing` | Plan, status, trial end, period end, answers used and the limit, communities used and the limit |
| `POST /api/w/:ws/billing/checkout` `{ plan }` | Creates a Dodo checkout with the workspace id in its metadata, and returns the URL. The trial is 7 days unless the owner already had one. |
| `POST /api/w/:ws/billing/portal` | A customer-portal link, for changing the card, seeing invoices or cancelling. Only for the payer (403 for anyone else) |
| `DELETE /api/w/:ws/billing/scheduled-change` | Undo on "Moving to … on <date>" |
| `POST /api/w/:ws/billing/take-over` | The owner, once the payer has left the team: the plan ends at its next billing date |
| `POST /api/w/:ws/billing/plan` `{ plan }` | Moves between Team and Growth. Moving down to Team with more than one active community is refused, with a message saying which communities to remove first. |
| `POST /api/hooks/dodo` | The webhook. It reads the raw body (as the Slack hooks do in `api/app.ts`), checks the signature, saves the event to `BillingEvent` (a duplicate id returns 200 and does nothing), and updates `Subscription`. The workspace id comes from the checkout's metadata. |

## Community limit

- **Dashboard:** Settings → Communities shows "1 of 1 communities". The Add button opens "Team includes one community. Move to Growth for three." with a Change plan button.
- **Server:** `onCommunityJoined` (`core/workspace.ts`) still creates the community when the bot is added past the limit, because the platform has already added it. It saves the community with `status: 'over_plan'`, which `activeCommunities` and intake skip. The dashboard shows it as "Paused: over your plan's communities". Upgrading, or removing another community, makes it active again.

## Dashboard

- **Wizard:** a new `plan` step between `docs` and `done` in `web/components/onboarding/setup-wizard.tsx`.
  - Two cards, Team and Growth, each with a "Start 7-day trial" button. Above them: "You won't be charged until <date>. Cancel any time before then."
  - The button sends the browser to Dodo's checkout. Dodo returns it to `?step=plan&checkout=done`, and the page checks `GET /billing` until the webhook has arrived (up to about 30 seconds, then "Still confirming with Dodo…").
  - Then `done`.
- **Settings → Billing** (`web/app/w/[wsId]/settings/billing/page.tsx`, in the Workspace group of `web/components/shell/nav.ts`) shows:
  - the plan and status, and the trial's end or the next charge date;
  - an answers-used bar for this period, and the communities used;
  - Change plan, and Manage payment, which opens the portal for the card, invoices and cancelling.
- **A banner across the dashboard while the bot is quiet.** One line saying why ("The bot is paused: start your trial", "Payment failed: update your card", "Out of answers until Dec 3: move to Growth"), with a button.
- **Members** (not admins) see the banner without the button, plus "Ask an admin".

## Landing page and legal

- `web/components/landing/pricing.tsx`:
  - **Team $49:** one community, 2,000 answers a month, issues filed in your tracker.
  - **Growth $99:** three communities (Discord, Slack and Telegram together), 5,000 answers a month, everything in Team.
  - **Scale:** "Talk to us", with no feature claims beyond unlimited communities and priority support.
  - Under the cards: "7-day free trial. Card required, cancel any time before day 7 and you won't be charged. Prices in USD."
- **Call-to-action button:** "Start your 7-day trial" in place of "Add to my community". It appears on the hero, the nav, the mobile button and the pricing cards.
- **FAQ:** add "Is there a free plan?" and "What happens when I run out of answers?".
- **Sign-in page:** the steps mention the card at the end of setup.
- **`/terms`:** add the subscription, automatic renewal, the trial, and that Dodo Payments is the seller of record.
- **New `/refunds` page.** Dodo's review asks for one. Proposed policy: cancel any time, and the plan runs to the end of the paid month; no refunds for part of a month, unless the law requires one.
- **`/privacy`:** Dodo Payments joins the list of processors. Card details go to Dodo, and the product never sees them.
- The founder reviews all three legal pages before launch (already an open item).

## Analytics

New events in `server/src/core/analytics.ts`'s catalog. They carry ids, plan enums and counts only (rule 8):
- `trial_started`, `subscription_activated`, `plan_changed`, `subscription_cancelled`, `payment_failed`;
- `answer_limit_reached`, with the plan;
- `checkout_opened`, from the browser.

## Tests and scenarios

- **`BILLING` env var:** `off` in dev, the simulator, tests and evals, so every workspace counts as live and today's 72 scenarios run unchanged. `on` in production.
- **New billing scenarios (B1–B9), with `BILLING=on` and `fakeDodo`:**
  1. B1: no plan. A member's question is stored, not classified, and gets no reply. The team chat says the bot is paused.
  2. B2: a trial starts through a signed webhook, and the next question is answered.
  3. B3: at 80% of the month's answers, one notice card. At 100%, one more card, and the next message is stored but not classified or filed. A new answer month resets the count, and a yearly plan resets monthly.
  4. B4: `on_hold`, then quiet; reactivated, then answers again. Messages sent while quiet aren't answered later.
  5. B5: Team adds a second community, which is saved as `over_plan` and stays silent. After moving to Growth, it's active; Growth takes a third but not a fourth.
  6. B6: a webhook delivered twice is applied once. A bad signature gets a 401 and changes nothing.
  7. B7: one workspace's webhook or billing call can't read or change another's (as S18 does).
  8. B8: only the payer opens the portal; other admins see who does; the owner takes over once the payer leaves.
  9. B9: a downgrade or yearly to monthly waits for the next billing date, with Undo and re-picking the current plan; a change dropped in Dodo clears on the next read; monthly to yearly is charged now. The fake refuses what Dodo refuses (a second change without `cancel_scheduled_change_plan`, keeping the cycle on a shorter interval, deleting a change that isn't there).
- **Unit tests:** webhook signature checks, `entitlement` for each status, and plan-change refusals.
- **Eval gate:** prompts, retrieval and models don't change, so evals don't need to run.

## Rollout

1. **The founder:**
   1. ~~buys the domain~~ done: `folktender.com` (November 22, 2026);
   2. signs up at Dodo as an individual: PAN, a government ID and a selfie (checked by Persona), and a bank account in the same name as the ID, registered with the "Local" method;
   3. in test mode, creates the two products (see Dodo Payments for the settings);
   4. adds the webhook endpoint `https://folktender.com/api/hooks/dodo`;
   5. puts the test keys and product ids in the local `.env`.
2. **Build**, then run verify. Walk through the manual test against Dodo's test mode: a trial, a test-card charge, a failed card, a plan change and a cancellation. Add the steps to `docs/manual-test.md`.
3. **Deploy with `BILLING=off`**, with the migration applied and the live Dodo keys and product ids in `/opt/cm/.env`. Nothing changes for anyone yet.
4. **Apply for Dodo's live approval.** Their review usually takes 1–3 business days. The site must be live, public, and match the application. It must show:
   - prices with the billing interval;
   - terms, privacy, and a refund and cancellation policy, linked from the footer;
   - a way to contact you.

   Unreachable pages and mismatches are the usual reasons Dodo holds an application. Holding pages and waitlists are refused, and so are tools for "engagement manipulation". The landing page should read as support and issue tracking, which it does today. Production is on its own domain, `folktender.com`, and the product's name, Folktender, matches it.
5. **Switch on.** Deploy the landing page and set `BILLING=on` in the same step, then restart `cm-api cm-bot cm-worker cm-web`. Existing workspaces go quiet until their trials start.

## Decided on November 18, 2026

1. **Out of answers stops everything,** the same as no plan: no classifying, filing, me-too counting or "it's fixed" replies until the next answer month or an upgrade.
2. **Yearly plans at launch,** with 2 months free: $490 and $990. They keep the monthly answer allowance.
3. **The trial reminder is an email and a card.** Production needs `SMTP_URL` and `EMAIL_FROM` before billing is switched on.
4. **Upgrading during the trial keeps the trial** (`do_not_bill`), and the first charge is for the new plan.

## Decided on November 25, 2026

1. **Only the payer manages payment.** Dodo's portal belongs to a Dodo customer, and Dodo keeps one customer per email, so the portal lists every plan that person pays for, in any workspace. An admin of one workspace could otherwise see or cancel the payer's plans for others.
   - `Subscription.payerUserId` is the dashboard user who started the checkout (`providerCustomerId` keeps Dodo's customer). A plan from before the column counts the owner as the payer.
   - `POST /billing/portal` answers 403 to anyone else, whatever their role; the payer gets it even as a member, since it's their card.
   - Settings → Billing shows the payer **Manage payment** (or **Update card**); everyone else sees "Payment is managed by <name>. Only they can change the card, see invoices or cancel."
   - **If the payer leaves the team, the owner takes over:** "Payment was managed by <name>, who has left the team", with **Take over payment** for the owner only. Taking over sets the plan to end at its next billing date (`PATCH cancel_at_next_billing_date`, after dropping any waiting change), so the departed person's card isn't charged again, and records `billing.taken_over` in the audit log. When it ends, the owner chooses a plan with their own card, which makes them the payer. The owner never gets the departed payer's portal, since it shows that person's other plans. The bot is paused between the old plan's end and the new checkout; the "plan ended" notice says so.
2. **A waiting plan change is shown, with Undo.** Dodo sends no webhook when it schedules a change, so `changePlan` reads the subscription back and saves `scheduledPlan`, `scheduledInterval` and `scheduledAt` (from Dodo's `scheduled_change.effective_at`). Every subscription webhook carries `scheduled_change` (an object or `null`), and the row follows it; opening Settings → Billing also reads the subscription from Dodo, so a change dropped elsewhere disappears. Settings → Billing shows "Moving to Team on <date>" with **Undo** (`DELETE /billing/scheduled-change`, which calls `DELETE /subscriptions/{id}/change-plan/scheduled`). In Change plan, the current plan's button reads "Stay on <plan>" while a change waits, and the waiting one reads "Starts <date>".
3. **Moving up gives a fresh answer allowance.** Dodo moves `previous_billing_date` to the time of any charged plan change, and the answer month follows it, so the count starts again at 0 of the new plan's answers. This is kept on purpose: the team paid for the bigger plan from that moment.
4. **Billing notices stay in the Inbox until dismissed.** `plan_notice` cards (trial ending, 80% and 100% of answers, payment failed, plan ended) are created open with a **Dismiss** button, in the approvals channel and the Inbox's "Notices" tab, with Undo. The Inbox drops the Settings → Billing link from the text and shows **Open Billing** instead. A workspace with no community yet can dismiss them from the dashboard. `budget_notice` got the same Dismiss button (the same change).
5. **Checkout is always in USD.** `POST /checkouts` sends `billing_currency: "USD"` and `feature_flags: { allow_currency_selection: false }`. India's 18% GST is still added, in USD.
   - **The payer's name and email are prefilled** from their sign-in (`customer`). Dodo locks prefilled fields unless `allow_customer_editing_email` and `allow_customer_editing_name` are true, so we send both: a payer may want receipts at a finance address. Seen in test mode on November 25. A Telegram-only sign-in has no email, so Dodo asks for one.
6. **Yearly to monthly takes effect at the end of the paid year,** like a downgrade: `full_immediately` with `effective_at: next_billing_date`, nothing charged now. The rule (`changeTiming` in `core/billing.ts`): during the trial every change is free and at once; after it, a longer interval (monthly to yearly) or a bigger plan is charged now, and a shorter interval or a smaller plan waits for the next billing date. A move to a shorter interval waits even when the plan is bigger (Team yearly to Growth monthly), because Dodo refuses to keep the cycle on a shorter interval.

### Seen in test mode (November 25, 2026, second run)

| Check | Result |
|---|---|
| Checkout from an Indian address | Country India preselected; "$99.00, GST $17.82, Total after trial $116.82", no currency switch. The subscription's `currency` is `USD`, and the first charge was $116.82 USD. Before this change the same address showed INR |
| The payer opens Manage payment | Dodo's portal for that customer |
| A second admin, and the owner | `POST /billing/portal` 403 "Payment is managed by Priya Payer…"; Settings → Billing shows that line instead of the button |
| Growth to Team after the trial | Dodo's `scheduled_change` is Team at the next billing date (December 25), no payment; our row matches; the page shows "Moving to Team on December 25" with Undo |
| Undo | `scheduled_change: null` in Dodo, the row cleared |
| Re-pick Growth in Change plan | Dodo's `scheduled_change` dropped, the row cleared |
| Growth monthly to Growth yearly | Charged at once: $1,051.38 ($891.00, the year less the unused month, plus GST); the next billing date moved a year out; `subscription.plan_changed` and `subscription.renewed` |
| Growth yearly to Growth monthly | Scheduled for November 25, 2027 (the end of the paid year), no payment; "Moving to Growth, monthly on November 25, 2027" |
| The payer removed from the team | The owner sees **Take over payment**; after it, Dodo has `cancel_at_next_billing_date: true` and the waiting change dropped |
| The subscription cancelled in Dodo | `subscription.cancelled`, an open "plan ended" notice in the Inbox; Dismiss removes it |

**Dodo dashboard setting:** none is needed. With Adaptive Currency on (Settings → Pricing), `billing_currency: "USD"` keeps the price in USD and `allow_currency_selection: false` hides the switch. With it off, Dodo ignores `billing_currency` and charges in the product's currency, which is USD. Either way the price is in USD; check the same in live mode when the products are copied there.

