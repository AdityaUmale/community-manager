import { randomUUID } from 'node:crypto';
import { env } from '../config/env';
import { limits } from '../config/limits';
import { logger } from '../config/logger';
import type { LinkedIssue, ShippedNotice } from '../generated/prisma/client';
import { LlmUnavailableError, type IssueTracker, type TrackerRelease } from '../ports';
import { createCard, decideCard, quote, stripLinks, updateCardView, type CardAction } from './cards';
import { platformOf } from './community';
import type { Ctx } from './context';
import { queueOutbound } from './outbox';
import { shippedDraftSchema, SHIPPED_DRAFT_SYSTEM, untrusted } from './prompts';
import { ships } from './communityTypes';
import { isLive } from './billing';
import { audit, communityTypeOf, getWorkspace, settingsOf, updateSettings } from './workspace';

/**
 * The loop. Correctness rules:
 * - an item becomes `shipped` once, in a status-guarded update;
 * - one notice per (item, thread), enforced by a unique key;
 * - one Discord message per notice, enforced by the outbox key and nonce;
 * - nothing is posted before release, and nobody who opted out or left is mentioned.
 *
 * "Shipped" means live, not merged (rule `auto`, the default): a done issue's merged code must reach a
 * published GitHub release when the repo publishes releases, or else a successful production deploy. When GitHub can't tell
 * (no deploys or releases, no linked pull request, no GitHub connection), the team is asked with one tap.
 */

export interface ShipDecision {
  shipped: boolean;
  via: 'deployed' | 'linear_completed' | 'linear_completed_with_label' | 'github_release' | 'manual' | null;
  releaseTag: string | null;
  releaseUrl: string | null;
  releaseName: string | null;
  releasedAt: Date | null;
  state: string;
  completedAt: Date | null;
  closingRef: string | null;
  /** Done but not live yet: what it's waiting for. */
  waitingFor?: 'deploy' | 'release' | 'you' | null;
}

type Live = Pick<ShipDecision, 'via' | 'releaseTag' | 'releaseUrl' | 'releaseName'> & { at: Date };

/** A repo that published a stable release this recently ships through releases, not through its deploys. */
const RELEASES_RECENT_MS = 60 * 86_400_000;

/**
 * When a commit went live in `repo`, or what it's still waiting for. A repo that publishes stable releases
 * ships through them: its first release containing the commit. Its production deploys are usually a website or
 * docs (a desktop app's Vercel site deploys on every merge). Otherwise its first successful production deploy.
 */
async function whenLive(code: IssueTracker, commit: { repo?: string; sha: string }, now: Date, closedAt: Date | null): Promise<Live | 'deploy' | 'release' | 'you'> {
  // Oldest first. Prereleases (betas, a dependency's builds) aren't what members get.
  const releases = (await code.listReleases(commit.repo))
    .filter((r): r is TrackerRelease & { publishedAt: Date } => !r.draft && !r.prerelease && Boolean(r.publishedAt))
    .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  const releasing = releases.length > 0 && now.getTime() - releases[releases.length - 1].publishedAt.getTime() < RELEASES_RECENT_MS;
  const deploys = releasing ? [] : await code.productionDeploys(commit.repo);
  if (deploys.length) {
    // Newest first: walk back while successful deploys still contain the commit; the last one is when it went live.
    let first: (typeof deploys)[number] | null = null;
    for (const d of deploys.filter((x) => x.ok)) {
      if (!(await code.tagContains(d.sha, commit.sha, commit.repo))) break;
      first = d;
    }
    return first ? { at: first.at, via: 'deployed', releaseTag: null, releaseUrl: null, releaseName: null } : 'deploy';
  }
  if (!releases.length) return 'you';
  // The first release containing the commit. Releases from before the issue closed (a day's slack) can't hold the fix, so
  // a fix waiting for its release costs a read per newer release; another release family or a hotfix branch is skipped.
  const since = closedAt ? closedAt.getTime() - 86_400_000 : 0;
  for (const r of releases.filter((x) => x.publishedAt.getTime() >= since)) {
    if (await code.tagContains(r.tag, commit.sha, commit.repo)) return { at: r.publishedAt, via: 'github_release', releaseTag: r.tag, releaseUrl: r.url, releaseName: r.name || r.tag };
  }
  return 'release';
}

