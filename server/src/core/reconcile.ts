import { logger } from '../config/logger';
import { finishAnswer } from './answer';
import type { Ctx } from './context';
import { quietRemark } from './feedback';

/** Work younger than this may still be in the queue; older than `HORIZON_MS` is history, not a reply anyone waits for. */
const SETTLE_MS = 15 * 60_000;
const HORIZON_MS = 6 * 3_600_000;

/**
 * Finishes what a crash left half done (`reliability.reconcile`, every 5 minutes): a message
 * stored but never classified, a classified message whose answer or filing job never ran, an
 * answer whose reply or card was never queued, and a queued post whose send job was lost. Every
 * step it repeats is idempotent, so running it while the work is merely slow does no harm; a
 * post that may already have reached the platform is never sent again (the outbox decides).
 */
export async function reconcile(ctx: Ctx): Promise<{ classify: number; route: number; answers: number; sends: number }> {
  const now = ctx.clock.now().getTime();
  const settled = new Date(now - SETTLE_MS);
  const horizon = new Date(now - HORIZON_MS);
  // One run's job ids differ from the next run's, so a job that failed for good can be tried again later.
  const run = Math.floor(now / (5 * 60_000));
  const counts = { classify: 0, route: 0, answers: 0, sends: 0 };

  const unclassified = await ctx.db.communityMessage.findMany({
    where: { classifiedAt: null, imported: false, deletedAt: null, postedAt: { gte: horizon, lt: settled } },
    select: { id: true },
    take: 200,
  });
  for (const m of unclassified) await ctx.queue.enqueue('message.classify', { messageId: m.id }, { jobId: `classify:${m.id}:reconcile${run}` });
  counts.classify = unclassified.length;

  // Classified community messages missing the answer decision or the filed report they should have.
  const recent = await ctx.db.$queryRaw<{ id: string; classification: string | null; isQuestion: boolean; mentionedBot: boolean; detailed: boolean; remark: boolean; canAnswer: boolean; answered: boolean; filed: boolean }[]>`
    SELECT m.id, m.classification, m."isQuestion", m."mentionedBot", m.detailed, m.remark,
           (m."mentionedBot" OR coalesce(w.settings->'answerChannelIds', '[]'::jsonb) ? m."channelId") AS "canAnswer",
           EXISTS (SELECT 1 FROM "Answer" a WHERE a."messageId" = m.id) AS answered,
           EXISTS (SELECT 1 FROM "FeedbackReport" r WHERE r."messageId" = m.id) AS filed
    FROM "CommunityMessage" m JOIN "Workspace" w ON w.id = m."workspaceId"
    WHERE m."classifiedAt" >= ${horizon} AND m."classifiedAt" < ${settled} AND NOT m.imported AND NOT m."isTeam" AND m."deletedAt" IS NULL
      AND m.classification IN ('question', 'bug', 'request', 'other', 'praise')
    LIMIT 500`;
  for (const m of recent) {
    const asks = m.classification === 'question' || m.isQuestion || m.mentionedBot;
    // A request goes through the answer step first, and is filed after it unless it turned out to exist (then it's a question).
    // An opinion to other members is kept without an answer, vague or not (quietRemark).
    const remark = quietRemark(m);
    const needsAnswer = !m.answered && ((m.classification === 'request' && !remark) || (asks && m.canAnswer));
    const needsFiling = !m.filed && (m.detailed || remark) && (m.classification === 'bug' || (m.classification === 'request' && (m.answered || remark)));
    if (needsAnswer) await ctx.queue.enqueue('message.answer', { messageId: m.id }, { jobId: `answer:${m.id}:reconcile${run}` });
    if (needsFiling) await ctx.queue.enqueue('feedback.match', { messageId: m.id }, { jobId: `feedback:${m.id}:reconcile${run}` });
    if (needsAnswer || needsFiling) counts.route++;
  }

  const unfinished = await ctx.db.answer.findMany({ where: { completedAt: null, createdAt: { gte: horizon, lt: new Date(now - 5 * 60_000) } }, take: 200 });
  for (const a of unfinished) {
    const m = await ctx.db.communityMessage.findUnique({ where: { id: a.messageId } });
    // One answer that keeps failing must not hold up the rest of the sweep.
    if (m) await finishAnswer(ctx, a, m).catch((err: unknown) => logger.warn({ answerId: a.id, err: String(err) }, 'reconcile could not finish an answer'));
  }
  counts.answers = unfinished.length;

  // A post never attempted: its send job was lost. One already attempted is the outbox's to retry or give up on.
  const unsent = await ctx.db.outboundMessage.findMany({ where: { status: 'pending', attempts: 0, createdAt: { gte: horizon, lt: settled } }, select: { id: true }, take: 200 });
  for (const o of unsent) await ctx.queue.enqueue('outbox.send', { outboundId: o.id }, { jobId: `outbox:${o.id}:reconcile${run}` });
  counts.sends = unsent.length;

  if (counts.classify + counts.route + counts.answers + counts.sends > 0) logger.warn(counts, 'reconcile finished stranded work');
  return counts;
}
