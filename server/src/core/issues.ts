import { brand } from '../config/brand';
import { logger } from '../config/logger';
import type { FeedbackItem, FeedbackReport, LinkedIssue, TrackerConnection } from '../generated/prisma/client';
import { issueDraftSchema } from './prompts';
import { isTrackerProvider, TRACKERS, type IssueTracker, type OpenIssue, type TrackerIssueRef } from '../ports';
import { createCard, neutralizeForTracker, quote, updateCardView } from './cards';
import { platformLabel } from './community';
import type { Ctx } from './context';
import { createFeedbackCard, feedbackCardView, judgeSame } from './feedback';
import { actorText } from './team';
import { cosine } from './vectors';
import { isLive } from './billing';
import { audit, getWorkspace, settingsOf } from './workspace';

export async function defaultConnection(ctx: Ctx, workspaceId: string): Promise<TrackerConnection | null> {
  return (
    (await ctx.db.trackerConnection.findFirst({ where: { workspaceId, isDefault: true } })) ??
    (await ctx.db.trackerConnection.findFirst({ where: { workspaceId }, orderBy: { createdAt: 'asc' } }))
  );
}

/**
 * The drafted sections (what happened, expected, steps, error, environment, what's still missing),
 * or the one-line summary for items drafted before sections existed.
 */
function detailsMarkdown(item: FeedbackItem): string {
  const parsed = issueDraftSchema.safeParse(item.details);
  if (!parsed.success || !parsed.data.whatHappened.trim()) return neutralizeForTracker(item.summary);
  const d = parsed.data;
  const bug = item.kind === 'bug';
  const text = (s: string) => neutralizeForTracker(s.trim());
  const sections = [
    [bug ? '**What happened**' : "**What's wanted**", text(d.whatHappened)],
    [bug ? '**Expected**' : '**Why**', text(d.expected)],
    ['**Steps to reproduce**', d.steps.map((s, n) => `${n + 1}. ${text(s)}`).join('\n')],
    // A fence can't be closed early from inside: backticks in the error become quotes.
    ['**Error**', d.errorText.trim() && `\`\`\`\n${d.errorText.trim().replace(/`/g, "'").slice(0, 2_000)}\n\`\`\``],
    ['**Environment**', text(d.environment)],
    ['**Not provided yet**', d.missing.map(text).filter(Boolean).join(', ')],
  ];
  return sections.filter(([, body]) => body).map(([heading, body]) => `${heading}\n${body}`).join('\n\n');
}

/**
 * What the reporters asked alongside their report ("is there a workaround?"), from classification,
 * as a section the team sees on the issue. Empty when they asked nothing.
 */
async function questionsSection(ctx: Ctx, reports: Pick<FeedbackReport, 'messageId'>[]): Promise<string> {
  const messages = await ctx.db.communityMessage.findMany({ where: { id: { in: reports.map((r) => r.messageId) } }, select: { questions: true } });
  const asked = [...new Set(messages.flatMap((m) => (Array.isArray(m.questions) ? m.questions : [])).filter((q): q is string => typeof q === 'string' && q.trim().length > 0))].slice(0, 8);
  return asked.length ? `**Questions from the ${reports.length === 1 ? 'reporter' : 'reporters'}**\n${asked.map((q) => `- ${neutralizeForTracker(q.trim())}`).join('\n')}` : '';
}

export async function issueBody(ctx: Ctx, itemId: string): Promise<string> {
  // Reports attached together (a vague report and the member's answer) keep their posting order: ids grow with time.
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId }, include: { reports: { orderBy: [{ createdAt: 'asc' }, { platformMessageId: 'asc' }] } } });
  const labels = await reportLabels(ctx, item.reports);
  const quotes = item.reports
    .map((r) => `> ${neutralizeForTracker(quote(r.quote, 500))}\n— **${neutralizeForTracker(r.authorName)}** · ${r.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC${sourceLink(r, labels)}`)
    .join('\n\n');
  const questions = await questionsSection(ctx, item.reports);
  return `${detailsMarkdown(item)}${questions ? `\n\n${questions}` : ''}\n\n**Reported by ${item.reporterCount} ${item.reporterCount === 1 ? 'person' : 'people'} in the community:**\n\n${quotes}\n\n---\n_${brand.issueFooter} from ${platformsOf(item.reports, labels)}_`;
}