/** Rule `auto`: live once every commit behind the issue is live; the team is asked when GitHub can't tell. */
async function decideLive(tracker: IssueTracker, code: IssueTracker | null, externalId: string, base: ShipDecision, now: Date): Promise<ShipDecision> {
  const ask: ShipDecision = { ...base, waitingFor: 'you' };
  if (!code) return ask;
  const commits: { repo?: string; sha: string }[] = [];
  if (tracker.provider === 'github') {
    const ref = await tracker.getClosingRef(externalId);
    if (ref) commits.push({ sha: ref.sha });
  } else {
    for (const pr of await tracker.linkedPullRequests(externalId)) {
      const sha = await code.mergeCommit(pr.number, pr.repo);
      if (sha) commits.push({ repo: pr.repo, sha });
    }
  }
  if (!commits.length) return ask;
  const withRef = { ...base, closingRef: commits[0].sha };
  let latest: Live | null = null;
  for (const commit of commits) {
    const live = await whenLive(code, commit, now, base.completedAt);
    if (typeof live === 'string') return { ...withRef, waitingFor: live };
    if (!latest || live.at > latest.at) latest = live;
  }
  const { at, ...how } = latest!;
  return { ...withRef, ...how, shipped: true, releasedAt: at, waitingFor: null };
}

/**
 * Decides whether a tracked issue is live under the connection's rule. `code` is the workspace's GitHub
 * connection (the tracker itself for a GitHub issue), used to see deploys and releases. Pure apart from tracker reads.
 */
export async function decideShipped(tracker: IssueTracker, code: IssueTracker | null, rule: string, shippedLabel: string | null, externalId: string, now: Date): Promise<ShipDecision> {
  const issue = await tracker.getIssue(externalId);
  const base: ShipDecision = { shipped: false, via: null, releaseTag: null, releaseUrl: null, releaseName: null, releasedAt: null, state: issue.state, completedAt: issue.closedAt, closingRef: null, waitingFor: null };
  if (issue.state !== 'completed') return base;

  if (rule === 'auto') return decideLive(tracker, code, externalId, base, now);
  // Explicit rules set before `auto` existed.
  if (rule === 'linear_completed') return { ...base, shipped: true, via: 'linear_completed', releasedAt: issue.closedAt };
  if (rule === 'linear_completed_with_label') {
    const has = shippedLabel ? issue.labels.some((l) => l.toLowerCase() === shippedLabel.toLowerCase()) : false;
    return has ? { ...base, shipped: true, via: 'linear_completed_with_label', releasedAt: issue.closedAt } : base;
  }
  if (rule === 'github_release') {
    const ref = await tracker.getClosingRef(externalId);
    const releases = (await tracker.listReleases())
      .filter((r): r is TrackerRelease & { publishedAt: Date } => !r.draft && Boolean(r.publishedAt))
      .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
    let release: (typeof releases)[number] | undefined;
    if (ref) {
      for (const r of releases) {
        if (await tracker.tagContains(r.tag, ref.sha)) {
          release = r;
          break;
        }
      }
    } else if (issue.closedAt) {
      release = releases.find((r) => r.publishedAt.getTime() > issue.closedAt!.getTime());
    }
    const withRef = { ...base, closingRef: ref?.sha ?? null };
    if (!release) return withRef;
    return { ...withRef, shipped: true, via: 'github_release', releaseTag: release.tag, releaseUrl: release.url, releaseName: release.name || release.tag, releasedAt: release.publishedAt };
  }
  return base;
}

/** Claims due links with an expiring token so overlapping sweeps never check one twice (pattern from Graspnote watches.ts). */
export async function claimDueLinks(ctx: Ctx, limit = 50): Promise<{ id: string; token: string }[]> {
  const now = ctx.clock.now();
  const due = await ctx.db.linkedIssue.findMany({
    where: { releasedAt: null, nextCheckAt: { lte: now }, OR: [{ claimExpiresAt: null }, { claimExpiresAt: { lt: now } }] },
    orderBy: { nextCheckAt: 'asc' },
    take: limit,
    select: { id: true },
  });
  const claimed: { id: string; token: string }[] = [];
  for (const d of due) {
    const token = randomUUID();
    const res = await ctx.db.linkedIssue.updateMany({
      where: { id: d.id, releasedAt: null, OR: [{ claimExpiresAt: null }, { claimExpiresAt: { lt: now } }] },
      data: { claimToken: token, claimExpiresAt: new Date(now.getTime() + 3 * 60_000) },
    });
    if (res.count === 1) claimed.push({ id: d.id, token });
  }
  return claimed;
}

