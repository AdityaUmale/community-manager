import { brand } from '../config/brand';
import { limits } from '../config/limits';
import type { CommunityMessage, FeedbackItem, Prisma, Workspace } from '../generated/prisma/client';
import { track } from './analytics';
import { hasUnopenedAttachment, messageText, triageText } from './attachments';
import type { CardAction } from './cards';
import { createCard, quote, updateCardView } from './cards';
import { getCommunity, platformLabel, platformName, platformOf } from './community';
import type { Ctx } from './context';
import { queueOutbound, REACTION } from './outbox';
import { forType, problemWord, vagueBugAsk } from './communityTypes';
import { inMembersLanguage } from './localize';
import { forPlatform, issueDraftSchema, ISSUE_DRAFT_SYSTEM, mergeJudgeSchema, MERGE_JUDGE_SYSTEM, untrusted, type IssueDraft } from './prompts';
import { vec } from './vectors';
import { communityTypeOf, getWorkspace, settingsOf } from './workspace';

type MessageLocation = Pick<CommunityMessage, 'communityId' | 'threadId' | 'channelId' | 'platformMessageId'>;

export function threadKeyOf(m: Omit<MessageLocation, 'communityId'>): string {
  return m.threadId ?? `channel:${m.channelId}:${m.platformMessageId}`;
}

/**
 * Where a reply to a stored message goes: a Discord reply right under it, in the
 * same channel, or inside its thread or forum post when it was asked in one.
 */
export function replyTarget(m: CommunityMessage): { communityId: string; channelId: string; threadId: string | null; replyToMessageId: string } {
  return { communityId: m.communityId, channelId: m.channelId, threadId: m.threadId || null, replyToMessageId: m.platformMessageId };
}

/** Where something was said, for prompts that must resolve "here": "#bug-reports (<#id>)", a thread in it, or "#Topic in Telegram". */
export async function placeName(ctx: Ctx, communityId: string, channelId: string, threadId?: string | null): Promise<string | null> {
  const { platform } = await platformOf(ctx, communityId);
  const channel = await platform.getChannel(channelId).catch(() => null);
  if (!channel) return null;
  const thread = threadId ? await platform.getChannel(threadId).catch(() => null) : null;
  const ref = platform.capabilities.channelRefs ? ` (<#${channel.id}>)` : ` in ${platform.capabilities.label}`;
  return thread ? `the thread "${thread.name}" in #${channel.name}${ref}` : `#${channel.name}${ref}`;
}

/** The message a reply answers ("they're coming next release" needs the question), if we stored it. */
export async function repliedTo(ctx: Ctx, m: CommunityMessage): Promise<string | null> {
  if (!m.parentMessageId) return null;
  const parent = await ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId: m.workspaceId, platformMessageId: m.parentMessageId } }, select: { content: true, attachmentText: true } });
  return parent ? messageText(parent) : null;
}

/** Link to a stored message, inside its thread when it has one. */
export async function messageUrlOf(ctx: Ctx, m: MessageLocation): Promise<string> {
  const { platform } = await platformOf(ctx, m.communityId);
  return platform.messageUrl(m.threadId ?? m.channelId, m.platformMessageId);
}

interface Candidate {
  id: string;
  number: number;
  title: string;
  summary: string;
  status: string;
  sim: number;
}

/** Open items of the same kind in the same area: a cohort's request never merges with another cohort's. */
async function nearestItems(ctx: Ctx, workspaceId: string, kind: 'bug' | 'request', embedding: number[], areaId: string | null): Promise<Candidate[]> {
  return ctx.db.$queryRaw<Candidate[]>`
    SELECT id, number, title, summary, status::text AS status, 1 - (embedding <=> ${vec(embedding)}::vector) AS sim
    FROM "FeedbackItem"
    WHERE "workspaceId" = ${workspaceId} AND "areaId" IS NOT DISTINCT FROM ${areaId} AND kind = ${kind}::"FeedbackKind"
      AND status IN ('pending_approval', 'tracked', 'skipped') AND embedding IS NOT NULL
    ORDER BY embedding <=> ${vec(embedding)}::vector LIMIT 5`;
}

export interface MatchOutcome {
  action: 'attached' | 'created' | 'asked' | 'skipped';
  itemId: string | null;
  similarity: number;
}

/**
 * Attach to an existing item above the auto threshold, or in the grey zone
 * when the judge says "same"; otherwise create a new item. A vague report waits for the
 * member's answer to the bot's question instead (`needsDetails`); that answer is filed with it.
 */