/** Each report's platform name, by community. */
async function reportLabels(ctx: Ctx, reports: Pick<FeedbackReport, 'communityId'>[]): Promise<Map<string, string>> {
  const communities = await ctx.db.community.findMany({ where: { id: { in: [...new Set(reports.map((r) => r.communityId))] } }, select: { id: true, platform: true } });
  return new Map(communities.map((c) => [c.id, platformLabel(c.platform)]));
}

const labelOf = (r: Pick<FeedbackReport, 'communityId'>, labels: Map<string, string>) => labels.get(r.communityId) ?? 'Discord';

/** "Discord", or "Discord and Telegram" when reports came from both. */
function platformsOf(reports: Pick<FeedbackReport, 'communityId'>[], labels: Map<string, string>): string {
  const names = [...new Set(reports.map((r) => labelOf(r, labels)))];
  return names.length ? names.join(' and ') : 'Discord';
}

/** " · [Discord](url)", or just the platform when it has no link to the message. */
function sourceLink(r: Pick<FeedbackReport, 'communityId' | 'messageUrl'>, labels: Map<string, string>): string {
  return r.messageUrl ? ` · [${labelOf(r, labels)}](${r.messageUrl})` : ` · ${labelOf(r, labels)}`;
}

/** Idempotent: an item has at most one linked issue. */
export async function createIssueForItem(ctx: Ctx, itemId: string, opts: { by: string; title?: string; extraBody?: string }): Promise<LinkedIssue | null> {
  const existing = await ctx.db.linkedIssue.findUnique({ where: { feedbackItemId: itemId } });
  if (existing) return existing;
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId }, include: { reports: true } });
  const found = await defaultConnection(ctx, item.workspaceId);
  if (!found) return null;
  const conn = await withDestination(ctx, found);
  const tracker = ctx.trackers(conn);
  const title = (opts.title?.trim() || item.title).slice(0, 200);
  const body = `${opts.extraBody ? `${opts.extraBody.trim()}\n\n` : ''}${await issueBody(ctx, itemId)}`;
  const ref = await tracker.createIssue({ title, body, labels: [item.kind === 'bug' ? 'bug' : 'feature'] });
  const linked = await saveLink(ctx, item.workspaceId, itemId, conn, ref);
  await attachReporters(ctx, tracker, ref, item.reports);
  await ctx.db.feedbackItem.update({ where: { id: itemId }, data: { title } });
  await audit(ctx, item.workspaceId, opts.by, 'issue.created', itemId, { identifier: ref.identifier });
  return linked;
}

/** Linear customer needs, one per reporter, then marks the reports as on the issue. */
async function attachReporters(ctx: Ctx, tracker: IssueTracker, ref: TrackerIssueRef, reports: FeedbackReport[]): Promise<void> {
  if (tracker.provider === 'linear') {
    for (const r of reports) {
      const ok = await tracker.attachCustomerNeed(ref.externalId, { customerId: r.authorId, customerName: r.authorName, body: r.quote.slice(0, 500), url: r.messageUrl }).catch(() => false);
      if (!ok) break;
    }
  }
  await ctx.db.feedbackReport.updateMany({ where: { id: { in: reports.map((r) => r.id) } }, data: { commentedOnIssueAt: ctx.clock.now() } });
}

/**
 * Automatic filing: when an open issue in the tracker already covers the report, the report
 * goes on that issue (a comment, plus Linear customer needs) instead of a duplicate.
 * `existing` says which happened. Null when no tracker is connected.
 */
async function fileIssueForItem(ctx: Ctx, itemId: string): Promise<{ linked: LinkedIssue; existing: boolean } | null> {
  const already = await ctx.db.linkedIssue.findUnique({ where: { feedbackItemId: itemId } });
  if (already) return { linked: already, existing: false };
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId }, include: { reports: true } });
  const found = await defaultConnection(ctx, item.workspaceId);
  if (!found) return null;
  const conn = await withDestination(ctx, found);
  const tracker = ctx.trackers(conn);
  const match = await matchingOpenIssue(ctx, tracker, item).catch((err: unknown) => {
    logger.warn({ itemId, err: String(err) }, 'open-issue check failed; filing a new issue');
    return null;
  });
  if (!match) {
    const linked = await createIssueForItem(ctx, itemId, { by: 'grant' });
    return linked ? { linked, existing: false } : null;
  }
  const linked = await saveLink(ctx, item.workspaceId, itemId, conn, match);
  await tracker.addComment(match.externalId, await issueBody(ctx, itemId));
  await attachReporters(ctx, tracker, match, item.reports);
  await audit(ctx, item.workspaceId, 'grant', 'issue.linked', itemId, { identifier: match.identifier, automatic: true });
  return { linked, existing: true };
}