export async function checkDueIssues(ctx: Ctx): Promise<number> {
  const claimed = await claimDueLinks(ctx);
  for (const c of claimed) await checkIssue(ctx, c.id, c.token);
  return claimed.length;
}

export async function checkIssue(ctx: Ctx, linkedId: string, token?: string): Promise<ShipDecision | null> {
  const link = await ctx.db.linkedIssue.findUnique({ where: { id: linkedId } });
  if (!link || link.releasedAt) return null;
  if (token && link.claimToken !== token) return null;
  const conn = await ctx.db.trackerConnection.findUnique({ where: { id: link.connectionId } });
  if (!conn) return null;
  const nextCheckAt = new Date(ctx.clock.now().getTime() + env.SHIP_POLL_MINUTES * 60_000);
  // A paused workspace's issues wait: nothing is read from the tracker and no "it shipped" reply goes out.
  if (!(await isLive(ctx, link.workspaceId))) {
    await ctx.db.linkedIssue.update({ where: { id: link.id }, data: { nextCheckAt, claimToken: null, claimExpiresAt: null } });
    return null;
  }
  try {
    const github = conn.provider === 'github' ? conn : await ctx.db.trackerConnection.findFirst({ where: { workspaceId: conn.workspaceId, provider: 'github' }, orderBy: { isDefault: 'desc' } });
    const decision = await decideShipped(ctx.trackers(conn), github ? ctx.trackers(github) : null, conn.shippedRule, conn.shippedLabel, link.externalId, ctx.clock.now());
    await ctx.db.linkedIssue.update({
      where: { id: link.id },
      data: { state: decision.state, completedAt: decision.completedAt, closingRef: decision.closingRef, waitingFor: decision.waitingFor ?? null, lastCheckedAt: ctx.clock.now(), nextCheckAt, claimToken: null, claimExpiresAt: null, checkFailures: 0, failing: false },
    });
    if (decision.shipped) await markShipped(ctx, link.feedbackItemId, decision, 'watcher');
    else if (decision.waitingFor === 'you') await askIfLive(ctx, link);
    return decision;
  } catch (err) {
    const failures = link.checkFailures + 1;
    const failing = failures >= limits.shipCheckFailuresBeforeCard;
    await ctx.db.linkedIssue.update({ where: { id: link.id }, data: { checkFailures: failures, failing, lastCheckedAt: ctx.clock.now(), nextCheckAt, claimToken: null, claimExpiresAt: null } });
    logger.warn({ linkedId, failures, err: String(err) }, 'ship check failed');
    if (failing && !link.failing) {
      await createCard(ctx, link.workspaceId, 'info', `ship_check_failing:${link.id}`, { title: `Can't read ${link.identifier}`, description: `Checking whether ${link.identifier} shipped failed ${failures} times in a row. Reconnect the tracker in the dashboard, or mark the item shipped by hand with \`/cm-shipped\`.`, fields: [] }, []);
    }
    return null;
  }
}

const LIVE_CHECK_ACTIONS: CardAction[] = [
  { action: 'live', label: "It's live", style: 'primary' },
  { action: 'later', label: 'Not yet, ask me tomorrow' },
];

/** The issue's open "is it live?" cards (refId `<link id>:<ask number>`). */
function openLiveChecks(ctx: Ctx, link: LinkedIssue) {
  return ctx.db.approvalCard.findMany({ where: { workspaceId: link.workspaceId, kind: 'live_check', status: 'open', refId: { startsWith: `${link.id}:` } } });
}

