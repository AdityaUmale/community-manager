import { dayKey } from '../adapters/llm/usage';
import type { Ctx } from './context';
import { createCard, DISMISS } from './cards';
import { getWorkspace, settingsOf, updateSettings } from './workspace';

/** Daily spend excluding the one-time import allowance (rule 5, D25). */
export async function spentToday(ctx: Ctx, workspaceId: string): Promise<number> {
  const rows = await ctx.db.llmUsage.aggregate({
    where: { workspaceId, day: dayKey(ctx.clock.now()), NOT: { route: { startsWith: 'import.' } } },
    _sum: { costUsd: true },
  });
  return rows._sum.costUsd ?? 0;
}

export async function importSpent(ctx: Ctx, workspaceId: string): Promise<number> {
  const rows = await ctx.db.llmUsage.aggregate({ where: { workspaceId, route: { startsWith: 'import.' } }, _sum: { costUsd: true } });
  return rows._sum.costUsd ?? 0;
}

/** Share of the daily cap background work (learning, profile drafts, doc reconciliation) may use; the rest is kept for live help. */
export const BACKGROUND_SHARE = 0.8;

/**
 * True when the workspace may spend more today. There is no daily limit unless the workspace has
 * one (`dailyBudgetUsd`; none by default until pricing is decided). When a limit is hit the bot
 * goes quiet for that workspace and posts one notice card per day. Background work stops earlier,
 * at `BACKGROUND_SHARE` of the limit, so it can't use up what classifying and answering members need.
 */
export async function withinDailyBudget(ctx: Ctx, workspaceId: string, use: 'live' | 'background' = 'live'): Promise<boolean> {
  const ws = await getWorkspace(ctx, workspaceId);
  const settings = settingsOf(ws);
  if (settings.dailyBudgetUsd === null) return true;
  const spent = await spentToday(ctx, workspaceId);
  if (use === 'background') return spent < settings.dailyBudgetUsd * BACKGROUND_SHARE;
  if (spent < settings.dailyBudgetUsd) return true;
  const day = dayKey(ctx.clock.now());
  if (settings.budgetNoticeDay !== day) {
    await updateSettings(ctx, workspaceId, { budgetNoticeDay: day });
    await createCard(ctx, workspaceId, 'budget_notice', `${workspaceId}:${day}`, {
      title: 'Daily AI budget reached',
      description: `Spent $${spent.toFixed(2)} of $${settings.dailyBudgetUsd.toFixed(2)} today. The bot stops answering and classifying until tomorrow (UTC). To raise the limit, email aditya.umale17@gmail.com.`,
      fields: [],
    }, DISMISS);
  }
  return false;
}

export async function withinImportBudget(ctx: Ctx, workspaceId: string): Promise<boolean> {
  const ws = await getWorkspace(ctx, workspaceId);
  return (await importSpent(ctx, workspaceId)) < settingsOf(ws).importBudgetUsd;
}

/**
 * Background work over its share of today's budget waits for tomorrow (UTC) instead of being
 * dropped: the job is queued again for just after midnight. True when it was deferred.
 */
export async function deferredForBudget(ctx: Ctx, workspaceId: string, job: string, payload: Record<string, unknown>, jobId: string): Promise<boolean> {
  if (await withinDailyBudget(ctx, workspaceId, 'background')) return false;
  const now = ctx.clock.now();
  const tomorrow = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5);
  await ctx.queue.enqueue(job, payload, { delayMs: tomorrow - now.getTime(), jobId: `${jobId}:after:${dayKey(new Date(tomorrow))}` });
  return true;
}
