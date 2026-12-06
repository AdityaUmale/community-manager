import type { Ctx } from '../core/context';
import { createHash } from 'node:crypto';
import { analyticsRollup } from '../core/analyticsRollup';
import { answerExhausted, answerMessage, learnFromTeamReply } from '../core/answer';
import { suggestDoneFromTeamPost } from '../core/updates';
import { deferredForBudget } from '../core/budget';
import { isLive, sendTrialReminders } from '../core/billing';
import { autoFileIssue, commentNewReports } from '../core/issues';
import { classifyExhausted, findAnsweredQuestion, processMessage } from '../core/intake';
import { importHistory } from '../core/importHistory';
import { embedQuestions } from '../core/insights';
import { embedAllMessages, embedMessages } from '../core/communitySearch';
import { holdDueReviews, learn, reconcileDocEdits, relearnMemories, type DocEdit, type MemoryKindName, type RelearnProposal } from '../core/memory';
import { syncMemoryChecks } from '../core/memoryChecks';
import { sendOutbound } from '../core/outbox';
import { reconcile } from '../core/reconcile';
import { draftProfile } from '../core/profile';
import { checkDueIssues, checkIssue, onNoticeDead, onNoticePosted } from '../core/shipping';
import { countMeToo, handleFeedback, messageUrlOf, placeName, repliedTo } from '../core/feedback';
import { queueSync, syncSource } from '../core/ingest';
import { learnReleaseChanges, syncReleases } from '../core/releases';
import { getWorkspace, purgeRemovedWorkspaces } from '../core/workspace';
import { nudgeSetup } from '../core/setup';
import { sendOperatorDigest } from '../core/operator';
import { createCard } from '../core/cards';
import { purgeOldTeamChat, replyToTeam, teamChatExhausted, TEAM_CHAT_PURPOSE } from '../core/teamChat';
import { primaryCommunity, refreshAdmins } from '../core/community';
import { logger } from '../config/logger';
import { handleSlackAction, handleSlackCommand, handleSlackEvent, type SlackActionJob, type SlackCommandPayload, type SlackEventEnvelope } from '../adapters/slack/events';

export type JobHandler = (ctx: Ctx, payload: Record<string, unknown>) => Promise<unknown>;

const s = (v: unknown) => String(v);

/**
 * Learns a workspace's memories again, recovering each one's channel and replied-to message from
 * the message it was learned from. Memories saved before `sourceMessageId` existed have only a
 * Discord link, which names the channel and message. A dry run saves nothing and returns what
 * each memory would become (`scripts/relearn-held-dry-run.ts` prints it).
 */
export async function relearn(ctx: Ctx, workspaceId: string, which: 'unwritten' | 'held', opts: { dryRun?: boolean } = {}): Promise<{ count: number; proposals: RelearnProposal[] }> {
  const ws = await getWorkspace(ctx, workspaceId);
  return relearnMemories(ctx, ws.id, which, async (m) => {
    const [, channelId, messageId] = m.sourceMessageUrl?.match(/discord\.com\/channels\/\d+\/(\d+)\/(\d+)/) ?? [];
    const msg = m.sourceMessageId
      ? await ctx.db.communityMessage.findFirst({ where: { id: m.sourceMessageId, workspaceId: ws.id } })
      : messageId
        ? await ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId: ws.id, platformMessageId: messageId } } })
        : null;
    if (msg) return { place: await placeName(ctx, msg.communityId, msg.channelId, msg.threadId), repliedTo: await repliedTo(ctx, msg) };
    if (!channelId) return { place: null, repliedTo: null };
    const discord = await ctx.db.community.findFirst({ where: { workspaceId: ws.id, platform: 'discord' }, orderBy: { createdAt: 'asc' } });
    return { place: discord ? await placeName(ctx, discord.id, channelId) : null, repliedTo: null };
  }, opts);
}

/**
 * Background work (learning from the team, re-drafting the profile, reconciling edited docs) stops
 * at its share of the daily budget and runs again tomorrow, so it can't use up what live answers need.
 */
function background(job: string, handler: JobHandler): JobHandler {
  return async (ctx, p) => {
    const key = `${job}:${createHash('sha1').update(JSON.stringify(p)).digest('hex').slice(0, 16)}`;
    // A paused workspace (no plan, or out of answers) learns nothing new; the work is dropped, not deferred.
    if (p.workspaceId && !(await isLive(ctx, s(p.workspaceId)))) return;
    if (p.workspaceId && (await deferredForBudget(ctx, s(p.workspaceId), job, p, key))) return;
    return handler(ctx, p);
  };
}