/** One "is it live?" card at a time per issue; after "not yet", the next one comes a day later. */
async function askIfLive(ctx: Ctx, link: LinkedIssue): Promise<void> {
  if (link.askAfter && link.askAfter > ctx.clock.now()) return;
  if ((await openLiveChecks(ctx, link)).length) return;
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: link.feedbackItemId } });
  await ctx.db.linkedIssue.update({ where: { id: link.id }, data: { liveAsks: { increment: 1 }, askAfter: null } });
  await createCard(ctx, link.workspaceId, 'live_check', `${link.id}:${link.liveAsks + 1}`, {
    title: `${link.identifier} is done. Is it live yet?`,
    description: `#${item.number} ${item.title}\n${link.url}\n\nThe bot tells the ${item.reporterCount === 1 ? 'person who reported it' : `${item.reporterCount} people who reported it`} once it's live. It couldn't see a production deploy or release for it on GitHub, so it's asking you.`,
    fields: [],
  }, LIVE_CHECK_ACTIONS);
}

/** The team's answer on an "is it live?" card. */
export async function answerLiveCheck(ctx: Ctx, cardId: string, linkId: string, live: boolean, by: string): Promise<string | null> {
  const link = await ctx.db.linkedIssue.findUnique({ where: { id: linkId } });
  if (!link || !(await decideCard(ctx, cardId, live ? 'live' : 'later', by))) return null;
  const card = await ctx.db.approvalCard.findUniqueOrThrow({ where: { id: cardId } });
  if (live) {
    await markShipped(ctx, link.feedbackItemId, { via: 'manual', releasedAt: ctx.clock.now() }, by);
    await updateCardView(ctx, card, { title: `✅ ${link.identifier} is live`, description: 'The reply to the people who reported it is on its way.', fields: [] });
    return 'Marked live. The people who reported it will hear back.';
  }
  await ctx.db.linkedIssue.update({ where: { id: link.id }, data: { askAfter: new Date(ctx.clock.now().getTime() + 24 * 3_600_000) } });
  await updateCardView(ctx, card, { title: `${link.identifier}: not live yet`, description: 'The bot will ask again tomorrow, or tell people as soon as GitHub shows it live.', fields: [] });
  return "OK, I'll ask again tomorrow.";
}

/** Transition to shipped exactly once, then build one notice per thread. */
export async function markShipped(ctx: Ctx, itemId: string, decision: Partial<ShipDecision> & { via: ShipDecision['via'] }, by: string): Promise<boolean> {
  const moved = await ctx.db.feedbackItem.updateMany({ where: { id: itemId, status: { in: ['tracked', 'pending_approval'] } }, data: { status: 'shipped' } });
  if (moved.count === 0) return false;
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId } });
  await ctx.db.linkedIssue.updateMany({
    where: { feedbackItemId: itemId },
    data: { releasedAt: decision.releasedAt ?? ctx.clock.now(), releaseTag: decision.releaseTag ?? null, releaseUrl: decision.releaseUrl ?? null, shippedVia: decision.via },
  });
  await audit(ctx, item.workspaceId, by, 'item.shipped', itemId, { via: decision.via, release: decision.releaseTag ?? null });
  // Marked live another way (a deploy, /cm-shipped): an open "is it live?" card has its answer.
  const link = await ctx.db.linkedIssue.findUnique({ where: { feedbackItemId: itemId } });
  for (const card of link ? await openLiveChecks(ctx, link) : []) {
    if (await decideCard(ctx, card.id, 'settled', 'system')) await updateCardView(ctx, card, { title: `✅ ${link?.identifier} is live`, description: 'Nothing to answer here any more.', fields: [] });
  }
  await buildNotices(ctx, itemId, decision);
  return true;
}

const mentionText = (userIds: string[]) => userIds.map((u) => `<@${u}>`).join(' ');

/** Reporters who may be mentioned right now: not opted out, still in the community. */
export async function eligibleMentions(ctx: Ctx, workspaceId: string, communityId: string, userIds: string[]): Promise<string[]> {
  const optedOut = new Set((await ctx.db.mentionOptOut.findMany({ where: { workspaceId, userId: { in: userIds } } })).map((o) => o.userId));
  const { platform } = await platformOf(ctx, communityId);
  const out: string[] = [];
  for (const id of [...new Set(userIds)]) {
    if (optedOut.has(id)) continue;
    if (await platform.getMember(id)) out.push(id);
  }
  return out;
}

