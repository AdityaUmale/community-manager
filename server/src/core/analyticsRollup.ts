import type { Workspace } from '../generated/prisma/client';
import type { AnalyticsValue } from '../ports';
import { track } from './analytics';
import type { Ctx } from './context';
import { audit, settingsOf } from './workspace';

const DAY_MS = 86_400_000;
const SETUP_DONE = 'analytics.setup_completed';
const ACTIVATED = 'analytics.activated';

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const secondsSince = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));

/**
 * Once a day, per active workspace: yesterday's exact counts from the database as one event, the
 * workspace's properties, and the two milestones (set up, first value). Live events can be lost in
 * a crash; these numbers can't, so dashboards that need exact totals read this event.
 */
export async function analyticsRollup(ctx: Ctx): Promise<number> {
  const end = new Date(`${dayOf(ctx.clock.now())}T00:00:00.000Z`);
  const start = new Date(end.getTime() - DAY_MS);
  const workspaces = await ctx.db.workspace.findMany({ where: { status: 'active' } });
  for (const ws of workspaces) await rollupWorkspace(ctx, ws, start, end);
  return workspaces.length;
}

async function rollupWorkspace(ctx: Ctx, ws: Workspace, start: Date, end: Date): Promise<void> {
  const workspaceId = ws.id;
  const during = { gte: start, lt: end };
  const live = { workspaceId, imported: false, isTeam: false, postedAt: during };
  const sent = (purpose: string) => ctx.db.outboundMessage.count({ where: { workspaceId, purpose, status: 'sent', sentAt: during } });
  const [messages, questions, decided, delivered, opened, open, issues, shipped, thumbs, corrections, spend] = await Promise.all([
    ctx.db.communityMessage.count({ where: live }),
    ctx.db.communityMessage.count({ where: { ...live, isQuestion: true } }),
    ctx.db.answer.count({ where: { workspaceId, createdAt: during } }),
    sent('answer'),
    ctx.db.escalation.count({ where: { workspaceId, createdAt: during } }),
    ctx.db.escalation.count({ where: { workspaceId, status: 'open' } }),
    ctx.db.linkedIssue.count({ where: { workspaceId, createdAt: during } }),
    sent('shipped'),
    // Reactions are counters on the answer: these are the thumbs on that day's answers as of this run. Later ones aren't added.
    ctx.db.answer.aggregate({ where: { workspaceId, createdAt: during }, _sum: { thumbsUp: true, thumbsDown: true } }),
    ctx.db.memory.count({ where: { workspaceId, kind: 'correction', createdAt: during } }),
    ctx.db.llmUsage.aggregate({ where: { workspaceId, day: dayOf(start) }, _sum: { costUsd: true }, _count: true }),
  ]);
  track(ctx, 'workspace_daily_stats', {
    workspaceId,
    key: `${workspaceId}:${dayOf(start)}`,
    // Stamped inside the day it describes, so it charts on that day.
    at: new Date(end.getTime() - 1000),
    props: {
      day: dayOf(start),
      messages,
      questions,
      answers_decided: decided,
      answers_delivered: delivered,
      escalations_opened: opened,
      escalations_open: open,
      issues_created: issues,
      shipped_notices_delivered: shipped,
      thumbs_up: thumbs._sum.thumbsUp ?? 0,
      thumbs_down: thumbs._sum.thumbsDown ?? 0,
      corrections,
      ai_cost_usd: Number((spend._sum.costUsd ?? 0).toFixed(4)),
      ai_calls: spend._count,
    },
  });

  const settings = settingsOf(ws);
  const [communities, teamSize, sources, readySources, trackers] = await Promise.all([
    ctx.db.community.findMany({ where: { workspaceId, status: 'active' }, select: { platform: true } }),
    ctx.db.workspaceMember.count({ where: { workspaceId } }),
    ctx.db.source.count({ where: { workspaceId } }),
    ctx.db.source.count({ where: { workspaceId, status: 'ready' } }),
    ctx.db.trackerConnection.count({ where: { workspaceId } }),
  ]);
  const setupReady = communities.length > 0 && settings.readChannelIds.length > 0 && readySources > 0;
  const properties: Record<string, AnalyticsValue> = {
    community_type: settings.communityType,
    platforms: [...new Set(communities.map((c) => c.platform))].sort(),
    communities: communities.length,
    team_size: teamSize,
    sources,
    tracker_connected: trackers > 0,
    setup_ready: setupReady,
    created_at: ws.createdAt.toISOString(),
  };
  ctx.analytics.groupProperties(workspaceId, properties);

  // Milestones fire once: a marker in the audit log says a workspace has passed one.
  const passed = new Set((await ctx.db.auditEvent.findMany({ where: { workspaceId, action: { in: [SETUP_DONE, ACTIVATED] } }, select: { action: true } })).map((a) => a.action));
  if (setupReady && !passed.has(SETUP_DONE)) {
    await audit(ctx, workspaceId, 'system', SETUP_DONE);
    // Noticed up to a day after it happened, so the event carries no time-to-setup.
    track(ctx, 'workspace_setup_completed', { workspaceId, key: workspaceId, props: { community_type: settings.communityType } });
  }
  if (!passed.has(ACTIVATED)) {
    const first = await firstValue(ctx, workspaceId);
    if (first) {
      await audit(ctx, workspaceId, 'system', ACTIVATED);
      track(ctx, 'workspace_activated', { workspaceId, key: workspaceId, at: first.at, props: { first_value: first.kind, seconds_since_created: secondsSince(ws.createdAt, first.at) } });
    }
  }
}

/** The first thing the workspace got out of the product: a delivered answer, a filed issue or a delivered "it shipped" reply. */
async function firstValue(ctx: Ctx, workspaceId: string): Promise<{ kind: string; at: Date } | null> {
  const firstSent = (purpose: string) => ctx.db.outboundMessage.findFirst({ where: { workspaceId, purpose, status: 'sent', sentAt: { not: null } }, orderBy: { sentAt: 'asc' }, select: { sentAt: true } });
  const [answer, issue, shipped] = await Promise.all([firstSent('answer'), ctx.db.linkedIssue.findFirst({ where: { workspaceId }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }), firstSent('shipped')]);
  const found = [
    { kind: 'answer', at: answer?.sentAt },
    { kind: 'issue', at: issue?.createdAt },
    { kind: 'shipped_notice', at: shipped?.sentAt },
  ].filter((v): v is { kind: string; at: Date } => v.at instanceof Date);
  return found.sort((a, b) => a.at.getTime() - b.at.getTime())[0] ?? null;
}
