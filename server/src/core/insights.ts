import { limits } from '../config/limits';
import type { Ctx } from './context';
import { messageText } from './attachments';
import { cosine, vec } from './vectors';

/**
 * The Overview's insights for a period: what to act on, and what people ask about. Built from
 * what the bot already stores, with no model calls. Questions are grouped into topics by their
 * embeddings (`CommunityMessage.questionEmbedding`, filled by the insights.embed job), and a
 * topic's name is the question that best stands for it.
 */

export type InsightsPeriod = '7d' | '30d' | '90d' | 'all';
export const INSIGHTS_PERIODS: InsightsPeriod[] = ['7d', '30d', '90d', 'all'];
const PERIOD_DAYS: Record<Exclude<InsightsPeriod, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90 };
const DAY_MS = 86_400_000;

/** A question the team hasn't had to answer for 24 hours is overdue. */
const WAITING_AFTER_MS = DAY_MS;
/** How many of each list the Overview shows. */
const TOP = 5;
/** The two ranked lists (topics, most reported) go longer: the card shows a few, "View all" the rest. */
const RANKED = 30;
/** The newest questions grouped per period; older ones in a long period still count toward its totals. */
const MAX_GROUPED = 1_500;
/** Questions embedded per job run. */
const EMBED_BATCH = 200;

export interface TopicRow {
  /** The question that best stands for the topic, in the asker's words. */
  example: string;
  /** Questions in the period. */
  count: number;
  /** Questions in the period before, or null for "all time". */
  previous: number | null;
  /** The newest question in the topic that has an answer row, for a link to it on the Answers page. */
  answerId: string | null;
  communityIds: string[];
}

export interface Insights {
  period: InsightsPeriod;
  /** Start of the period, or null for all time. */
  since: string | null;
  actions: {
    /** Questions the bot couldn't answer and nobody has taught it yet, grouped by topic. */
    docGaps: TopicRow[];
    /** Posted answers voted down, not corrected yet. */
    downvoted: { answerId: string; question: string; thumbsDown: number; communityId: string | null }[];
    /** Bug reports and requests by how many different people reported them in the period. */
    mostReported: { itemId: string; number: number; title: string; kind: 'bug' | 'request'; people: number; status: string; communityIds: string[] }[];
    /** Shipped items whose reporters were never told: no reply posted, none waiting. */
    shippedUntold: { itemId: string; number: number; title: string; people: number }[];
    /** Questions passed to the team more than a day ago and still open (whatever the period). */
    waiting: { count: number; oldestAt: string | null };
  };
  topics: TopicRow[];
  /** Questions not grouped yet: they're being embedded now. */
  topicsPending: number;
  /** Members' questions in the period, and reporters summed over items (a person counts once per item): what a row's share is of. */
  totals: { questions: number; reports: number };
}

interface QuestionRow {
  id: string;
  communityId: string;
  postedAt: Date;
  text: string;
  embedding: number[] | null;
}

function windowOf(ctx: Ctx, period: InsightsPeriod): { since: Date | null; before: Date | null } {
  if (period === 'all') return { since: null, before: null };
  const now = ctx.clock.now().getTime();
  const days = PERIOD_DAYS[period];
  return { since: new Date(now - days * DAY_MS), before: new Date(now - 2 * days * DAY_MS) };
}

/** Members' questions (not the team's, not deleted), newest first, with their embeddings when they have one. */
async function questionsSince(ctx: Ctx, workspaceId: string, since: Date | null, limit: number): Promise<QuestionRow[]> {
  const after = since ?? new Date(0);
  const rows = await ctx.db.$queryRaw<{ id: string; communityId: string; postedAt: Date; content: string; questions: unknown; embedding: string | null }[]>`
    SELECT id, "communityId", "postedAt", content, questions, "questionEmbedding"::text AS embedding
    FROM "CommunityMessage"
    WHERE "workspaceId" = ${workspaceId} AND "isTeam" = false AND "deletedAt" IS NULL
      AND (classification = 'question' OR "isQuestion" = true) AND "postedAt" >= ${after}
    ORDER BY "postedAt" DESC LIMIT ${limit}`;
  return rows.map((r) => ({ id: r.id, communityId: r.communityId, postedAt: r.postedAt, text: questionText(r.questions, r.content), embedding: r.embedding ? (JSON.parse(r.embedding) as number[]) : null }));
}

/** The question as classification split it out, or the message itself. */
function questionText(questions: unknown, content: string): string {
  const first = Array.isArray(questions) ? questions.find((q): q is string => typeof q === 'string' && q.trim() !== '') : undefined;
  return (first ?? content).replace(/\s+/g, ' ').trim().slice(0, 300);
}

interface Group {
  members: QuestionRow[];
  centroid: number[];
}

/**
 * Greedy grouping: each question joins the closest topic within `limits.topicSimilarity`, or
 * starts one. Oldest first, so a topic's first question anchors it and later ones don't drift it.
 * A question not embedded yet stands alone until it is.
 */