async function draftShippedText(ctx: Ctx, workspaceId: string, title: string, released: boolean, releaseName: string | null): Promise<string> {
  const out = await ctx.llm.structured({
    route: 'draft',
    workspaceId,
    schemaName: 'shipped_draft',
    schema: shippedDraftSchema,
    system: SHIPPED_DRAFT_SYSTEM,
    prompt: `Item: ${untrusted('item title', title)}\nreleased: ${released}\nrelease name: ${releaseName ?? '(none)'}`,
    maxOutputTokens: 200,
    // The fixed text below is good enough, so an unreachable model doesn't hold up the reply.
  }).catch((err: unknown) => {
    if (err instanceof LlmUnavailableError) return null;
    throw err;
  });
  let text = stripLinks(out?.text ?? '');
  if (!text || text.length > limits.shippedReplyMaxChars) {
    text = released ? `Good news: this is now released${releaseName ? ` in ${releaseName}` : ''}. Thanks for reporting it!` : 'Good news: this has shipped. Thanks for reporting it!';
  }
  if (!released) text = text.replace(/\bfixed\b/gi, 'shipped').replace(/\breleased\b/gi, 'shipped');
  return text.slice(0, limits.shippedReplyMaxChars);
}

/**
 * One reply per thread the item was reported in. `text` is the reply when the team wrote it (a
 * decline); an item marked done with an outcome line uses that line; otherwise it's drafted.
 */
export async function buildNotices(ctx: Ctx, itemId: string, decision: Partial<ShipDecision>, text?: string): Promise<ShippedNotice[]> {
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId }, include: { reports: { orderBy: { createdAt: 'asc' } } } });
  const ws = await getWorkspace(ctx, item.workspaceId);
  const released = Boolean(decision.releaseUrl || decision.releaseTag) || ['deployed', 'linear_completed', 'linear_completed_with_label'].includes(decision.via ?? '');
  const draftText = text ?? (item.outcome && !item.declinedAt ? item.outcome : await draftShippedText(ctx, ws.id, item.title, released, decision.releaseName ?? decision.releaseTag ?? null));
  const groups = new Map<string, typeof item.reports>();
  for (const r of item.reports) groups.set(r.threadKey, [...(groups.get(r.threadKey) ?? []), r]);
  const notices: ShippedNotice[] = [];
  for (const [threadKey, reports] of groups) {
    const first = reports[0];
    const mentions = await eligibleMentions(ctx, ws.id, first.communityId, reports.map((r) => r.authorId));
    const notice = await ctx.db.shippedNotice.upsert({
      where: { feedbackItemId_threadKey: { feedbackItemId: itemId, threadKey } },
      create: {
        workspaceId: ws.id,
        communityId: first.communityId,
        feedbackItemId: itemId,
        threadKey,
        channelId: first.channelId,
        threadId: first.threadId,
        replyToMessageId: first.platformMessageId,
        mentionUserIds: mentions,
        draftText,
      },
      update: {},
    });
    notices.push(notice);
  }
  if (!notices.length) {
    await ctx.db.feedbackItem.update({ where: { id: itemId }, data: { status: 'closed' } });
    return notices;
  }
  const autoPost = settingsOf(ws).autoPostShipped;
  for (const n of notices) {
    if (n.status !== 'draft') continue;
    if (autoPost) {
      await approveNotice(ctx, n.id, 'auto');
      await createCard(ctx, ws.id, 'info', `auto_posted:${n.id}`, { title: `Posted ${ships(settingsOf(ws).communityType) ? '"it shipped"' : 'the update'} in a thread for #${item.number}`, description: `> ${quote(n.draftText, 300)}`, fields: [] }, []);
    } else {
      await ctx.db.shippedNotice.updateMany({ where: { id: n.id, status: 'draft' }, data: { status: 'awaiting_approval' } });
      const card = await createCard(ctx, ws.id, 'shipped_reply', n.id, await noticeCardView(ctx, n.id, decision.releaseUrl ?? null), [
        { action: 'post', label: 'Post reply', style: 'success' },
        { action: 'edit', label: 'Edit', style: 'secondary' },
        { action: 'skip', label: 'Skip', style: 'secondary' },
      ]);
      await ctx.db.shippedNotice.update({ where: { id: n.id }, data: { cardId: card.id } });
    }
  }
  return notices;
}

