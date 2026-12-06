import { z } from 'zod';
import { logger } from '../config/logger';
import type { Ctx } from './context';
import type { InsightsPeriod } from './insights';
import { untrusted, UNTRUSTED_RULE } from './prompts';
import { vec } from './vectors';

/**
 * Searching what members said, for the team's chat (core/teamChat.ts): everything about one subject
 * (bug reports, requests and plain messages, by meaning and by words), and one member's activity.
 * Read-only, and every query is scoped to the workspace.
 */

const DAY_MS = 86_400_000;
export const PERIOD_DAYS: Record<Exclude<InsightsPeriod, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90 };
/** An item's status in words a teammate would use. */
export const STATUS_WORDS: Record<string, string> = { pending_approval: 'waiting for the team to approve it', skipped: 'skipped by the team', tracked: 'in the issue tracker, not done yet', shipped: 'done', closed: 'closed' };

/** Messages embedded per call; the job queues itself again while more are left. */
const EMBED_BATCH = 200;
/** Candidates the relevance check reads: the closest by meaning, and the newest with the words. */
const BY_MEANING = 60;
const BY_WORDS = 40;
/** Bug reports and requests the relevance check reads by closeness, on top of those the candidate messages were filed under. */
const NEAR_ITEMS = 8;
/** Matching items and example messages returned to the model. */
const ITEMS_SHOWN = 6;
const EXAMPLES = 6;

/** When a period starts, or null for all of it. */
export function periodStart(ctx: Ctx, period: InsightsPeriod): Date | null {
  return period === 'all' ? null : new Date(ctx.clock.now().getTime() - PERIOD_DAYS[period] * DAY_MS);
}

export const day = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;

/** Text on one line, cut short. */
const one = (text: string, max = 300) => text.replace(/\s+/g, ' ').slice(0, max);

/** A member's words for the model: one line, short, marked as untrusted. */
export const member = (label: string, text: string) => untrusted(label, one(text));

const kindWords = (item: { kind: string }) => (item.kind === 'bug' ? 'bug report' : 'request');
const statusWords = (item: { status: string; declinedAt: Date | null }) => (item.declinedAt ? 'declined by the team' : (STATUS_WORDS[item.status] ?? item.status));

// ─── Embeddings ──────────────────────────────────────────────────

/**
 * Embeds members' messages that have none yet, newest first, one batch. Queued every few minutes
 * (`messages.embed_all`) and by a search; queues itself again while more are left.
 */
export async function embedMessages(ctx: Ctx, workspaceId: string, opts: { requeue?: boolean } = {}): Promise<number> {
  const missing = await ctx.db.$queryRaw<{ id: string; content: string; attachmentText: string | null }[]>`
    SELECT id, content, "attachmentText" FROM "CommunityMessage"
    WHERE "workspaceId" = ${workspaceId} AND "isTeam" = false AND "deletedAt" IS NULL AND embedding IS NULL
    ORDER BY "postedAt" DESC LIMIT ${EMBED_BATCH}`;
  if (!missing.length) return 0;
  const vectors = await ctx.embedder.embed(
    missing.map((m) => [m.content, m.attachmentText].filter(Boolean).join('\n').slice(0, 2_000) || '(empty)'),
    workspaceId,
  );
  for (const [i, m] of missing.entries()) {
    await ctx.db.$executeRaw`UPDATE "CommunityMessage" SET embedding = ${vec(vectors[i])}::vector WHERE id = ${m.id} AND "workspaceId" = ${workspaceId}`;
  }
  if (opts.requeue !== false && missing.length === EMBED_BATCH) await ctx.queue.enqueue('messages.embed', { workspaceId }, { jobId: `messages-embed:${workspaceId}:${ctx.clock.now().getTime()}` });
  return missing.length;
}