/**
 * `offline` is the last resort after the model stayed unreachable through every retry: no merge
 * judge (only a near-identical report attaches) and no drafted sections, so the report is still
 * filed instead of lost.
 */
export async function matchFeedback(ctx: Ctx, messageId: string, opts: { offline?: boolean } = {}): Promise<MatchOutcome> {
  const m = await ctx.db.communityMessage.findUnique({ where: { id: messageId } });
  if (!m || (m.classification !== 'bug' && m.classification !== 'request') || m.isTeam) return { action: 'skipped', itemId: null, similarity: 0 };
  const already = await ctx.db.feedbackReport.findFirst({ where: { messageId: m.id } });
  if (already) return { action: 'skipped', itemId: already.feedbackItemId, similarity: 1 };
  const quiet = await keptQuietly(ctx, m);
  if (!quiet && (await needsDetails(ctx, m))) return { action: 'asked', itemId: null, similarity: 0 };
  const earlier = await earlierVagueReport(ctx, m);
  const ws = await getWorkspace(ctx, m.workspaceId);
  const settings = settingsOf(ws);
  const kind = m.classification;
  const summary = m.summary?.trim() || messageText(m).slice(0, 300);
  const [embedding] = await ctx.embedder.embed([summary], ws.id);
  const best = (await nearestItems(ctx, ws.id, kind, embedding, m.areaId))[0];
  const sim = best ? Number(best.sim) : 0;

  // Above the auto threshold it's the same item; in the grey zone the merge judge decides, and the founder isn't asked.
  const same = best && (sim >= settings.mergeAutoThreshold || (!opts.offline && sim >= settings.mergeGreyThreshold && (await judgeSame(ctx, ws.id, best.summary, summary, m.imported ? 'import' : 'daily'))));
  if (best && same) {
    if (earlier) await attachReport(ctx, best.id, earlier, { skipCardRefresh: true });
    await attachReport(ctx, best.id, m);
    return { action: 'attached', itemId: best.id, similarity: sim };
  }
  const item = await createItem(ctx, ws, m, kind, summary, embedding, earlier, { ...opts, quiet });
  return { action: 'created', itemId: item.id, similarity: sim };
}

/**
 * A vague bug report or idea ("it's so buggy", "another bug for you") isn't filed: the bot asks
 * what happened, once per conversation, and files the member's answer together with it. A
 * report after that question is filed as it is, vague or not.
 */
export async function needsDetails(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  if (m.detailed || m.imported || m.isTeam || (m.classification !== 'bug' && m.classification !== 'request')) return false;
  // A file the bot couldn't open (a video, a zip) probably holds the details, and the team can open it.
  if (hasUnopenedAttachment(m)) return false;
  return (await askedEarlier(ctx, m)).length === 0;
}

/** The member's earlier messages in this channel or thread that the bot asked for details about, newest first. */
async function askedEarlier(ctx: Ctx, m: CommunityMessage): Promise<{ id: string; filed: boolean }[]> {
  const since = new Date(ctx.clock.now().getTime() - limits.detailsReplyHours * 3_600_000);
  return ctx.db.$queryRaw<{ id: string; filed: boolean }[]>`
    SELECT c.id, EXISTS (SELECT 1 FROM "FeedbackReport" r WHERE r."messageId" = c.id) AS filed
    FROM "OutboundMessage" o
    JOIN "CommunityMessage" c ON c."workspaceId" = o."workspaceId" AND c."platformMessageId" = o."replyToMessageId"
    WHERE o."workspaceId" = ${m.workspaceId} AND o.purpose = 'ask_details' AND o."createdAt" > ${since}
      AND c."authorId" = ${m.authorId} AND c."channelId" = ${m.channelId} AND coalesce(c."threadId", '') = ${m.threadId ?? ''} AND c.id <> ${m.id}
    ORDER BY o."createdAt" DESC`;
}

/**
 * The vague report the bot asked this member about, when it isn't filed yet: their next report is
 * filed with it. An opinion they give someone else in the meantime (a remark) is kept on its own.
 */
async function earlierVagueReport(ctx: Ctx, m: CommunityMessage): Promise<CommunityMessage | null> {
  if (m.remark && !m.mentionedBot) return null;
  const open = (await askedEarlier(ctx, m)).find((r) => !r.filed);
  return open ? ctx.db.communityMessage.findUnique({ where: { id: open.id } }) : null;
}

/** An idea or complaint given as an opinion to other members, which asks nothing of the bot: no answer step for it. */
export function quietRemark(m: { remark: boolean; mentionedBot: boolean; isQuestion: boolean }): boolean {
  return m.remark && !m.mentionedBot && !m.isQuestion;
}