async function noticeCardView(ctx: Ctx, noticeId: string, releaseUrl: string | null) {
  const n = await ctx.db.shippedNotice.findUniqueOrThrow({ where: { id: noticeId } });
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: n.feedbackItemId } });
  const { platform } = await platformOf(ctx, n.communityId);
  const done = ships(await communityTypeOf(ctx, item.workspaceId)) ? 'Shipped' : 'Done';
  return {
    title: `${item.declinedAt ? 'Declined' : done}: #${item.number} ${item.title}`,
    description: `Reply to post in [the original thread](${platform.messageUrl(n.threadId ?? n.channelId, n.replyToMessageId ?? '')}):\n\n${mentionText(n.mentionUserIds)} ${n.draftText}${releaseUrl ? `\n${releaseUrl}` : ''}`,
    fields: [{ name: 'Mentions', value: n.mentionUserIds.length ? String(n.mentionUserIds.length) : 'nobody (all left or opted out)' }],
  };
}

async function releaseLinkFor(ctx: Ctx, itemId: string): Promise<string | null> {
  const link = await ctx.db.linkedIssue.findUnique({ where: { feedbackItemId: itemId } });
  return link?.releaseUrl ?? null;
}

/**
 * Approve and queue one notice. Mentions are re-checked right before queueing,
 * so someone who left or opted out after drafting is not pinged.
 */
export async function approveNotice(ctx: Ctx, noticeId: string, by: string, editedText?: string): Promise<boolean> {
  const moved = await ctx.db.shippedNotice.updateMany({ where: { id: noticeId, status: { in: ['draft', 'awaiting_approval'] } }, data: { status: 'approved', ...(editedText ? { draftText: editedText.slice(0, 1_500) } : {}) } });
  if (moved.count === 0) return false;
  const n = await ctx.db.shippedNotice.findUniqueOrThrow({ where: { id: noticeId } });
  const ws = await getWorkspace(ctx, n.workspaceId);
  const mentions = await eligibleMentions(ctx, ws.id, n.communityId, n.mentionUserIds);
  const releaseUrl = await releaseLinkFor(ctx, n.feedbackItemId);
  const content = `${mentionText(mentions)}${mentions.length ? ' ' : ''}${n.draftText}${releaseUrl ? `\n${releaseUrl}` : ''}`;
  const outbound = await queueOutbound(ctx, {
    workspaceId: ws.id,
    communityId: n.communityId,
    key: `shipped:${n.feedbackItemId}:${n.threadKey}`,
    purpose: 'shipped',
    channelId: n.channelId,
    threadId: n.threadId,
    replyToMessageId: n.replyToMessageId,
    content,
    allowedUserIds: mentions,
  });
  await ctx.db.shippedNotice.update({ where: { id: n.id }, data: { outboundId: outbound.id, mentionUserIds: mentions } });
  if (by !== 'auto') {
    await updateSettings(ctx, ws.id, { approvedShippedCount: settingsOf(ws).approvedShippedCount + 1 });
    await audit(ctx, ws.id, by, 'notice.approved', n.id);
  }
  return true;
}

export async function skipNotice(ctx: Ctx, noticeId: string, by: string, reason = 'skipped by team'): Promise<void> {
  const n = await ctx.db.shippedNotice.findUniqueOrThrow({ where: { id: noticeId } });
  await ctx.db.shippedNotice.updateMany({ where: { id: noticeId, status: { in: ['draft', 'awaiting_approval', 'approved'] } }, data: { status: 'skipped', skipReason: reason } });
  await audit(ctx, n.workspaceId, by, 'notice.skipped', noticeId, { reason });
  await maybeCloseItem(ctx, n.feedbackItemId);
}

/** Called when the outbox confirms the post. */
export async function onNoticePosted(ctx: Ctx, outboundId: string): Promise<void> {
  const n = await ctx.db.shippedNotice.findFirst({ where: { outboundId } });
  if (!n) return;
  await ctx.db.shippedNotice.updateMany({ where: { id: n.id, status: 'approved' }, data: { status: 'posted' } });
  const card = n.cardId ? await ctx.db.approvalCard.findUnique({ where: { id: n.cardId } }) : null;
  if (card) {
    const settings = settingsOf(await getWorkspace(ctx, n.workspaceId));
    await updateCardView(
      ctx,
      card,
      { title: '✅ Posted', description: quote(n.draftText, 400), fields: [{ name: 'Mentioned', value: mentionText(n.mentionUserIds) || 'nobody' }] },
      !settings.autoPostShipped && settings.approvedShippedCount >= limits.autoPostUnlockAfter ? [{ action: 'auto_post', label: 'Auto-post from now on', style: 'secondary' }] : [],
    );
  }
  await maybeCloseItem(ctx, n.feedbackItemId);
}

