import { limits } from '../config/limits';
import { logger } from '../config/logger';
import type { PlatformMessage } from '../ports';
import { track } from './analytics';
import { withinImportBudget } from './budget';
import { createCard } from './cards';
import type { Community } from '../generated/prisma/client';
import { activeCommunities, botIn } from './community';
import type { Ctx } from './context';
import { matchFeedback, messageUrlOf, placeName, repliedTo } from './feedback';
import { classifiedFields, classifyText, onMessage } from './intake';
import { learn } from './memory';
import { getWorkspace, settingsOf, updateSettings } from './workspace';

/**
 * One-time import of the last 30 days. Never posts publicly, never
 * replies to old messages, and posts exactly one summary card (A3).
 */
export async function importHistory(ctx: Ctx, workspaceId: string): Promise<{ messages: number; feedback: number; questions: number; facts: number }> {
  const ws = await getWorkspace(ctx, workspaceId);
  const settings = settingsOf(ws);
  if (settings.historyImportedAt) return { messages: 0, feedback: 0, questions: 0, facts: 0 };
  const since = ctx.clock.now().getTime() - limits.historyDays * 86_400_000;
  // Telegram can't read history and Slack allows one page a minute outside its Marketplace; their communities start from when the bot was added.
  const collected: { community: Community; msg: PlatformMessage }[] = [];
  for (const community of await activeCommunities(ctx, ws.id)) {
    const platform = botIn(ctx, community);
    if (platform.capabilities.history !== 'remote') continue;
    const own = new Set((await platform.listChannels()).map((c) => c.id));
    const channels: string[] = [];
    for (const channelId of settings.readChannelIds.filter((id) => own.has(id))) {
      channels.push(channelId);
      for (const t of await platform.listActiveThreads(channelId)) channels.push(t.id);
    }
    for (const channelId of channels) {
      let before: string | undefined;
      while (collected.length < limits.historyMaxMessages) {
        const page = await platform.listHistory(channelId, { before, limit: 100 });
        if (!page.length) break;
        const recent = page.filter((m) => m.postedAt.getTime() >= since);
        // Bot messages are never imported, so they don't count toward the cap.
        collected.push(...recent.filter((m) => !m.authorIsBot).map((msg) => ({ community, msg })));
        if (recent.length < page.length || page.length < 100) break;
        before = page[page.length - 1].id;
      }
    }
  }
  const messages = collected
    .sort((a, b) => a.msg.postedAt.getTime() - b.msg.postedAt.getTime())
    .slice(-limits.historyMaxMessages);

  let feedback = 0;
  let questions = 0;
  let facts = 0;
  let stored = 0;
  for (const { community, msg } of messages) {
    if (!(await withinImportBudget(ctx, ws.id))) {
      logger.info({ workspaceId }, 'import allowance used up; stopping import');
      break;
    }
    const m = await onMessage(ctx, community, { ...msg, mentionsBot: false }, { imported: true });
    if (!m || m.classifiedAt) continue;
    stored++;
    const cls = await classifyText(ctx, ws.id, m.content, false, m.isTeam ? 'team' : 'community', { budget: 'import' });
    await ctx.db.communityMessage.update({ where: { id: m.id }, data: classifiedFields(ctx, cls) });
    if (m.isTeam) {
      if (cls.factCandidate) {
        // Learned with the time it was said, so a later message still wins over an older one.
        const res = await learn(ctx, { workspaceId: ws.id, kind: 'team_fact', teamText: m.content, memberQuestion: await repliedTo(ctx, m), place: await placeName(ctx, m.communityId, m.channelId, m.threadId), sourceAt: m.postedAt, sourceMessageUrl: await messageUrlOf(ctx, m), sourceMessageId: m.id, by: m.authorId, budget: 'import' });
        facts += res.cards.filter((c) => c.action === 'added' || c.action === 'replaced').length;
      }
      continue;
    }
    if (cls.type === 'bug' || cls.type === 'request') {
      const out = await matchFeedback(ctx, m.id);
      if (out.action === 'created') feedback++;
    } else if (cls.type === 'question') {
      questions++;
    }
  }

  await updateSettings(ctx, ws.id, { historyImportedAt: ctx.clock.now().toISOString() });
  const toCheck = await ctx.db.memory.count({ where: { workspaceId: ws.id, status: 'active', OR: [{ needsReview: true }, { disputed: true }] } });
  const checks = toCheck ? ` ${toCheck} things the team said need a quick check.` : '';
  await createCard(ctx, ws.id, 'import_summary', ws.id, {
    title: `Imported the last ${limits.historyDays} days`,
    description: `Read ${stored} messages: ${feedback} feedback items, ${questions} questions, ${facts} product facts learned from the team.${checks} Nothing was posted in your community. Review them in the dashboard inbox.`,
    fields: [],
  }, []);
  track(ctx, 'history_import_completed', { workspaceId: ws.id, props: { messages: stored } });
  return { messages: stored, feedback, questions, facts };
}