/**
 * A report kept for the team without a word to the member and without automatic filing: an opinion
 * said to other members ("it feels vibe coded", classification `remark`), or a vague complaint made
 * in reply to another member, after the bot already asked this member for details in this
 * conversation (filed with their earlier report, which still says too little to file on its own), or
 * after they told the bot to stay out of it (`pushedBack`). Its card still reaches the team. Anything
 * addressed to the bot is answered as usual.
 */
export async function keptQuietly(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  if (m.mentionedBot || m.imported || m.isTeam) return false;
  if (m.remark) return true;
  return !m.detailed && !hasUnopenedAttachment(m) && ((await repliesToMember(ctx, m)) || (await askedEarlier(ctx, m)).length > 0 || (await pushedBack(ctx, m)));
}

/** The message is a reply to another member's message, so it's part of their conversation. */
async function repliesToMember(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  if (!m.parentMessageId) return false;
  const parent = await ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId: m.workspaceId, platformMessageId: m.parentMessageId } }, select: { authorId: true } });
  return Boolean(parent && parent.authorId !== m.authorId);
}

/** A member telling the bot it wasn't asked: "I didn't ask you to pass it to the team", "nobody asked", "stop replying". */
const PUSHBACK = [/\b(didn'?t|did not|never) ask (you|for (that|this|it|your))\b/i, /\b(nobody|no one|no-one) asked\b/i, /\bnot (talking|speaking) to you\b/i, /\bstop (replying|responding|answering|posting|spamming)\b/i];
/** Only said to the bot (an @mention or a reply to it): "shut up", "go away". */
const PUSHBACK_TO_BOT = /\b(shut up|go away|be quiet|leave (me|us) alone)\b/i;
/** How long a member's "I didn't ask you" keeps the bot to reactions in that channel. */
const PUSHBACK_MS = 3 * 3_600_000;

export function isPushback(text: string, toBot: boolean): boolean {
  return PUSHBACK.some((re) => re.test(text)) || (toBot && PUSHBACK_TO_BOT.test(text));
}

/** The member told the bot to stay out of it in this channel in the last few hours. */
async function pushedBack(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  const recent = await ctx.db.communityMessage.findMany({
    where: { workspaceId: m.workspaceId, channelId: m.channelId, authorId: m.authorId, id: { not: m.id }, deletedAt: null, postedAt: { gte: new Date(ctx.clock.now().getTime() - PUSHBACK_MS) } },
    select: { content: true, mentionedBot: true },
    orderBy: { postedAt: 'desc' },
    take: 50,
  });
  return recent.some((r) => isPushback(r.content, r.mentionedBot));
}

/** "<@123>" as "@Name", so quotes in issues and cards name people instead of showing ids. */
export async function readableMentions(ctx: Ctx, communityId: string, text: string): Promise<string> {
  const ids = new Set([...text.matchAll(/<@!?([\w-]+)>/g)].map((x) => x[1]));
  if (!ids.size) return text;
  const { platform } = await platformOf(ctx, communityId);
  let out = text;
  for (const id of ids) {
    const member = await platform.getMember(id).catch(() => null);
    out = out.replace(new RegExp(`<@!?${id}>`, 'g'), `@${member?.displayName ?? 'someone'}`);
  }
  return out;
}

export async function judgeSame(ctx: Ctx, workspaceId: string, existing: string, incoming: string, budget: 'daily' | 'import' = 'daily'): Promise<boolean> {
  const out = await ctx.llm.structured({
    route: 'merge_judge',
    workspaceId,
    schemaName: 'merge_judge',
    schema: mergeJudgeSchema,
    system: forType(MERGE_JUDGE_SYSTEM, await communityTypeOf(ctx, workspaceId), 'merge'),
    prompt: `Report A (already tracked):\n${untrusted('report A', existing)}\n\nReport B (new):\n${untrusted('report B', incoming)}`,
    maxOutputTokens: 200,
    budget,
  });
  return Boolean(out?.same && out.confidence !== 'low');
}

/**
 * The feedback job: match the report, then tell the member it reached the team. A request comes
 * here after the answer step, so it's acknowledged here unless that step already replied. A bug
 * report that also asks something or @mentions the bot goes through the answer step too, which
 * acknowledges it in its reply or, when it can't answer, on its own.
 */
export async function handleFeedback(ctx: Ctx, messageId: string, opts: { offline?: boolean } = {}): Promise<MatchOutcome> {
  const outcome = await matchFeedback(ctx, messageId, opts);
  const m = await ctx.db.communityMessage.findUnique({ where: { id: messageId } });
  if (!m) return outcome;
  const answer = m.classification === 'request' ? await ctx.db.answer.findUnique({ where: { messageId } }) : null;
  if (answer) {
    const asked = Array.isArray(answer.unanswered) ? answer.unanswered.length : 0;
    if (answer.decision !== 'posted') await acknowledgeFeedback(ctx, m, { questions: answer.decision === 'escalated' ? asked || 1 : 0 });
  } else if (!m.isQuestion && !m.mentionedBot) await acknowledgeFeedback(ctx, m);
  return outcome;
}

const BUG_ASK = 'Sorry about that! Can you tell me a bit more so the team can fix it: what were you doing, and what happened? A screenshot, your app version and OS help too.';
const IDEA_ASK = "Thanks for the idea! What would you use it for? A bit more detail helps the team pick it up.";

const yourQuestions = (n: number, other = '') => `your ${other}question${n === 1 ? '' : 's'}`;

/**
 * The one-line acknowledgement of a bug report or idea. It never names an issue number or links
 * an issue: members can't open most trackers, and a bare "#3891" means nothing to them. `questions`
 * is how many things they asked that went to the team with it.
 */
export function feedbackAck(kind: 'bug' | 'request', tracked: boolean, questions = 0): string {
  if (tracked) return `Thanks, the team is already tracking this.${questions ? ` I've passed ${yourQuestions(questions)} on too.` : ''}`;
  const passed = `I've passed it${questions ? ` and ${yourQuestions(questions)}` : ''} to the team.`;
  return kind === 'bug' ? `Thanks for reporting this. ${passed}` : `Thanks for the idea! ${passed}`;
}

/** The same acknowledgement as one line under an answer to the rest of the message. */
export function feedbackAckLine(kind: 'bug' | 'problem' | 'request', unanswered = 0): string {
  return `I've also passed the ${kind === 'request' ? 'idea' : kind}${unanswered ? ` and ${yourQuestions(unanswered, 'other ')}` : ''} to the team.`;
}

/**
 * One line under a bug report or feature request: thanks, or for a vague one a question about
 * what happened (`needsDetails`). Only where the bot may talk (an answer channel, or an
 * @mention), never for the team or imported history, and at most
 * `limits.escalationsPerAuthorPerHour` per member an hour. A report added to an issue the team
 * already tracks says so; one still waiting for approval stays private.
 */
export async function acknowledgeFeedback(ctx: Ctx, m: CommunityMessage, opts: { questions?: number } = {}): Promise<void> {
  if (m.imported || m.isTeam || m.deletedAt || (m.classification !== 'bug' && m.classification !== 'request')) return;
  const ws = await getWorkspace(ctx, m.workspaceId);
  if (!m.mentionedBot && !settingsOf(ws).answerChannelIds.includes(m.channelId)) return;
  if (await keptQuietly(ctx, m)) return;
  if (await acksCapped(ctx, m)) return;
  if (await ackedSameItem(ctx, m)) return;
  if (await needsDetails(ctx, m)) {
    const ask = await inMembersLanguage(ctx, ws.id, m.classification === 'bug' ? (vagueBugAsk(settingsOf(ws).communityType) ?? BUG_ASK) : IDEA_ASK, messageText(m));
    await queueOutbound(ctx, { workspaceId: ws.id, key: `ask_details:${m.id}`, purpose: 'ask_details', ...replyTarget(m), content: `${ask}\n-# ${brand.botFooter}` });
    return;
  }
  const text = await inMembersLanguage(ctx, ws.id, feedbackAck(m.classification, await alreadyTracked(ctx, m), opts.questions ?? 0), messageText(m));
  // A reaction says the same thing without another copy of the sentence. The text goes out instead where the bot can't react.
  const purpose = !opts.questions && (await reactsInstead(ctx, m)) ? REACTION : 'feedback_ack';
  await queueOutbound(ctx, { workspaceId: ws.id, key: `feedback_ack:${m.id}`, purpose, ...replyTarget(m), content: `${text}\n-# ${brand.botFooter}` });
}

/** How long after a written acknowledgement in a conversation later ones are reactions. */
const THANKED_HERE_MS = 60 * 60_000;
/** Messages this close together, from the reporter and someone else, are a conversation. */
const CONVERSATION_MS = 10 * 60_000;

/**
 * The acknowledgement is a reaction on the report rather than a written reply: the bot already
 * thanked someone in words in this channel or thread within the hour, the member is in the middle
 * of a conversation with other people, or they told the bot to stay out of it. A report addressed
 * to the bot always gets words.
 */
async function reactsInstead(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  if (m.mentionedBot) return false;
  return (await thankedHereRecently(ctx, m)) || (await inConversation(ctx, m)) || (await pushedBack(ctx, m));
}

async function thankedHereRecently(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  const rows = await ctx.db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM "OutboundMessage"
    WHERE "workspaceId" = ${m.workspaceId} AND "channelId" = ${m.channelId} AND coalesce("threadId", '') = ${m.threadId ?? ''}
      AND (purpose = 'feedback_ack' OR (purpose = ${REACTION} AND "platformMessageId" IS NOT NULL)) AND status <> 'dead'
      AND "createdAt" > ${new Date(ctx.clock.now().getTime() - THANKED_HERE_MS)}`;
  return Number(rows[0]?.n ?? 0) > 0;
}

/** The report replies to another member, or the reporter and someone else both wrote here in the last few minutes. */
async function inConversation(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  if (await repliesToMember(ctx, m)) return true;
  const rows = await ctx.db.$queryRaw<{ mine: bigint; others: bigint }[]>`
    SELECT count(*) FILTER (WHERE "authorId" = ${m.authorId}) AS mine, count(*) FILTER (WHERE "authorId" <> ${m.authorId}) AS others
    FROM "CommunityMessage"
    WHERE "workspaceId" = ${m.workspaceId} AND "channelId" = ${m.channelId} AND coalesce("threadId", '') = ${m.threadId ?? ''}
      AND id <> ${m.id} AND "deletedAt" IS NULL AND "postedAt" <= ${m.postedAt} AND "postedAt" >= ${new Date(m.postedAt.getTime() - CONVERSATION_MS)}`;
  return Number(rows[0]?.mine ?? 0) > 0 && Number(rows[0]?.others ?? 0) > 0;
}

/** The report went onto an item someone else reported first, which already has a tracker issue. */
async function alreadyTracked(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  const report = await ctx.db.feedbackReport.findFirst({ where: { workspaceId: m.workspaceId, messageId: m.id }, select: { feedbackItemId: true } });
  if (!report) return false;
  const first = await ctx.db.feedbackReport.findFirst({ where: { feedbackItemId: report.feedbackItemId }, orderBy: { createdAt: 'asc' }, select: { messageId: true } });
  if (first?.messageId === m.id) return false;
  return Boolean(await ctx.db.linkedIssue.findFirst({ where: { workspaceId: m.workspaceId, feedbackItemId: report.feedbackItemId }, select: { id: true } }));
}

/** How long one member's repeats of the same report go without another "thanks, the team is tracking this". */
const SAME_ITEM_ACK_MS = 30 * 60_000;

/** The member was already thanked for a report on this same item moments ago ("bring it back", then "please, we want it back"). */
async function ackedSameItem(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  const rows = await ctx.db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM "FeedbackReport" mine
    JOIN "FeedbackReport" r ON r."feedbackItemId" = mine."feedbackItemId" AND r."messageId" <> mine."messageId"
    JOIN "CommunityMessage" c ON c.id = r."messageId" AND c."authorId" = ${m.authorId}
    JOIN "OutboundMessage" o ON o."workspaceId" = c."workspaceId" AND o."replyToMessageId" = c."platformMessageId" AND o.purpose IN ('feedback_ack', ${REACTION})
    WHERE mine."workspaceId" = ${m.workspaceId} AND mine."messageId" = ${m.id} AND o."createdAt" > ${new Date(ctx.clock.now().getTime() - SAME_ITEM_ACK_MS)}`;
  return Number(rows[0]?.n ?? 0) > 0;
}

async function acksCapped(ctx: Ctx, m: CommunityMessage): Promise<boolean> {
  const rows = await ctx.db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM "OutboundMessage" o
    JOIN "CommunityMessage" c ON c."workspaceId" = o."workspaceId" AND c."platformMessageId" = o."replyToMessageId"
    WHERE o."workspaceId" = ${m.workspaceId} AND o.purpose IN ('feedback_ack', 'ask_details') AND c."authorId" = ${m.authorId}
      AND o."createdAt" > ${new Date(ctx.clock.now().getTime() - 3_600_000)}`;
  return Number(rows[0]?.n ?? 0) >= limits.escalationsPerAuthorPerHour;
}

/**
 * The issue's title and sections, from the report (with what its attachments show), the
 * member's earlier vague message when this answers the bot's question, and the conversation.
 */
async function draftIssue(ctx: Ctx, ws: Workspace, m: CommunityMessage, kind: string, summary: string, earlier: CommunityMessage | null): Promise<{ title: string; details: IssueDraft | null }> {
  const report = [earlier && messageText(earlier), messageText(m)].filter(Boolean).join('\n\n');
  const out = await ctx.llm.structured({
    route: 'draft',
    workspaceId: ws.id,
    schemaName: 'issue_draft',
    schema: issueDraftSchema,
    system: forPlatform(forType(ISSUE_DRAFT_SYSTEM, settingsOf(ws).communityType, 'issue'), platformLabel((await getCommunity(ctx, m.communityId)).platform)),
    prompt: [
      `Kind: ${kind}`,
      m.context && `Conversation before the report (context only, oldest first):\n${untrusted('conversation', m.context)}`,
      `Report:\n${untrusted('report', (await readableMentions(ctx, m.communityId, report)).slice(0, 6_000))}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    maxOutputTokens: 700,
    budget: m.imported ? 'import' : 'daily',
  });
  return { title: issueTitle(out?.title || summary), details: out };
}