/**
 * The job behind automatic filing: file or link, then a no-button card saying which. If the
 * tracker fails, the item gets an ordinary approval card so the report isn't lost.
 */
export async function autoFileIssue(ctx: Ctx, itemId: string): Promise<void> {
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId } });
  // Paused (no plan, or out of answers): nothing is filed; the item stays in the dashboard.
  if (!(await isLive(ctx, item.workspaceId))) return;
  try {
    const filed = await fileIssueForItem(ctx, itemId);
    if (!filed) {
      await createFeedbackCard(ctx, itemId);
      return;
    }
    const { identifier, url } = filed.linked;
    const description = filed.existing ? `Already tracked as [${identifier}](${url}), so the bot added this report there instead of filing a duplicate.` : `Filed as [${identifier}](${url}).`;
    await createCard(ctx, item.workspaceId, 'info', `auto_created:${itemId}`, { title: `#${item.number} ${item.title}`, description, fields: [] }, []);
  } catch (err) {
    logger.warn({ itemId, err: String(err) }, 'automatic filing failed; asking the founder');
    await createFeedbackCard(ctx, itemId);
  }
}

/**
 * The open issue that describes the same problem, if any: the closest by meaning, confirmed by
 * the merge judge. Issues the bot already linked are skipped: the item match caught those.
 */
async function matchingOpenIssue(ctx: Ctx, tracker: IssueTracker, item: FeedbackItem): Promise<OpenIssue | null> {
  const linkedIds = new Set((await ctx.db.linkedIssue.findMany({ where: { workspaceId: item.workspaceId }, select: { externalId: true } })).map((l) => l.externalId));
  const issues = (await tracker.openIssues()).filter((i) => i.title.trim() && !linkedIds.has(i.externalId));
  if (issues.length === 0) return null;
  const text = (i: OpenIssue) => `${i.title}\n${i.body.slice(0, 500)}`;
  const [mine, ...theirs] = await ctx.embedder.embed([`${item.title}\n${item.summary}`, ...issues.map(text)], item.workspaceId);
  const best = theirs.map((e, n) => ({ issue: issues[n], sim: cosine(mine, e) })).sort((a, b) => b.sim - a.sim)[0];
  if (best.sim < settingsOf(await getWorkspace(ctx, item.workspaceId)).mergeGreyThreshold) return null;
  return (await judgeSame(ctx, item.workspaceId, text(best.issue), item.summary)) ? best.issue : null;
}

/**
 * A connection saved without a team, repo or project uses the account's only one and keeps it.
 * With several to choose from, the founder picks one in Setup.
 */
async function withDestination(ctx: Ctx, conn: TrackerConnection): Promise<TrackerConnection> {
  const dest = (conn.destination ?? {}) as { teamId?: string; repo?: string; id?: string };
  if (dest.teamId || dest.repo || dest.id) return conn;
  const options = await ctx.trackers(conn).listDestinations();
  if (options.length !== 1) {
    const where = isTrackerProvider(conn.provider) ? `${TRACKERS[conn.provider].name} ${TRACKERS[conn.provider].place}` : 'destination';
    throw new Error(`Choose a ${where} for new issues in Setup, step 6.`);
  }
  return ctx.db.trackerConnection.update({ where: { id: conn.id }, data: { destination: destinationFor(conn.provider, options[0]) } });
}

/** What a connection stores for a chosen destination: Linear a team id, GitHub a repo, the others the project's id and name. */
export function destinationFor(provider: string, option: { id: string; name: string }): { teamId: string } | { repo: string } | { id: string; name: string } {
  if (provider === 'linear') return { teamId: option.id };
  if (provider === 'github') return { repo: option.id };
  return { id: option.id, name: option.name };
}

async function saveLink(ctx: Ctx, workspaceId: string, itemId: string, conn: TrackerConnection, ref: TrackerIssueRef): Promise<LinkedIssue> {
  const linked = await ctx.db.linkedIssue.upsert({
    where: { feedbackItemId: itemId },
    create: { workspaceId, feedbackItemId: itemId, connectionId: conn.id, externalId: ref.externalId, identifier: ref.identifier, url: ref.url, nextCheckAt: ctx.clock.now() },
    update: {},
  });
  await ctx.db.feedbackItem.updateMany({ where: { id: itemId, status: { in: ['pending_approval', 'skipped'] } }, data: { status: 'tracked' } });
  return linked;
}

