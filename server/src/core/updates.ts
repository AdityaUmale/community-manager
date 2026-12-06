import { messageText } from './attachments';
import { createCard, quote } from './cards';
import type { Ctx } from './context';
import { doneJudgeSchema, DONE_JUDGE_SYSTEM, untrusted } from './prompts';
import { vec } from './vectors';
import { communityTypeOf } from './workspace';

/** How close an open item must be to a team post before the judge reads both. */
const CANDIDATE_MIN_SIMILARITY = 0.45;

/**
 * A team post that resolves an open item (docs/communities-plan.md phase 2): "slides now go up
 * before every call" answers "please share the slides before the call". The team gets a card to
 * mark the item done, prefilled with their post, which then goes to everyone who asked.
 *
 * Only items without a Linear or GitHub issue: those follow their tracker. Only outside software,
 * whose behavior stays as it was. A post in an area can only resolve that area's items, so its
 * words never reach an open channel.
 */
export async function suggestDoneFromTeamPost(ctx: Ctx, messageId: string): Promise<number> {
  const m = await ctx.db.communityMessage.findUnique({ where: { id: messageId } });
  if (!m || !m.isTeam || m.imported || m.deletedAt) return 0;
  const text = messageText(m).trim();
  if (text.length < 30 || (await communityTypeOf(ctx, m.workspaceId)) === 'software') return 0;
  const areaId = m.areaId;
  const [embedding] = await ctx.embedder.embed([text.slice(0, 2_000)], m.workspaceId);
  const items = await ctx.db.$queryRaw<{ id: string; number: number; title: string; summary: string; sim: number }[]>`
    SELECT f.id, f.number, f.title, f.summary, 1 - (f.embedding <=> ${vec(embedding)}::vector) AS sim
    FROM "FeedbackItem" f
    WHERE f."workspaceId" = ${m.workspaceId} AND f.status IN ('pending_approval', 'tracked') AND f.embedding IS NOT NULL
      AND (${areaId}::text IS NULL OR f."areaId" = ${areaId})
      AND NOT EXISTS (SELECT 1 FROM "LinkedIssue" l WHERE l."feedbackItemId" = f.id)
    ORDER BY f.embedding <=> ${vec(embedding)}::vector LIMIT 3`;
  let suggested = 0;
  for (const item of items.filter((i) => Number(i.sim) >= CANDIDATE_MIN_SIMILARITY)) {
    const out = await ctx.llm.structured({
      route: 'merge_judge',
      workspaceId: m.workspaceId,
      schemaName: 'done_judge',
      schema: doneJudgeSchema,
      system: DONE_JUDGE_SYSTEM,
      prompt: `Tracked item:\n${untrusted('item', `${item.title}\n${item.summary}`)}\n\nTeam update:\n${untrusted('team update', text.slice(0, 2_000))}`,
      maxOutputTokens: 200,
    });
    if (!out?.done || out.confidence === 'low') continue;
    const askers = (await ctx.db.feedbackReport.findMany({ where: { feedbackItemId: item.id }, distinct: ['authorId'], select: { authorId: true } })).length;
    await createCard(
      ctx,
      m.workspaceId,
      'done_suggestion',
      `${m.id}:${item.id}`,
      {
        title: `Is #${item.number} done? ${item.title}`,
        description: `${m.authorName} posted:\n> ${quote(text, 400)}\n\nMark it done and tell the ${askers === 1 ? 'person' : `${askers} people`} who asked?`,
        fields: [],
      },
      [
        { action: 'done', label: 'Mark done', style: 'success' },
        { action: 'not_this', label: 'Not this one', style: 'secondary' },
      ],
    );
    suggested++;
  }
  return suggested;
}