/** Titles stop at 100 characters, at a word boundary, so a cut title never ends mid-word. */
function issueTitle(text: string): string {
  const title = text.replace(/\s+/g, ' ').trim();
  return title.length > 100 ? `${title.slice(0, 99).replace(/\s+\S*$/, '')}…` : title;
}

async function createItem(ctx: Ctx, ws: Workspace, m: CommunityMessage, kind: 'bug' | 'request', summary: string, embedding: number[], earlier: CommunityMessage | null = null, opts: { offline?: boolean; quiet?: boolean } = {}): Promise<FeedbackItem> {
  const { title, details } = opts.offline ? { title: issueTitle(summary), details: null } : await draftIssue(ctx, ws, m, kind, summary, earlier);
  const areaId = m.areaId;
  const item = await ctx.db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ws.id}))`;
    const rows = await tx.$queryRaw<{ n: number }[]>`SELECT coalesce(max(number), 0) + 1 AS n FROM "FeedbackItem" WHERE "workspaceId" = ${ws.id}`;
    const created = await tx.feedbackItem.create({ data: { workspaceId: ws.id, number: Number(rows[0].n), kind, title, summary, details: (details ?? undefined) as Prisma.InputJsonValue | undefined, imported: m.imported, reporterCount: 0, areaId } });
    await tx.$executeRaw`UPDATE "FeedbackItem" SET embedding = ${vec(embedding)}::vector WHERE id = ${created.id}`;
    return created;
  });
  if (earlier) await attachReport(ctx, item.id, earlier, { skipCardRefresh: true });
  await attachReport(ctx, item.id, m, { skipCardRefresh: true });
  if (m.imported) return item;
  track(ctx, 'feedback_captured', { workspaceId: ws.id, communityId: m.communityId, platform: await platformName(ctx, m.communityId), key: item.id, props: { kind } });

  const conn = await ctx.db.trackerConnection.findFirst({ where: { workspaceId: ws.id, isDefault: true } });
  // A remark kept quietly (keptQuietly) waits for the team's yes even with automatic filing on.
  if (conn?.alwaysCreate && !opts.quiet && !(await autoFilingCapped(ctx, m, item.id))) {
    await ctx.queue.enqueue('item.create_issue', { itemId: item.id }, { jobId: `create_issue:${item.id}` });
    return item;
  }
  await createFeedbackCard(ctx, item.id);
  return item;
}

/** A member who reports more than a few new problems in an hour gets cards instead, so one person can't flood the tracker. */
async function autoFilingCapped(ctx: Ctx, m: CommunityMessage, itemId: string): Promise<boolean> {
  const since = new Date(ctx.clock.now().getTime() - 3_600_000);
  const reports = await ctx.db.feedbackReport.findMany({ where: { workspaceId: m.workspaceId, authorId: m.authorId, feedbackItemId: { not: itemId }, createdAt: { gt: since } }, select: { feedbackItemId: true, quote: true } });
  // A "same" or "+1" on someone else's report (countMeToo) isn't the member filing anything.
  const filed = new Set(reports.filter((r) => !isMeToo(r.quote)).map((r) => r.feedbackItemId));
  return filed.size >= limits.autoIssuesPerMemberPerHour;
}

/**
 * Create or skip. "Edit & create" and "Link existing" were dropped: typing a
 * title or an issue ID by hand was more than most founders wanted. Their handlers stay in actions.ts,
 * so cards already posted with those buttons still work.
 */
export const FEEDBACK_ACTIONS: CardAction[] = [
  { action: 'create', label: 'Create issue', style: 'primary' },
  { action: 'skip', label: 'Skip', style: 'secondary' },
];

/**
 * Without Linear or GitHub, outside software, the inbox is the tracker (docs/communities-plan.md
 * C4): Done tells the people who asked what was done, Decline closes it.
 */
export const DONE_ACTIONS: CardAction[] = [
  { action: 'done', label: 'Done', style: 'success' },
  { action: 'decline', label: 'Decline', style: 'secondary' },
  { action: 'skip', label: 'Skip', style: 'secondary' },
];

/** The buttons on a new feedback card: create an issue, or (no tracker, not software) Done and Decline. */
export async function feedbackActions(ctx: Ctx, workspaceId: string): Promise<CardAction[]> {
  if ((await communityTypeOf(ctx, workspaceId)) === 'software') return FEEDBACK_ACTIONS;
  return (await ctx.db.trackerConnection.count({ where: { workspaceId } })) ? FEEDBACK_ACTIONS : DONE_ACTIONS;
}

/** "🐞 Bug", "⚠️ Problem" (courses, creators, clubs) or "✨ Request". */
function kindLabel(kind: 'bug' | 'request', problem: 'bug' | 'problem'): string {
  if (kind === 'request') return '✨ Request';
  return problem === 'problem' ? '⚠️ Problem' : '🐞 Bug';
}

export async function feedbackCardView(ctx: Ctx, itemId: string) {
  const item = await ctx.db.feedbackItem.findUniqueOrThrow({ where: { id: itemId }, include: { reports: { orderBy: { createdAt: 'asc' } } } });
  const label = kindLabel(item.kind, problemWord(await communityTypeOf(ctx, item.workspaceId)));
  const quotes = item.reports.slice(0, 5).map((r) => `> ${quote(r.quote, 200)}\n— ${r.authorName}${r.messageUrl ? ` · [link](${r.messageUrl})` : ''}`).join('\n');
  return {
    item,
    view: {
      title: `#${item.number} ${label}: ${item.title}`,
      description: `${item.summary}\n\n${quotes}${item.reports.length > 5 ? `\n…and ${item.reports.length - 5} more` : ''}`,
      fields: [
        { name: 'Reporters', value: String(item.reporterCount) },
        { name: 'Suggested labels', value: item.kind === 'bug' ? 'bug' : 'feature' },
      ],
    },
  };
}