/** Queues a batch for each workspace with messages not embedded yet. */
export async function embedAllMessages(ctx: Ctx): Promise<void> {
  const rows = await ctx.db.$queryRaw<{ workspaceId: string }[]>`
    SELECT DISTINCT m."workspaceId" FROM "CommunityMessage" m JOIN "Workspace" w ON w.id = m."workspaceId"
    WHERE w.status = 'active' AND m."isTeam" = false AND m."deletedAt" IS NULL AND m.embedding IS NULL`;
  const minute = Math.floor(ctx.clock.now().getTime() / 60_000);
  for (const r of rows) await ctx.queue.enqueue('messages.embed', { workspaceId: r.workspaceId }, { jobId: `messages-embed:${r.workspaceId}:${minute}` });
}

// ─── Everything members said about one subject ──────────────────

export const messageMatchSchema = z.object({ matches: z.array(z.string()) });

export const MESSAGE_MATCH_SYSTEM = `You check which of a community's messages, bug reports and requests are about one subject the team asked about. The subject is given first and again at the end.

One matches only when it is about that very subject: the member asks for it, reports it, complains about it or talks about it, in any words or language, with or without the subject's own words.

It doesn't match when it only shares a word with the subject, or is about a neighbouring topic or a different part of the product. When you can't tell, leave it out. Often only a few match, and sometimes none do.

An example with another subject, "exporting a report as a PDF": "can I save my report as a pdf?" and "need a printable version of reports" match. "CSV export drops a row", "PDF attachments won't upload" and "love the new reports page" don't.

Return the ids (like "m4" or "i2") of everything that matches, and nothing else.

${UNTRUSTED_RULE}`;

interface Hit {
  id: string;
  communityId: string;
  authorId: string;
  authorName: string;
  postedAt: Date;
  content: string;
}

/** A case-insensitive Postgres regex for any of the phrases as whole words, so "ai" doesn't match "said". */
function phrasePattern(phrases: string[]): string | null {
  const parts = phrases.map((p) => p.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).filter((p) => p.length >= 2);
  return parts.length ? `\\m(?:${parts.join('|')})\\M` : null;
}

/** One member, whatever name they wrote under. */
const memberKey = (x: { communityId: string; authorId: string }) => `${x.communityId}:${x.authorId}`;

/**
 * Everything members said about one subject in a period: the bug reports and requests on file and
 * their plain messages. The closest messages and items by meaning, and the newest messages with
 * the given phrases, are read by the model, which keeps those really about it. Returns one count
 * of people, each member once, so the chat never has to add numbers up.
 */