/** "Link existing": attach the item to an issue that already exists. */
export async function linkExistingIssue(ctx: Ctx, itemId: string, ref: string, by: string): Promise<LinkedIssue | null> {
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId } });
  const found = await defaultConnection(ctx, item.workspaceId);
  if (!found) return null;
  // GitLab looks an issue up inside the chosen project, so the account's only one is picked here too.
  const conn = await withDestination(ctx, found).catch(() => found);
  const resolved = await ctx.trackers(conn).resolveIssueRef(ref.trim());
  if (!resolved) return null;
  const linked = await saveLink(ctx, item.workspaceId, itemId, conn, resolved);
  await audit(ctx, item.workspaceId, by, 'issue.linked', itemId, { identifier: resolved.identifier });
  return linked;
}

/** Card state after an issue exists; offers the always-create grant. */
export async function showIssueOnCard(ctx: Ctx, itemId: string, linked: LinkedIssue, by: string): Promise<void> {
  const card = await ctx.db.approvalCard.findUnique({ where: { kind_refId: { kind: 'new_feedback', refId: itemId } } });
  if (!card) return;
  const { view } = await feedbackCardView(ctx, itemId);
  const conn = await ctx.db.trackerConnection.findUnique({ where: { id: linked.connectionId } });
  await updateCardView(
    ctx,
    card,
    { ...view, title: `✅ ${view.title}`, fields: [...view.fields, { name: 'Issue', value: `[${linked.identifier}](${linked.url})` }, { name: 'By', value: by === 'grant' ? 'always-create' : await actorText(ctx, by) }] },
    conn && !conn.alwaysCreate ? [{ action: 'always_create', label: 'Always create for this destination', style: 'secondary' }] : [],
  );
}

export async function setAlwaysCreate(ctx: Ctx, connectionId: string, on: boolean, by: string): Promise<void> {
  const conn = await ctx.db.trackerConnection.update({ where: { id: connectionId }, data: { alwaysCreate: on, alwaysCreateGrantedBy: on ? by : null } });
  await audit(ctx, conn.workspaceId, by, on ? 'grant.always_create.on' : 'grant.always_create.off', connectionId);
}

/** Daily: new reports on tracked items become one batched comment (A5). */
export async function commentNewReports(ctx: Ctx): Promise<number> {
  const pending = await ctx.db.feedbackReport.findMany({
    where: { commentedOnIssueAt: null, item: { status: { in: ['tracked'] } } },
    orderBy: { createdAt: 'asc' },
  });
  const byItem = new Map<string, typeof pending>();
  for (const r of pending) byItem.set(r.feedbackItemId, [...(byItem.get(r.feedbackItemId) ?? []), r]);
  let comments = 0;
  for (const [itemId, reports] of byItem) {
    const linked = await ctx.db.linkedIssue.findUnique({ where: { feedbackItemId: itemId } });
    if (!linked) continue;
    // A paused workspace's reports are added once it's live again.
    if (!(await isLive(ctx, linked.workspaceId))) continue;
    const conn = await ctx.db.trackerConnection.findUnique({ where: { id: linked.connectionId } });
    if (!conn) continue;
    const labels = await reportLabels(ctx, reports);
    const questions = await questionsSection(ctx, reports);
    const body = `+${reports.length} more ${reports.length === 1 ? 'report' : 'reports'} from ${platformsOf(reports, labels)}:\n\n${reports.map((r) => `> ${neutralizeForTracker(quote(r.quote, 300))}\n— ${neutralizeForTracker(r.authorName)}${sourceLink(r, labels)}`).join('\n\n')}${questions ? `\n\n${questions}` : ''}`;
    try {
      await ctx.trackers(conn).addComment(linked.externalId, body);
      await ctx.db.feedbackReport.updateMany({ where: { id: { in: reports.map((r) => r.id) } }, data: { commentedOnIssueAt: ctx.clock.now() } });
      comments++;
    } catch (err) {
      logger.warn({ itemId, err: String(err) }, 'batched comment failed');
    }
  }
  return comments;
}