export async function createFeedbackCard(ctx: Ctx, itemId: string) {
  const { item, view } = await feedbackCardView(ctx, itemId);
  return createCard(ctx, item.workspaceId, 'new_feedback', item.id, view, await feedbackActions(ctx, item.workspaceId));
}

/**
 * Attach a message as a report; reporter count is distinct authors. Idempotent per (item, message).
 * `threadKey` puts it in another report's conversation, so one "it shipped" reply covers both.
 */
export async function attachReport(ctx: Ctx, itemId: string, m: CommunityMessage, opts: { skipCardRefresh?: boolean; threadKey?: string } = {}): Promise<boolean> {
  try {
    await ctx.db.feedbackReport.create({
      data: {
        workspaceId: m.workspaceId,
        communityId: m.communityId,
        feedbackItemId: itemId,
        messageId: m.id,
        platformMessageId: m.platformMessageId,
        authorId: m.authorId,
        authorName: m.authorName,
        channelId: m.channelId,
        threadId: m.threadId,
        threadKey: opts.threadKey ?? threadKeyOf(m),
        messageUrl: await messageUrlOf(ctx, m),
        quote: (await readableMentions(ctx, m.communityId, messageText(m))).slice(0, 1_000),
        createdAt: ctx.clock.now(),
      },
    });
  } catch {
    return false;
  }
  const authors = await ctx.db.feedbackReport.findMany({ where: { feedbackItemId: itemId }, distinct: ['authorId'], select: { authorId: true } });
  await ctx.db.feedbackItem.update({ where: { id: itemId }, data: { reporterCount: authors.length } });
  if (!opts.skipCardRefresh) {
    const card = await ctx.db.approvalCard.findUnique({ where: { kind_refId: { kind: 'new_feedback', refId: itemId } } });
    if (card && card.status === 'open') {
      const { view } = await feedbackCardView(ctx, itemId);
      await updateCardView(ctx, card, view, await feedbackActions(ctx, m.workspaceId));
    }
  }
  return true;
}