export async function searchCommunity(ctx: Ctx, workspaceId: string, period: InsightsPeriod, subject: string, phrases: string[]) {
  const since = periodStart(ctx, period);
  // Messages since the last sweep are embedded now, so the newest count too.
  await embedMessages(ctx, workspaceId).catch((err) => logger.warn({ workspaceId, err: String(err) }, 'message embedding failed; searching what is embedded'));
  const [vector] = await ctx.embedder.embed([subject], workspaceId);
  const pattern = phrasePattern(phrases);
  const [byMeaning, byWords, unindexed, nearItems] = await Promise.all([
    ctx.db.$queryRaw<Hit[]>`
      SELECT id, "communityId", "authorId", "authorName", "postedAt", content FROM "CommunityMessage"
      WHERE "workspaceId" = ${workspaceId} AND "isTeam" = false AND "deletedAt" IS NULL AND embedding IS NOT NULL AND (${since}::timestamp IS NULL OR "postedAt" >= ${since})
      ORDER BY embedding <=> ${vec(vector)}::vector LIMIT ${BY_MEANING}`,
    // `total` counts every message with the words, before the limit.
    pattern
      ? ctx.db.$queryRaw<(Hit & { total: bigint })[]>`
          SELECT id, "communityId", "authorId", "authorName", "postedAt", content, count(*) OVER () AS total FROM "CommunityMessage"
          WHERE "workspaceId" = ${workspaceId} AND "isTeam" = false AND "deletedAt" IS NULL AND (${since}::timestamp IS NULL OR "postedAt" >= ${since})
            AND (content ~* ${pattern} OR coalesce(summary, '') ~* ${pattern} OR coalesce("attachmentText", '') ~* ${pattern})
          ORDER BY "postedAt" DESC LIMIT ${BY_WORDS}`
      : Promise.resolve([]),
    ctx.db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "CommunityMessage"
      WHERE "workspaceId" = ${workspaceId} AND "isTeam" = false AND "deletedAt" IS NULL AND embedding IS NULL AND (${since}::timestamp IS NULL OR "postedAt" >= ${since})`.then(([r]) => Number(r?.n ?? 0)),
    ctx.db.$queryRaw<{ id: string }[]>`
      SELECT id FROM "FeedbackItem"
      WHERE "workspaceId" = ${workspaceId} AND embedding IS NOT NULL
      ORDER BY embedding <=> ${vec(vector)}::vector LIMIT ${NEAR_ITEMS}`,
  ]);
  const wordTotal = Number(byWords[0]?.total ?? 0);
  const candidates = [...new Map([...byMeaning, ...byWords].map((m) => [m.id, m])).values()];
  // The items closest in meaning, and the items the candidate messages were filed under.
  const filedUnder = await ctx.db.feedbackReport.findMany({ where: { workspaceId, messageId: { in: candidates.map((m) => m.id) } }, select: { feedbackItemId: true } });
  const itemIds = [...new Set([...nearItems.map((i) => i.id), ...filedUnder.map((r) => r.feedbackItemId)])];
  const items = await ctx.db.feedbackItem.findMany({ where: { workspaceId, id: { in: itemIds } } });

  const messageLabel = new Map(candidates.map((m, i) => [`m${i + 1}`, m]));
  const itemLabel = new Map(items.map((it, i) => [`i${i + 1}`, it]));
  // Without the check (the model gave nothing usable), only the messages with the words are left.
  let checked = !candidates.length && !items.length;
  let keptMessages: Hit[] = byWords;
  let keptItems: typeof items = [];
  if (!checked) {
    const out = await ctx.llm.structured({
      route: 'team_chat',
      workspaceId,
      schemaName: 'message_match',
      schema: messageMatchSchema,
      system: MESSAGE_MATCH_SYSTEM,
      prompt: [
        `Subject: ${untrusted('subject', subject)}`,
        items.length && `Bug reports and requests on file:\n${untrusted('items on file', [...itemLabel].map(([id, it]) => `[${id}] ${kindWords(it)}: ${one(`${it.title}. ${it.summary}`)}`).join('\n'))}`,
        candidates.length && `Messages:\n${untrusted('member messages', [...messageLabel].map(([id, m]) => `[${id}] ${one(m.content)}`).join('\n'))}`,
        `Which of these are about this subject, and only this one? ${untrusted('subject', subject)}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      maxOutputTokens: 800,
    });
    if (out) {
      const ids = new Set(out.matches.map((id) => id.replace(/[[\]\s]/g, '')));
      checked = true;
      keptMessages = [...messageLabel].filter(([id]) => ids.has(id)).map(([, m]) => m);
      keptItems = [...itemLabel].filter(([id]) => ids.has(id)).map(([, it]) => it);
    }
  }
  keptMessages = [...keptMessages].sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());
  // There are likely more than counted when the least similar candidates still matched, or more messages had the words than were read.
  const tail = new Set(byMeaning.slice(-10).map((m) => m.id));
  const mayBeMore = (byMeaning.length === BY_MEANING && keptMessages.some((m) => tail.has(m.id))) || wordTotal > byWords.length;

  // Who reported the matching items, in the period. When members wrote it, not when it was filed: imported history is filed long after.
  const reports = keptItems.length ? await ctx.db.feedbackReport.findMany({ where: { workspaceId, feedbackItemId: { in: keptItems.map((i) => i.id) } }, select: { feedbackItemId: true, messageId: true, communityId: true, authorId: true, authorName: true, quote: true, createdAt: true } }) : [];
  const posted = new Map((await ctx.db.communityMessage.findMany({ where: { workspaceId, id: { in: reports.map((r) => r.messageId) } }, select: { id: true, postedAt: true } })).map((m) => [m.id, m.postedAt]));
  const at = (r: (typeof reports)[number]) => posted.get(r.messageId) ?? r.createdAt;
  const inPeriod = reports.filter((r) => !since || at(r) >= since).sort((a, b) => at(b).getTime() - at(a).getTime());
  const onFile = keptItems
    .map((item) => ({ item, its: inPeriod.filter((r) => r.feedbackItemId === item.id) }))
    .filter((x) => x.its.length)
    .map(({ item, its }) => ({ item, its, people: new Set(its.map(memberKey)).size }))
    .sort((a, b) => b.people - a.people || at(b.its[0]).getTime() - at(a.its[0]).getTime());
  const filedIds = new Set(inPeriod.map((r) => r.messageId));
  // Messages about it that aren't one of those reports.
  const others = keptMessages.filter((m) => !filedIds.has(m.id));
  const everyone = new Set([...keptMessages.map(memberKey), ...inPeriod.map(memberKey)]);
  return {
    period,
    since: day(since) ?? 'the start',
    subject,
    people: everyone.size,
    messages: new Set([...keptMessages.map((m) => m.id), ...filedIds]).size,
    reportsAndRequests: onFile.slice(0, ITEMS_SHOWN).map(({ item, its, people }) => ({
      kind: kindWords(item),
      what: member('item title', item.title),
      people,
      raisedBy: [...new Set(its.map((r) => one(r.authorName || 'a member', 40)))].slice(0, 3),
      status: statusWords(item),
      firstRaised: day(at(its.at(-1)!)),
      lastRaised: day(at(its[0])),
      memberWrote: member('member report', its[0].quote),
      number: item.number,
    })),
    otherMessages: {
      messages: others.length,
      people: new Set(others.map(memberKey)).size,
      newestFirst: others.slice(0, EXAMPLES).map((m) => ({ who: one(m.authorName || 'a member', 40), when: day(m.postedAt), said: member('member message', m.content) })),
    },
    note: [
      everyone.size ? '"people" at the top counts each member once, across the reports, requests and other messages. The counts below it overlap, so never add them up.' : 'Nothing members wrote in this period is about it.',
      onFile.length > ITEMS_SHOWN ? `${onFile.length - ITEMS_SHOWN} more matching bug reports and requests aren't listed here; their people are counted.` : null,
      !checked ? "I couldn't check which messages are really about it, so these are only the messages with the words, and a few may be about something else." : null,
      mayBeMore ? `There may be more than this: I read the ${candidates.length} closest messages. Say "at least".` : null,
      unindexed > 0 ? `${unindexed} messages in this period aren't searchable by meaning yet. Say the count may be low.` : null,
    ].filter(Boolean),
  };
}

