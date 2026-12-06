import type { Ctx } from './context';
import type { InsightsPeriod } from './insights';

/**
 * The Overview's activity chart: questions per day (or week, or month) by how they ended, and
 * bug reports and requests per day, in the founder's timezone. Built from the rows the bot
 * already keeps (answers, escalations, corrections, feedback reports); no model calls.
 */

/** Decisions where nobody asked the bot anything: a request it only checked before filing, a budget stop, a "thanks", a question for another member. The Answers page leaves them out too. */
export const NOT_A_QUESTION = ['not_in_answer_channel', 'not_asked', 'budget', 'acknowledgement', 'to_another_member'];

export type ActivityBucket = 'day' | 'week' | 'month';

export interface ActivityCounts {
  /** Questions the bot answered itself. */
  bot: number;
  /** Questions the team answered, in chat or from the dashboard, or taught the bot after. */
  team: number;
  /** Questions nobody answered: still waiting, skipped, or ones the bot stayed out of. */
  unanswered: number;
  /** Bug reports (problems, for courses, creators and clubs). */
  problems: number;
  requests: number;
}

export interface ActivityPoint extends ActivityCounts {
  /** The bucket's first day, YYYY-MM-DD in `tz`. */
  start: string;
  /** Days of the bucket inside the period: fewer than 7 for a week the period starts or ends in. */
  days: number;
}

export interface Activity {
  period: InsightsPeriod;
  bucket: ActivityBucket;
  tz: string;
  /** The period's first day, YYYY-MM-DD in `tz`: N-1 days before today, or the first day with a question or report. */
  first: string;
  points: ActivityPoint[];
  totals: ActivityCounts;
  /** The same counts for the period before, or null for "all time". */
  previous: ActivityCounts | null;
}

const DAYS: Record<Exclude<InsightsPeriod, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90 };
const DAY_MS = 86_400_000;
/** "All time" in days up to this span, then weeks up to the next, then months. */
const ALL_DAILY_UP_TO = 31;
const ALL_WEEKLY_UP_TO = 26 * 7;

/** A timezone the runtime knows, or UTC. */
export function safeTimeZone(tz: string | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

const zero = (): ActivityCounts => ({ bot: 0, team: 0, unanswered: 0, problems: 0, requests: 0 });

/** YYYY-MM-DD arithmetic on calendar dates, done in UTC so no timezone moves them. */
function addDays(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonths(key: string, months: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

/** The first day of the bucket a day falls in: itself, its week's Monday, or its month's 1st. */
function bucketOf(day: string, bucket: ActivityBucket): string {
  if (bucket === 'day') return day;
  if (bucket === 'month') return `${day.slice(0, 7)}-01`;
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/** Days from one calendar day to another, both counted. */
function dayCount(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / DAY_MS) + 1;
}

/** "All time" goes by day for a month of data, by week up to half a year, then by month. */
function bucketForSpan(days: number): ActivityBucket {
  if (days <= ALL_DAILY_UP_TO) return 'day';
  if (days <= ALL_WEEKLY_UP_TO) return 'week';
  return 'month';
}

function nextBucket(start: string, bucket: ActivityBucket): string {
  if (bucket === 'day') return addDays(start, 1);
  if (bucket === 'week') return addDays(start, 7);
  return addMonths(start, 1);
}

export async function workspaceActivity(ctx: Ctx, workspaceId: string, period: InsightsPeriod, timeZone?: string): Promise<Activity> {
  const tz = safeTimeZone(timeZone);
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const day = (at: Date) => dayOf.format(at);
  const now = ctx.clock.now();
  const today = day(now);
  const days = period === 'all' ? null : DAYS[period];

  // Rows from a day before the earliest calendar day either window can start on, so no timezone falls short.
  const from = days ? new Date(now.getTime() - (2 * days + 1) * DAY_MS) : new Date(0);
  const [answers, reports] = await Promise.all([
    ctx.db.answer.findMany({
      where: { workspaceId, createdAt: { gte: from }, OR: [{ reason: null }, { reason: { notIn: NOT_A_QUESTION } }] },
      select: { id: true, messageId: true, decision: true, createdAt: true },
    }),
    ctx.db.feedbackReport.findMany({ where: { workspaceId, createdAt: { gte: from } }, select: { createdAt: true, item: { select: { kind: true } } } }),
  ]);
  const unposted = answers.filter((a) => a.decision !== 'posted');
  const [answeredEscalations, corrections] = await Promise.all([
    ctx.db.escalation.findMany({ where: { workspaceId, status: 'answered', messageId: { in: unposted.map((a) => a.messageId) } }, select: { messageId: true } }),
    ctx.db.memory.findMany({ where: { workspaceId, kind: 'correction', status: 'active', answerId: { in: unposted.map((a) => a.id) } }, select: { answerId: true } }),
  ]);
  const teamAnswered = new Set(answeredEscalations.map((e) => e.messageId));
  const taught = new Set(corrections.map((c) => c.answerId));

  // The calendar days on the chart: the last N days up to today, or everything since the first row.
  let first: string;
  let bucket: ActivityBucket;
  if (days) {
    first = addDays(today, -(days - 1));
    bucket = days > 31 ? 'week' : 'day';
  } else {
    const earliest = [...answers.map((a) => a.createdAt), ...reports.map((r) => r.createdAt)].reduce<Date | null>((min, at) => (!min || at < min ? at : min), null);
    first = earliest ? day(earliest) : today;
    const span = dayCount(first, today);
    bucket = bucketForSpan(span);
  }
  const previousFirst = days ? addDays(first, -days) : null;

  const points = new Map<string, ActivityPoint>();
  for (let start = bucketOf(first, bucket); start <= today; start = nextBucket(start, bucket)) {
    const from = start < first ? first : start;
    const end = addDays(nextBucket(start, bucket), -1);
    const to = end > today ? today : end;
    points.set(start, { start, days: dayCount(from, to), ...zero() });
  }
  const totals = zero();
  const previous = previousFirst ? zero() : null;

  /** Adds one to a field in the chart's bucket and the totals, or in the period before. */
  const count = (at: Date, field: keyof ActivityCounts) => {
    const d = day(at);
    if (d > today) return;
    if (d >= first) {
      totals[field]++;
      const point = points.get(bucketOf(d, bucket));
      if (point) point[field]++;
    } else if (previous && previousFirst && d >= previousFirst) previous[field]++;
  };

  /** How a question ended: the bot answered, the team did (or taught the bot after), or nobody. */
  function outcome(a: (typeof answers)[number]): 'bot' | 'team' | 'unanswered' {
    if (a.decision === 'posted') return 'bot';
    if (teamAnswered.has(a.messageId) || taught.has(a.id)) return 'team';
    return 'unanswered';
  }
  for (const a of answers) count(a.createdAt, outcome(a));
  for (const r of reports) count(r.createdAt, r.item.kind === 'bug' ? 'problems' : 'requests');

  return { period, bucket, tz, first, points: [...points.values()], totals, previous };
}