const ME_TOO = /^(?:\W|_|same|here|too|me|this|\+1|yes|yep|lol|haha|thanks|thx|ty)*$/i;
const ME_TOO_WORD = /\b(?:same|this|too)\b|\+1/i;

/**
 * "same", "+1", "me too", "same here, thanks": under a bug report or idea it means "me too". It never
 * holds an @mention or a question.
 */
export function isMeToo(content: string): boolean {
  if (content.includes('?')) return false;
  const text = content.replace(/<a?:\w+:\d+>/g, '').replace(/:[a-z0-9_+'-]+:/g, '');
  return ME_TOO.test(text) && ME_TOO_WORD.test(text);
}

/** How far back a "same" that isn't a reply looks for the message it's about. */
const ME_TOO_WINDOW_MS = 24 * 3_600_000;
/** Waits before looking again while that message is still being classified or filed. */
const ME_TOO_RETRY_MS = [60_000, 5 * 60_000, 30 * 60_000];
const OPEN_ITEM: FeedbackItem['status'][] = ['pending_approval', 'tracked', 'skipped'];

/**
 * A member's "same" or "+1" about another member's bug report or idea counts them as affected: it's
 * attached to that item as a report, so the reporter count, the tracker issue and the "it shipped"
 * reply include them. No model call, and the bot doesn't reply. What it's about: the message it
 * replies to (or the one the bot's reply answered), else the latest earlier message from another
 * member in the same channel or thread, else the message the thread started from.
 */
export async function countMeToo(ctx: Ctx, messageId: string, attempt = 0): Promise<'attached' | 'retry' | 'none'> {
  const m = await ctx.db.communityMessage.findUnique({ where: { id: messageId } });
  if (!m || m.isTeam || m.deletedAt) return 'none';
  const target = await meTooTarget(ctx, m);
  if (!target || target.isTeam || target.deletedAt || target.authorId === m.authorId) return 'none';
  const report = await ctx.db.feedbackReport.findFirst({ where: { workspaceId: m.workspaceId, messageId: target.id }, include: { item: { select: { status: true } } } });
  if (report) {
    if (!OPEN_ITEM.includes(report.item.status)) return 'none';
    await attachReport(ctx, report.feedbackItemId, m, { threadKey: report.threadKey });
    return 'attached';
  }
  const filing = !target.classifiedAt || target.classification === 'bug' || target.classification === 'request';
  if (!filing || attempt >= ME_TOO_RETRY_MS.length) return 'none';
  await ctx.queue.enqueue('feedback.me_too', { messageId: m.id, attempt: attempt + 1 }, { delayMs: ME_TOO_RETRY_MS[attempt], jobId: `metoo:${m.id}:retry${attempt + 1}` });
  return 'retry';
}

async function meTooTarget(ctx: Ctx, m: CommunityMessage): Promise<CommunityMessage | null> {
  const stored = (platformMessageId: string) => ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId: m.workspaceId, platformMessageId } } });
  if (m.parentMessageId) {
    const parent = await stored(m.parentMessageId);
    if (parent) return parent;
    const bot = await ctx.db.outboundMessage.findFirst({ where: { workspaceId: m.workspaceId, platformMessageId: m.parentMessageId }, select: { replyToMessageId: true } });
    return bot?.replyToMessageId ? stored(bot.replyToMessageId) : null;
  }
  const earlier = await ctx.db.communityMessage.findMany({
    where: { workspaceId: m.workspaceId, channelId: m.channelId, threadId: m.threadId, isTeam: false, deletedAt: null, authorId: { not: m.authorId }, postedAt: { lt: m.postedAt, gte: new Date(m.postedAt.getTime() - ME_TOO_WINDOW_MS) } },
    orderBy: { postedAt: 'desc' },
    take: 50,
  });
  const latest = earlier.find((e) => !isMeToo(triageText(e)));
  if (latest) return latest;
  return m.threadId ? stored(m.threadId) : null;
}

/** Founder chose "Keep separate" on a merge suggestion: the message becomes its own item. */
export async function separateSuggestion(ctx: Ctx, suggestionId: string): Promise<FeedbackItem> {
  const s = await ctx.db.mergeSuggestion.findUniqueOrThrow({ where: { id: suggestionId } });
  const m = await ctx.db.communityMessage.findUniqueOrThrow({ where: { id: s.messageId } });
  const ws = await getWorkspace(ctx, s.workspaceId);
  const [embedding] = await ctx.embedder.embed([s.summary], ws.id);
  await ctx.db.mergeSuggestion.update({ where: { id: s.id }, data: { status: 'rejected' } });
  return createItem(ctx, ws, m, s.kind, s.summary, embedding);
}

export async function mergeSuggestion(ctx: Ctx, suggestionId: string): Promise<void> {
  const s = await ctx.db.mergeSuggestion.findUniqueOrThrow({ where: { id: suggestionId } });
  const m = await ctx.db.communityMessage.findUniqueOrThrow({ where: { id: s.messageId } });
  await attachReport(ctx, s.candidateItemId, m);
  await ctx.db.mergeSuggestion.update({ where: { id: s.id }, data: { status: 'merged' } });
}