/** A job about one community message runs only while its workspace is live (core/billing.ts). */
function messageJob(handler: JobHandler): JobHandler {
  return async (ctx, p) => {
    if (ctx.billing) {
      const m = await ctx.db.communityMessage.findUnique({ where: { id: s(p.messageId) }, select: { workspaceId: true } });
      if (m && !(await isLive(ctx, m.workspaceId))) return;
    }
    return handler(ctx, p);
  };
}

/** Every queue name and the function that runs it. BullMQ and the simulator both dispatch through this map. */
export const handlers: Record<string, JobHandler> = {
  'outbox.send': (ctx, p) => sendOutbound(ctx, s(p.outboundId)),
  'memory.checks': (ctx, p) => syncMemoryChecks(ctx, s(p.workspaceId), { quiet: p.quiet === true }),
  'outbox.sent': async (ctx, p) => {
    const row = await ctx.db.outboundMessage.findUnique({ where: { id: s(p.outboundId) } });
    if (!row) return;
    if (row.purpose === 'card') {
      const cardId = row.idempotencyKey.replace(/^card:/, '');
      await ctx.db.approvalCard.updateMany({ where: { id: cardId }, data: { platformMessageId: row.platformMessageId } });
    }
    if (row.purpose === 'shipped') await onNoticePosted(ctx, row.id);
  },
  'outbox.dead': async (ctx, p) => {
    const row = await ctx.db.outboundMessage.findUnique({ where: { id: s(p.outboundId) } });
    if (!row) return;
    if (row.purpose === 'shipped') await onNoticeDead(ctx, row.id, row.lastError ?? 'unknown');
    // A lost chat reply gets no card either: the card would land in the same channel.
    else if (row.purpose !== 'card' && row.purpose !== TEAM_CHAT_PURPOSE) {
      await createCard(ctx, row.workspaceId, 'info', `dead:${row.id}`, { title: 'A bot message could not be posted', description: `Purpose: ${row.purpose}. Reason: ${row.lastError ?? 'unknown'}.`, fields: [] }, []);
    }
  },
  // Like outbox.dead, nothing for cards: they're in the inbox anyway, and a card about a card would feed itself during an outage.
  'outbox.unknown': async (ctx, p) => {
    const row = await ctx.db.outboundMessage.findUnique({ where: { id: s(p.outboundId) } });
    if (!row || row.purpose === 'card' || row.purpose === TEAM_CHAT_PURPOSE) return;
    await createCard(ctx, row.workspaceId, 'info', `unknown:${row.id}`, {
      title: 'A bot message may not have been posted',
      description: `Purpose: ${row.purpose}. The bot stopped before the platform confirmed this message, and the platform can't be asked whether it arrived, so it wasn't sent again to avoid posting twice. Check the chat.\n\n> ${row.content.slice(0, 300) || '(a card)'}`,
      fields: [],
    }, []);
  },
  'message.classify': (ctx, p) => processMessage(ctx, s(p.messageId)),
  'message.answer': (ctx, p) => answerMessage(ctx, s(p.messageId), Number(p.attempt ?? 0)),
  'feedback.match': messageJob((ctx, p) => handleFeedback(ctx, s(p.messageId))),
  'feedback.me_too': messageJob((ctx, p) => countMeToo(ctx, s(p.messageId), Number(p.attempt ?? 0))),
  'team.message': async (ctx, p) => {
    const m = await ctx.db.communityMessage.findUnique({ where: { id: s(p.messageId) } });
    if (!m || !(await isLive(ctx, m.workspaceId))) return;
    // Closing an answered question needs no model, so it never waits for budget; the learning it queues does.
    const question = await findAnsweredQuestion(ctx, m);
    if (question) await learnFromTeamReply(ctx, m, question);
    if (m.factCandidate) {
      await ctx.queue.enqueue(
        'memory.learn',
        {
          workspaceId: m.workspaceId,
          kind: 'team_fact',
          teamText: m.content,
          memberQuestion: await repliedTo(ctx, m),
          communityId: m.communityId,
          channelId: m.channelId,
          threadId: m.threadId,
          sourceAt: m.postedAt.toISOString(),
          sourceMessageUrl: await messageUrlOf(ctx, m),
          sourceMessageId: m.id,
          by: m.authorId,
        },
        { jobId: `learn:fact:${m.id}` },
      );
    }
    // A team post that may resolve an open request or problem (docs/communities-plan.md phase 2).
    if (!m.imported) await ctx.queue.enqueue('updates.match', { workspaceId: m.workspaceId, messageId: m.id }, { jobId: `updates:${m.id}` });
  },
  'updates.match': background('updates.match', async (ctx, p) => {
    await suggestDoneFromTeamPost(ctx, s(p.messageId));
  }),
  // What the team types in the approval channel: the bot answers, or saves a fact it was told (core/teamChat.ts).
  'team.chat': (ctx, p) => replyToTeam(ctx, s(p.turnId)),
  // The same text learned silently, when TEAM_CHAT is off.
  'memory.facts': background('memory.facts', (ctx, p) => learn(ctx, { workspaceId: s(p.workspaceId), kind: 'team_fact', teamText: s(p.text), sourceAt: ctx.clock.now(), sourceMessageUrl: p.sourceUrl ? s(p.sourceUrl) : null, by: p.by ? s(p.by) : null, deliberate: Boolean(p.direct) })),
  'memory.learn': background('memory.learn', async (ctx, p) => {
    const ws = await getWorkspace(ctx, s(p.workspaceId));
    // Jobs queued before communities existed carry no community; the workspace had only one.
    const communityId = p.communityId ? s(p.communityId) : (await primaryCommunity(ctx, ws.id)).id;
    const res = await learn(ctx, {
      workspaceId: ws.id,
      kind: p.kind as MemoryKindName,
      teamText: s(p.teamText),
      memberQuestion: p.memberQuestion ? s(p.memberQuestion) : null,
      place: p.channelId ? await placeName(ctx, communityId, s(p.channelId), p.threadId ? s(p.threadId) : null) : null,
      sourceAt: new Date(s(p.sourceAt)),
      sourceMessageUrl: p.sourceMessageUrl ? s(p.sourceMessageUrl) : null,
      sourceMessageId: p.sourceMessageId ? s(p.sourceMessageId) : null,
      by: p.by ? s(p.by) : null,
      answerId: p.answerId ? s(p.answerId) : null,
      deliberate: Boolean(p.deliberate),
    });
    if (p.escalationId && res.cards[0]) await ctx.db.escalation.updateMany({ where: { id: s(p.escalationId), workspaceId: ws.id }, data: { memoryId: res.cards[0].id } });
    // A second correction of the same answer replaces the first, whatever the referee made of them.
    if (p.kind === 'correction' && p.answerId && res.cards[0]) {
      await ctx.db.memory.updateMany({
        where: { workspaceId: ws.id, answerId: s(p.answerId), status: 'active', id: { notIn: res.cards.map((c) => c.id) } },
        data: { status: 'superseded', supersededById: res.cards[0].id, supersededAt: ctx.clock.now(), changeReason: 'The team corrected this answer again' },
      });
    }
  }),
  'memory.reconcile_docs': background('memory.reconcile_docs', (ctx, p) => reconcileDocEdits(ctx, s(p.workspaceId), p.edits as DocEdit[])),
  'memory.rewrite_old': (ctx, p) => relearn(ctx, s(p.workspaceId), 'unwritten'),
  'memory.relearn_held': async (ctx, p) => {
    const dryRun = p.dryRun === true;
    const res = await relearn(ctx, s(p.workspaceId), 'held', { dryRun });
    if (dryRun) logger.info({ workspaceId: s(p.workspaceId), proposals: res.proposals }, 'memory.relearn_held dry run: nothing saved');
    return res;
  },
  'memory.review_due': (ctx) => holdDueReviews(ctx),
  'source.sync': (ctx, p) => syncSource(ctx, s(p.sourceId)),
  'sources.resync_all': async (ctx) => {
    const sources = await ctx.db.source.findMany({ where: { status: { in: ['ready', 'error'] } } });
    for (const src of sources) await queueSync(ctx, src.id);
  },
  // Release notes become knowledge soon after a release is published (core/releases.ts).
  'releases.sync_all': async (ctx) => {
    const connections = await ctx.db.trackerConnection.findMany({ where: { provider: 'github' }, select: { workspaceId: true }, distinct: ['workspaceId'] });
    for (const c of connections) await ctx.queue.enqueue('releases.sync', { workspaceId: c.workspaceId }, { jobId: `releases:${c.workspaceId}:${ctx.clock.now().getTime()}` });
  },
  'releases.sync': (ctx, p) => syncReleases(ctx, s(p.workspaceId)),
  'release.changes': background('release.changes', (ctx, p) => learnReleaseChanges(ctx, { workspaceId: s(p.workspaceId), tag: s(p.tag), url: s(p.url), publishedAt: s(p.publishedAt), notes: s(p.notes) })),
  'insights.embed': (ctx, p) => embedQuestions(ctx, s(p.workspaceId)),
  // Members' messages, embedded for the team chat's search by meaning (core/communitySearch.ts).
  'messages.embed': (ctx, p) => embedMessages(ctx, s(p.workspaceId)),
  'messages.embed_all': (ctx) => embedAllMessages(ctx),
  'profile.draft': background('profile.draft', (ctx, p) => draftProfile(ctx, s(p.workspaceId))),
  'reliability.reconcile': (ctx) => reconcile(ctx),
  'ship.check_due': (ctx) => checkDueIssues(ctx),
  'ship.check': (ctx, p) => checkIssue(ctx, s(p.linkedIssueId)),
  'issues.comment_batch': (ctx) => commentNewReports(ctx),
  'item.create_issue': (ctx, p) => autoFileIssue(ctx, s(p.itemId)),
  'history.import': async (ctx, p) => {
    // The import reads with the model, so it waits for the trial; the dashboard offers it again then.
    if (!(await isLive(ctx, s(p.workspaceId)))) return;
    return importHistory(ctx, s(p.workspaceId));
  },
  // Two days before a trial's first charge: a card and an email to the owner (core/billing.ts).
  'billing.trial_reminders': (ctx) => sendTrialReminders(ctx),
  'workspace.purge': async (ctx) => {
    // Old chat turns go too; a failure there mustn't hold up the workspaces.
    await purgeOldTeamChat(ctx).catch((err) => logger.warn({ err: String(err) }, 'team chat purge failed'));
    return purgeRemovedWorkspaces(ctx);
  },
  // A community was connected a while ago and setup still isn't finished: a card for the team (core/setup.ts).
  'setup.nudge': (ctx, p) => nudgeSetup(ctx, s(p.communityId)),
  // New accounts and stalled setups, emailed to whoever runs the server (core/operator.ts).
  'operator.digest': (ctx) => sendOperatorDigest(ctx),
  // Yesterday's exact numbers per workspace, for product analytics (core/analyticsRollup.ts).
  'analytics.rollup': (ctx) => analyticsRollup(ctx),
  // Telegram can't list a person's groups, so the dashboard reads each group's admins from here.
  'communities.refresh_admins': async (ctx) => {
    for (const c of await ctx.db.community.findMany({ where: { platform: { in: ['telegram', 'slack'] }, status: 'active' } })) {
      await refreshAdmins(ctx, c).catch((err) => logger.warn({ communityId: c.id, err: String(err) }, 'admin refresh failed'));
    }
  },
  // Slack's hook routes queue these so Slack gets its answer within 3 seconds (adapters/slack/events.ts).
  'slack.event': (ctx, p) => handleSlackEvent(ctx, p.body as SlackEventEnvelope),
  'slack.command': (ctx, p) => handleSlackCommand(ctx, p as unknown as SlackCommandPayload),
  'slack.action': (ctx, p) => handleSlackAction(ctx, p as unknown as SlackActionJob),
};