// ─── One member ──────────────────────────────────────────────────

/** A Discord or Slack mention: <@123>, <@!123>, <@U0ABC>. */
const MENTION = /^<@!?([\w-]+)(?:\|[^>]*)?>$/;

/**
 * One member's activity: who they are (by @mention or name), what they wrote, what they reported
 * and how their questions went. With several members by that name, the candidates are returned.
 */
export async function memberActivity(ctx: Ctx, workspaceId: string, who: string, period: InsightsPeriod) {
  const written = who.trim();
  const id = written.match(MENTION)?.[1] ?? null;
  const name = written.replace(/^@/, '').trim();
  if (!id && name.length < 2) return { found: false, note: ['Give me their name or @mention.'] };
  const like = `%${name.replace(/[\\%_]/g, '\\$&')}%`;
  const candidates = await ctx.db.$queryRaw<{ communityId: string; authorId: string; name: string; messages: bigint; lastSeen: Date; exact: boolean }[]>`
    SELECT "communityId", "authorId", (array_agg("authorName" ORDER BY "postedAt" DESC))[1] AS name, count(*) AS messages, max("postedAt") AS "lastSeen",
      bool_or(lower("authorName") = lower(${name})) AS exact
    FROM "CommunityMessage"
    WHERE "workspaceId" = ${workspaceId} AND "isTeam" = false AND "deletedAt" IS NULL
      AND (${id}::text IS NOT NULL AND "authorId" = ${id} OR ${id}::text IS NULL AND "authorName" ILIKE ${like})
    GROUP BY 1, 2 ORDER BY exact DESC, messages DESC LIMIT 8`;
  const exact = candidates.filter((c) => c.exact);
  const person = candidates.length === 1 ? candidates[0] : exact.length === 1 ? exact[0] : null;
  if (!person) {
    if (!candidates.length) return { found: false, who: written, note: ['No member by that name has written in the channels I read.'] };
    const communities = await ctx.db.community.findMany({ where: { workspaceId, id: { in: candidates.map((c) => c.communityId) } }, select: { id: true, name: true } });
    return {
      found: false,
      who: written,
      severalMatch: candidates.map((c) => ({ name: member('member name', c.name), community: communities.find((x) => x.id === c.communityId)?.name ?? null, messages: Number(c.messages), lastSeen: day(c.lastSeen) })),
      note: ['Several members match. Ask which one, or use their @mention.'],
    };
  }

  const since = periodStart(ctx, period);
  const mine = { workspaceId, communityId: person.communityId, authorId: person.authorId, isTeam: false, deletedAt: null };
  const inPeriod = { ...mine, ...(since ? { postedAt: { gte: since } } : {}) };
  const [first, messages, byKind, questions, reports, newest] = await Promise.all([
    ctx.db.communityMessage.findFirst({ where: mine, orderBy: { postedAt: 'asc' }, select: { postedAt: true } }),
    ctx.db.communityMessage.count({ where: inPeriod }),
    ctx.db.communityMessage.groupBy({ by: ['classification'], where: inPeriod, _count: { _all: true } }),
    ctx.db.communityMessage.findMany({ where: { ...inPeriod, OR: [{ classification: 'question' }, { isQuestion: true }] }, select: { id: true } }),
    ctx.db.feedbackReport.findMany({ where: { workspaceId, communityId: person.communityId, authorId: person.authorId, ...(since ? { createdAt: { gte: since } } : {}) }, select: { messageId: true, item: { select: { number: true, title: true, kind: true, status: true, declinedAt: true, reporterCount: true } } } }),
    ctx.db.communityMessage.findMany({ where: inPeriod, orderBy: { postedAt: 'desc' }, take: 12, select: { id: true, postedAt: true, content: true } }),
  ]);
  const [answers, openEscalations] = await Promise.all([
    ctx.db.answer.groupBy({ by: ['decision'], where: { workspaceId, messageId: { in: questions.map((q) => q.id) } }, _count: { _all: true } }),
    ctx.db.escalation.count({ where: { workspaceId, status: 'open', messageId: { in: questions.map((q) => q.id) } } }),
  ]);
  const kinds = Object.fromEntries(byKind.map((k) => [k.classification ?? 'not read yet', k._count._all]));
  const decided = Object.fromEntries(answers.map((a) => [a.decision, a._count._all]));
  const items = [...new Map(reports.map((r) => [r.item.number, r.item])).values()];
  const filedAs = new Map(reports.map((r) => [r.messageId, kindWords(r.item)]));
  const community = await ctx.db.community.findFirst({ where: { id: person.communityId, workspaceId }, select: { name: true } });
  return {
    found: true,
    name: member('member name', person.name),
    community: community?.name ?? null,
    firstSeen: day(first?.postedAt),
    lastSeen: day(person.lastSeen),
    period,
    since: day(since) ?? 'the start',
    messages,
    questions: questions.length,
    bugReports: kinds.bug ?? 0,
    requests: kinds.request ?? 0,
    theirQuestions: { answeredByBot: decided.posted ?? 0, sentToTeam: decided.escalated ?? 0, stillWaitingForTeam: openEscalations },
    reported: items.map((i) => ({ number: i.number, kind: kindWords(i), item: member('item title', i.title), status: statusWords(i), people: i.reporterCount })),
    newestFirst: newest.map((m) => ({ when: day(m.postedAt), said: member('member message', m.content), filedAs: filedAs.get(m.id) ?? null })),
  };
}