export function groupQuestions(rows: QuestionRow[]): Group[] {
  const groups: Group[] = [];
  for (const q of [...rows].sort((a, b) => a.postedAt.getTime() - b.postedAt.getTime())) {
    if (!q.embedding) {
      groups.push({ members: [q], centroid: [] });
      continue;
    }
    let best: Group | null = null;
    let bestScore: number = limits.topicSimilarity;
    for (const g of groups) {
      if (!g.centroid.length) continue;
      const score = cosine(q.embedding, g.centroid);
      if (score >= bestScore) {
        best = g;
        bestScore = score;
      }
    }
    if (!best) {
      groups.push({ members: [q], centroid: [...q.embedding] });
      continue;
    }
    const n = best.members.length;
    best.centroid = best.centroid.map((x, i) => (x * n + q.embedding![i]) / (n + 1));
    best.members.push(q);
  }
  return groups;
}

/** The member closest to the topic's middle. */
function representative(g: Group): QuestionRow {
  if (g.members.length === 1 || !g.centroid.length) return g.members[0];
  return g.members.reduce((best, q) => (cosine(q.embedding!, g.centroid) > cosine(best.embedding!, g.centroid) ? q : best));
}

export async function workspaceInsights(ctx: Ctx, workspaceId: string, period: InsightsPeriod): Promise<Insights> {
  const { since, before } = windowOf(ctx, period);
  const now = ctx.clock.now();
  const inPeriod = (at: Date) => !since || at >= since;

  // Topics compare the period with the one before, so both are grouped together.
  const questions = await questionsSince(ctx, workspaceId, before ?? since, MAX_GROUPED * (before ? 2 : 1));
  const current = questions.filter((q) => inPeriod(q.postedAt));
  const answers = await ctx.db.answer.findMany({
    where: { workspaceId, messageId: { in: current.map((q) => q.id) } },
    select: { id: true, messageId: true, decision: true, thumbsDown: true, createdAt: true },
  });
  const answerOf = new Map(answers.map((a) => [a.messageId, a]));
  const [escalations, corrections] = await Promise.all([
    ctx.db.escalation.findMany({ where: { workspaceId, messageId: { in: answers.map((a) => a.messageId) } }, select: { messageId: true, status: true } }),
    ctx.db.memory.findMany({ where: { workspaceId, kind: 'correction', status: 'active', answerId: { in: answers.map((a) => a.id) } }, select: { answerId: true } }),
  ]);
  const escalationOf = new Map(escalations.map((e) => [e.messageId, e.status]));
  const taught = new Set(corrections.map((c) => c.answerId));

  // A doc gap: the bot didn't answer (it asked the team, or stayed quiet), and the team hasn't answered or taught it since.
  const isGap = (q: QuestionRow) => {
    const a = answerOf.get(q.id);
    return Boolean(a && a.decision !== 'posted' && escalationOf.get(q.id) !== 'answered' && !taught.has(a.id));
  };

  const topicRow = (g: Group, countIn: (q: QuestionRow) => boolean): TopicRow => {
    const inside = g.members.filter(countIn);
    const linked = [...inside].reverse().find((q) => answerOf.has(q.id));
    return {
      example: representative({ members: inside, centroid: g.centroid }).text,
      count: inside.length,
      previous: before ? g.members.filter((q) => !inPeriod(q.postedAt)).length : null,
      answerId: linked ? answerOf.get(linked.id)!.id : null,
      communityIds: [...new Set(inside.map((q) => q.communityId))],
    };
  };
  const byCount = (a: TopicRow, b: TopicRow) => b.count - a.count || (b.count - (b.previous ?? 0)) - (a.count - (a.previous ?? 0));

  const groups = groupQuestions(questions);
  const topics = groups
    .filter((g) => g.members.some((q) => inPeriod(q.postedAt)))
    .map((g) => topicRow(g, (q) => inPeriod(q.postedAt)))
    // A topic is a question asked more than once; one-offs aren't a pattern.
    .filter((t) => t.count > 1 || (t.previous ?? 0) > 0)
    .sort(byCount)
    .slice(0, RANKED);
  const docGaps = groupQuestions(current.filter(isGap))
    .map((g) => topicRow(g, () => true))
    .map((t) => ({ ...t, previous: null }))
    .sort(byCount)
    .slice(0, TOP);

  const downvotedRows = await ctx.db.answer.findMany({
    where: { workspaceId, decision: 'posted', thumbsDown: { gt: 0 }, ...(since ? { createdAt: { gte: since } } : {}) },
    orderBy: [{ thumbsDown: 'desc' }, { createdAt: 'desc' }],
    take: 50,
  });
  const fixed = new Set(
    (await ctx.db.memory.findMany({ where: { workspaceId, kind: 'correction', status: 'active', answerId: { in: downvotedRows.map((a) => a.id) } }, select: { answerId: true } })).map((m) => m.answerId),
  );
  const downvotedOpen = downvotedRows.filter((a) => !fixed.has(a.id)).slice(0, TOP);
  const downvotedMessages = await ctx.db.communityMessage.findMany({ where: { workspaceId, id: { in: downvotedOpen.map((a) => a.messageId) } } });
  const downvoted = downvotedOpen.map((a) => {
    const m = downvotedMessages.find((x) => x.id === a.messageId);
    return { answerId: a.id, question: m ? messageText(m).replace(/\s+/g, ' ').slice(0, 300) : '(question unavailable)', thumbsDown: a.thumbsDown, communityId: m?.communityId ?? null };
  });

  // Reports in the period, counted by distinct people per item.
  const reports = await ctx.db.feedbackReport.findMany({
    where: { workspaceId, ...(since ? { createdAt: { gte: since } } : {}) },
    select: { feedbackItemId: true, authorId: true, communityId: true },
  });
  const people = new Map<string, Set<string>>();
  const places = new Map<string, Set<string>>();
  for (const r of reports) {
    people.set(r.feedbackItemId, (people.get(r.feedbackItemId) ?? new Set()).add(`${r.communityId}:${r.authorId}`));
    places.set(r.feedbackItemId, (places.get(r.feedbackItemId) ?? new Set()).add(r.communityId));
  }
  const topItemIds = [...people.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, RANKED).map(([id]) => id);
  const topItems = await ctx.db.feedbackItem.findMany({ where: { workspaceId, id: { in: topItemIds } } });
  const mostReported = topItemIds.flatMap((id) => {
    const item = topItems.find((i) => i.id === id);
    return item ? [{ itemId: id, number: item.number, title: item.title, kind: item.kind, people: people.get(id)!.size, status: item.status, communityIds: [...(places.get(id) ?? [])] }] : [];
  });

  // Shipped, with reporters, and no "it shipped" reply posted or on its way.
  const shipped = await ctx.db.feedbackItem.findMany({
    where: { workspaceId, status: 'shipped', reporterCount: { gt: 0 }, ...(since ? { updatedAt: { gte: since } } : {}) },
    orderBy: { updatedAt: 'desc' },
    take: 50,
  });
  const notices = await ctx.db.shippedNotice.findMany({ where: { workspaceId, feedbackItemId: { in: shipped.map((i) => i.id) } }, select: { feedbackItemId: true, status: true } });
  const told = new Set(notices.filter((n) => n.status !== 'skipped').map((n) => n.feedbackItemId));
  const shippedUntold = shipped
    .filter((i) => !told.has(i.id))
    .slice(0, TOP)
    .map((i) => ({ itemId: i.id, number: i.number, title: i.title, people: i.reporterCount }));

  const overdue = { workspaceId, status: 'open', createdAt: { lt: new Date(now.getTime() - WAITING_AFTER_MS) } };
  const [waitingCount, oldest] = await Promise.all([
    ctx.db.escalation.count({ where: overdue }),
    ctx.db.escalation.findFirst({ where: overdue, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
  ]);

  return {
    period,
    since: since?.toISOString() ?? null,
    actions: { docGaps, downvoted, mostReported, shippedUntold, waiting: { count: waitingCount, oldestAt: oldest?.createdAt.toISOString() ?? null } },
    topics,
    topicsPending: questions.filter((q) => !q.embedding).length,
    totals: {
      questions: await ctx.db.communityMessage.count({ where: { workspaceId, isTeam: false, deletedAt: null, OR: [{ classification: 'question' }, { isQuestion: true }], ...(since ? { postedAt: { gte: since } } : {}) } }),
      reports: [...people.values()].reduce((n, who) => n + who.size, 0),
    },
  };
}

/**
 * Embeds members' questions that have no embedding yet, newest first, a batch per run. Queued when
 * the Overview finds some missing; it queues itself again while more are left.
 */
export async function embedQuestions(ctx: Ctx, workspaceId: string): Promise<number> {
  const missing = await ctx.db.$queryRaw<{ id: string; content: string; questions: unknown }[]>`
    SELECT id, content, questions FROM "CommunityMessage"
    WHERE "workspaceId" = ${workspaceId} AND "isTeam" = false AND "deletedAt" IS NULL
      AND (classification = 'question' OR "isQuestion" = true) AND "questionEmbedding" IS NULL
    ORDER BY "postedAt" DESC LIMIT ${EMBED_BATCH}`;
  if (!missing.length) return 0;
  const vectors = await ctx.embedder.embed(missing.map((m) => questionText(m.questions, m.content)), workspaceId);
  for (const [i, m] of missing.entries()) {
    await ctx.db.$executeRaw`UPDATE "CommunityMessage" SET "questionEmbedding" = ${vec(vectors[i])}::vector WHERE id = ${m.id} AND "workspaceId" = ${workspaceId}`;
  }
  if (missing.length === EMBED_BATCH) await ctx.queue.enqueue('insights.embed', { workspaceId }, { jobId: `insights-embed:${workspaceId}:${ctx.clock.now().getTime()}` });
  return missing.length;
}