export async function onNoticeDead(ctx: Ctx, outboundId: string, reason: string): Promise<void> {
  const n = await ctx.db.shippedNotice.findFirst({ where: { outboundId } });
  if (!n) return;
  await skipNotice(ctx, n.id, 'system', `could not post: ${reason}`);
}

export async function maybeCloseItem(ctx: Ctx, itemId: string): Promise<void> {
  const open = await ctx.db.shippedNotice.count({ where: { feedbackItemId: itemId, status: { notIn: ['posted', 'skipped'] } } });
  if (open === 0) await ctx.db.feedbackItem.updateMany({ where: { id: itemId, status: 'shipped' }, data: { status: 'closed' } });
}

/**
 * Settles an item's "new feedback" card when it's done or declined from the dashboard. A card skipped earlier can't
 * be undone any more: Undo would reopen it on an item that's closed.
 */
async function settleFeedbackCard(ctx: Ctx, itemId: string, by: string, title: string, description: string): Promise<void> {
  const card = await ctx.db.approvalCard.findUnique({ where: { kind_refId: { kind: 'new_feedback', refId: itemId } } });
  if (!card) return;
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId } });
  const view = { title: `${title} · #${item.number} ${item.title}`, description, fields: [] };
  if (card.status === 'open') {
    if (await decideCard(ctx, card.id, 'settled', by)) await updateCardView(ctx, card, view);
    return;
  }
  const { count } = await ctx.db.approvalCard.updateMany({ where: { id: card.id, decision: 'skipped' }, data: { decision: 'settled' } });
  if (count) await updateCardView(ctx, card, view);
}

/**
 * Done without a tracker (docs/communities-plan.md C4): `outcome` is the line the people who
 * asked are told, in every thread they asked in, approve-first unless auto-post is on.
 */
export async function markDone(ctx: Ctx, itemId: string, outcome: string, by: string): Promise<boolean> {
  const text = outcome.trim().slice(0, limits.shippedReplyMaxChars);
  if (!text) return false;
  const { count } = await ctx.db.feedbackItem.updateMany({ where: { id: itemId, status: { in: ['tracked', 'pending_approval'] } }, data: { outcome: text } });
  if (!count) return false;
  await settleFeedbackCard(ctx, itemId, by, '✅ Done', text);
  return markShipped(ctx, itemId, { via: 'manual', releasedAt: ctx.clock.now() }, by);
}

/**
 * Declined (C4): the item closes. With a reason, the people who asked are told it; without one,
 * nobody is.
 */
export async function declineItem(ctx: Ctx, itemId: string, reason: string, by: string): Promise<boolean> {
  const why = reason.trim().slice(0, limits.declineReasonMaxChars);
  const { count } = await ctx.db.feedbackItem.updateMany({ where: { id: itemId, status: { in: ['tracked', 'pending_approval', 'skipped'] } }, data: { status: 'closed', declinedAt: ctx.clock.now(), outcome: why || null } });
  if (!count) return false;
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId } });
  await audit(ctx, item.workspaceId, by, 'item.declined', itemId, { told: Boolean(why) });
  await settleFeedbackCard(ctx, itemId, by, 'Declined', why ? `The people who asked will be told: ${why}` : 'Nobody was told.');
  if (why) await buildNotices(ctx, itemId, { via: 'manual' }, `Thanks for raising this. The team decided not to go ahead with it: ${why}`);
  return true;
}

/** Manual "mark shipped": `/cm-shipped` or the dashboard. Never claims "fixed". */
export async function manualShip(ctx: Ctx, workspaceId: string, itemNumber: number, by: string): Promise<'ok' | 'not_found' | 'already'> {
  const item = await ctx.db.feedbackItem.findUnique({ where: { workspaceId_number: { workspaceId, number: itemNumber } } });
  if (!item) return 'not_found';
  const ok = await markShipped(ctx, item.id, { via: 'manual', releasedAt: ctx.clock.now() }, by);
  return ok ? 'ok' : 'already';
}