/**
 * Run once when a job has failed its last attempt, so what the member sees doesn't depend on the
 * model being reachable: a message is still routed, a question still reaches the team.
 */
export const exhausted: Record<string, JobHandler> = {
  'message.classify': (ctx, p) => classifyExhausted(ctx, s(p.messageId)),
  'message.answer': (ctx, p) => answerExhausted(ctx, s(p.messageId)),
  'feedback.match': messageJob((ctx, p) => handleFeedback(ctx, s(p.messageId), { offline: true })),
  'team.chat': (ctx, p) => teamChatExhausted(ctx, s(p.turnId)),
};

/** Repeatable jobs and their intervals. */
export const repeatables: { name: string; everyMs: number }[] = [
  { name: 'ship.check_due', everyMs: 60_000 },
  { name: 'reliability.reconcile', everyMs: 5 * 60_000 },
  { name: 'issues.comment_batch', everyMs: 24 * 3_600_000 },
  { name: 'workspace.purge', everyMs: 24 * 3_600_000 },
  { name: 'sources.resync_all', everyMs: 7 * 24 * 3_600_000 },
  { name: 'communities.refresh_admins', everyMs: 3_600_000 },
  { name: 'memory.review_due', everyMs: 3_600_000 },
  { name: 'releases.sync_all', everyMs: 30 * 60_000 },
  { name: 'analytics.rollup', everyMs: 24 * 3_600_000 },
  { name: 'messages.embed_all', everyMs: 10 * 60_000 },
  { name: 'billing.trial_reminders', everyMs: 3_600_000 },
  { name: 'operator.digest', everyMs: 24 * 3_600_000 },
];
