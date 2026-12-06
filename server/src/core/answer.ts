import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { brand } from '../config/brand';
import { limits } from '../config/limits';
import { logger } from '../config/logger';
import { modelFor } from '../config/models';
import { Prisma, type Answer, type CommunityMessage, type Escalation, type Workspace } from '../generated/prisma/client';
import type { ToolSpec } from '../ports';
import { track } from './analytics';
import { withinDailyBudget } from './budget';
import { isLive } from './billing';
import { createCard, decideCard, hostOf, quote, stripLinks, updateCardView } from './cards';
import type { Ctx } from './context';
import { messageText } from './attachments';
import { acknowledgeFeedback, feedbackAckLine, isMeToo, isPushback, messageUrlOf, needsDetails, replyTarget } from './feedback';
import { day, isTrivialReply, MEMORY_KIND_LABEL, urlsIn } from './memory';
import { queueOutbound } from './outbox';
import { profileLinks, profileText } from './profile';
import { forType, problemWord } from './communityTypes';
import { answerSchema, answerSystem, forPlatform, untrusted, type AnswerOutput } from './prompts';
import { inMembersLanguage } from './localize';
import { getCommunity, platformLabel, platformName, platformOf } from './community';
import { RELEASE_URL_PATTERN, retrieve, type Evidence } from './retrieval';
import { actorText } from './team';
import { vec } from './vectors';
import { audit, getWorkspace, settingsOf } from './workspace';

export interface KnownIssue {
  id: string;
  number: number;
  title: string;
  identifier: string | null;
  issueState: string | null;
  releaseTag: string | null;
  url: string | null;
  similarity: number;
}

/**
 * Read-only tool: feedback items similar to a query that have a tracker issue.
 * Items the team hasn't approved stay private, so they are never returned.
 */
export async function findKnownIssues(ctx: Ctx, workspaceId: string, query: string, areaId: string | null, minSimilarity = 0.6): Promise<KnownIssue[]> {
  const [embedding] = await ctx.embedder.embed([query], workspaceId);
  const rows = await ctx.db.$queryRaw<KnownIssue[]>`
    SELECT f.id, f.number, f.title, l.identifier, l.state AS "issueState", l."releaseTag", l.url,
           1 - (f.embedding <=> ${vec(embedding)}::vector) AS similarity
    FROM "FeedbackItem" f JOIN "LinkedIssue" l ON l."feedbackItemId" = f.id
    WHERE f."workspaceId" = ${workspaceId} AND (f."areaId" IS NULL OR f."areaId" = ${areaId}) AND f.embedding IS NOT NULL AND f.status <> 'skipped'
    ORDER BY f.embedding <=> ${vec(embedding)}::vector LIMIT 3`;
  return rows.filter((r) => Number(r.similarity) >= minSimilarity);
}

const releaseCache = new Map<string, { at: number; text: string }>();

async function latestReleasesText(ctx: Ctx, workspaceId: string): Promise<string> {
  const hit = releaseCache.get(workspaceId);
  if (hit && ctx.clock.now().getTime() - hit.at < 10 * 60_000) return hit.text;
  const conn = await ctx.db.trackerConnection.findFirst({ where: { workspaceId, provider: 'github' } });
  let text = '';
  if (conn) {
    try {
      const releases = (await ctx.trackers(conn).listReleases()).filter((r) => !r.draft && r.publishedAt).slice(0, 5);
      text = releases.map((r) => `${r.tag} (${r.publishedAt?.toISOString().slice(0, 10)}): ${r.name}\n${r.body.slice(0, 400)}`).join('\n\n');
    } catch {
      // Release notes are optional context; answer without them.
    }
  }
  releaseCache.set(workspaceId, { at: ctx.clock.now().getTime(), text });
  return text;
}


/** What an evidence item is and when it was said, so the model can tell current from outdated. */
function evidenceHeader(e: Evidence): string {
  if (e.kind === 'profile') return `Product profile (${e.title})`;
  if (e.release) return `Release notes: ${e.title}${e.url ? ` (${e.url})` : ''}${e.at ? ` · published ${day(e.at)}` : ''}`;
  if (e.kind === 'doc') {
    return [
      `Docs: ${e.title}${e.url ? ` (${e.url})` : ''}`,
      // An overridden section's date can be newer than the note that overrides it (the section was edited elsewhere), so it's left out.
      e.overriddenAt ? `OVERRIDDEN in part: a team note from ${day(e.overriddenAt)} says otherwise, and where they disagree the team note is current` : e.at && `in the docs since ${day(e.at)}`,
    ].filter(Boolean).join(' · ');
  }
  return [
    MEMORY_KIND_LABEL[e.memoryKind ?? 'team_fact'],
    e.at && `said ${day(e.at)}`,
    e.about && `about ${e.about}`,
    e.validUntil && `valid until ${day(e.validUntil)}`,
    e.expectedAt && `PLANNED for ${day(e.expectedAt)}: not released yet`,
    e.disputed && 'DISPUTED: the team said conflicting things about this, so do not answer from it',
  ].filter(Boolean).join(' · ');
}

const SOURCE_LABEL: Record<Evidence['kind'], string> = { doc: 'docs', memory: 'team memory', profile: 'product profile' };

function evidenceBlock(e: Evidence): string {
  return `[${e.id}] ${evidenceHeader(e)}\n${untrusted(SOURCE_LABEL[e.kind], e.text.slice(0, 2_500))}`;
}

/** Per-channel answer rate limit. Counted from the database, so it holds across processes. */
async function rateLimited(ctx: Ctx, ws: Workspace, channelId: string): Promise<boolean> {
  const settings = settingsOf(ws);
  const now = ctx.clock.now().getTime();
  const rows = await ctx.db.$queryRaw<{ recent: bigint; hour: bigint }[]>`
    SELECT count(*) FILTER (WHERE a."createdAt" > ${new Date(now - 30_000)}) AS recent,
           count(*) FILTER (WHERE a."createdAt" > ${new Date(now - 3_600_000)}) AS hour
    FROM "Answer" a JOIN "CommunityMessage" m ON m.id = a."messageId"
    WHERE a."workspaceId" = ${ws.id} AND m."channelId" = ${channelId} AND a.decision = 'posted'`;
  const r = rows[0];
  return Number(r?.recent ?? 0) >= settings.channelAnswersPer30s || Number(r?.hour ?? 0) >= settings.channelAnswersPerHour;
}

/** A chat reply is a sentence or two; anything longer is treated as the model escalating. */
const CHAT_MAX = 300;
/** A clarifying question is one short question. */
const CLARIFY_MAX = 280;
/** How long after the bot asks which platform the member's next message counts as their answer. */
export const CLARIFY_WINDOW_MS = 30 * 60_000;

export interface AnswerTrace {
  decision: 'posted' | 'escalated' | 'skipped';
  reason: string;
  answer?: string;
  citations?: string[];
  evidenceIds?: string[];
  topSimilarity?: number;
}

export interface CheckedLink {
  label: string;
  url: string;
  evidenceId: string;
}

/** A URL as written, without the angle brackets or the sentence's punctuation around it. */
function cleanUrl(url: string): string {
  return url.trim().replace(/^<|>$/g, '').replace(/[.,;:!?]+$/, '');
}

/** Where a cited item's page is this exact URL, or its text links to it: whole URLs only, so a cut-off one doesn't pass. */
function inEvidence(url: string, items: Evidence[]): boolean {
  const clean = cleanUrl(url);
  return /^https?:\/\//i.test(clean) && items.some((e) => e.url === clean || urlsIn(e.text).includes(clean));
}

/** A wallet or contract address in the reply that no cited evidence item contains word for word. */
function unbackedAddress(text: string, cited: Evidence[]): boolean {
  const said = cited.map((e) => e.text.toLowerCase()).join('\n');
  return (text.match(/\b0x[a-f0-9]{40}\b/gi) ?? []).some((a) => !said.includes(a.toLowerCase()));
}

/**
 * The model's links that point at a URL its evidence item contains word for word. Anything else
 * (an invented path on a trusted host, an id it wasn't given) is dropped.
 */
function checkLinks(links: AnswerOutput['links'], pool: Map<string, Evidence>): CheckedLink[] {
  const out = new Map<string, CheckedLink>();
  for (const l of links) {
    const e = pool.get(l.evidenceId);
    const url = cleanUrl(l.url);
    if (!e || out.has(url) || !inEvidence(url, [e])) continue;
    // The label is model-written text posted as is, so it may carry no link or markup of its own.
    const label = stripLinks(l.label).replace(/[[\]()<>*_`|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    out.set(url, { label: label || 'Link', url, evidenceId: e.id });
  }
  return [...out.values()].slice(0, 4);
}

/** Stores an answer may send people to, and the host of their links. */
const STORES = [
  { label: 'App Store', names: /\bapp store\b/i, host: 'apps.apple.com' },
  { label: 'Google Play', names: /\b(google play|play store)\b/i, host: 'play.google.com' },
];

/**
 * An answer that names a store ("it's on the App Store") but carries no link to it gets the one
 * link to that store its cited evidence contains, so the link never depends on the model
 * remembering to copy it.
 */
function withStoreLinks(text: string, cited: Evidence[], links: CheckedLink[]): CheckedLink[] {
  const out = [...links];
  for (const store of STORES) {
    if (!store.names.test(text) || out.some((l) => hostOf(l.url) === store.host)) continue;
    const found = cited.flatMap((e) => urlsIn(e.text).map((url) => ({ url, id: e.id }))).filter((f) => hostOf(f.url) === store.host);
    if (new Set(found.map((f) => f.url)).size === 1) out.push({ label: store.label, url: found[0].url, evidenceId: found[0].id });
  }
  return out.slice(0, 4);
}

/**
 * A message that only asks how to get the app, and nothing else: "How do I get the app", "where can
 * I download driftnote?", "how do i install it". Anchored on the whole message, so "do I need to
 * install the desktop app to use it on my phone?" isn't one.
 */
const ONLY_GET_THE_APP = /^(?:(?:hi|hey|hello|yo)\b[\s,!]*)?(?:(?:how|where)\s+(?:can|do|could|should)\s+i\s+(?:get|download|install|find)|(?:can|could)\s+(?:i|you)\s+(?:get|download|install|send|share)(?:\s+me)?)\s+(?:it|this|the\s+app|your\s+app|the\s+download(?:\s+link)?|the\s+link|the\s+[\w-]+\s+app|[\w-]+)(?:\s+app)?(?:\s+(?:pls|please|plz))?[\s?.!]*$/i;
/** Evidence about getting an app, not just mentioning a platform ("the iPhone sync bug"). */
const DOWNLOAD_WORDS = /\b(download|install|app store|google play|play store)\b/i;
const DOWNLOADS = [
  { name: 'iPhone', re: /\b(iphone|ipad|ios|app store)\b/i },
  { name: 'Android', re: /\b(android|apk|google play|play store)\b/i },
  { name: 'Mac', re: /\b(mac|macos)\b/i },
  { name: 'Windows', re: /\bwindows\b/i },
];

/**
 * A bare "how do I get the app?" when the evidence has a download for several platforms gets
 * "which one are you on?", whatever the model chose: it sometimes passes it to the team or lists
 * every platform instead, and the reply unlocks the one link they need. Only for a message that
 * asks nothing else (`ONLY_GET_THE_APP`), so the bot never asks which phone about something
 * download links don't answer. Null otherwise.
 */
function platformQuestion(words: string, pool: Evidence[]): { text: string; items: Evidence[] } | null {
  if (!ONLY_GET_THE_APP.test(words.trim()) || DOWNLOADS.some((d) => d.re.test(words))) return null;
  const downloads = pool.filter((e) => DOWNLOAD_WORDS.test(e.text));
  const named = DOWNLOADS.filter((d) => downloads.some((e) => d.re.test(e.text)));
  if (named.length < 2) return null;
  const items = downloads.filter((e) => named.some((d) => d.re.test(e.text))).slice(0, 4);
  const names = named.map((d) => d.name);
  return { text: `Which one are you on: ${names.slice(0, -1).join(', ')} or ${names.at(-1)}?`, items };
}

/**
 * A member says something was removed or changed, and the answer would tell them it wasn't. Only
 * the team's word or release notes can settle that, and only when no release is newer than them:
 * docs may simply not have caught up, which is how the bot once told a member how to turn on a
 * mode the latest release had removed.
 */
async function settlesChange(ctx: Ctx, workspaceId: string, cited: Evidence[]): Promise<boolean> {
  const word = cited.filter((e) => (e.kind === 'memory' || e.release) && e.at);
  if (!word.length) return false;
  const rows = await ctx.db.$queryRaw<{ at: Date | null }[]>`
    SELECT max(c."firstSeenAt") AS at FROM "Chunk" c JOIN "Document" d ON d.id = c."documentId"
    WHERE c."workspaceId" = ${workspaceId} AND d.url ~* ${RELEASE_URL_PATTERN}`;
  const latest = rows[0]?.at?.getTime() ?? 0;
  return word.some((e) => (e.at as Date).getTime() >= latest);
}

export interface Draft {
  ok: boolean;
  reason: string;
  text: string;
  citations: Evidence[];
  links: CheckedLink[];
  alreadyExists: boolean;
  confidence: string;
  notes: AnswerOutput['notes'];
  topSimilarity: number;
  pool: Evidence[];
  queries: string[];
}

/**
 * Pure answer step, shared by the live pipeline and the eval: retrieve, ask the
 * model with read-only tools, then apply every gate.
 * `searchFor` adds phrasings to search with (the classifier's rewrites); `report` is the member's
 * whole message when `question` is one part of it.
 */
/** `areaId` is the asking channel's area (docs/communities-plan.md § 6.6); left out, only everyone's knowledge is used. */
export async function draftAnswer(ctx: Ctx, ws: Workspace, question: string, opts: { conversation?: string; searchFor?: string[]; report?: string; platform?: string; allowClarify?: boolean; areaId?: string | null } = {}): Promise<Draft> {
  const settings = settingsOf(ws);
  const queries = [...new Set([question, ...(opts.searchFor ?? [])].map((q) => q.trim()).filter(Boolean))].slice(0, 6);
  const areaId = opts.areaId ?? null;
  const retrieval = await retrieve(ctx, ws.id, queries, 8, areaId);
  const evidence = [...retrieval.evidence];
  const links = await profileLinks(ctx, ws.id);
  if (links) evidence.push({ id: 'p:links', kind: 'profile', title: links.reviewed ? 'written by the team' : 'drafted from the docs, not reviewed by the team', url: null, text: links.text, similarity: 0, score: 0, at: links.at });
  const pool = new Map<string, Evidence>(evidence.map((e) => [e.id, e]));
  const knownIds = new Map<string, KnownIssue>();

  const tools: Record<string, ToolSpec> = {
    search_knowledge: {
      description: 'Search the product docs and saved team answers. Returns passages with ids you can cite.',
      input: z.object({ query: z.string().min(2).max(200) }),
      run: async (input) => {
        const more = await retrieve(ctx, ws.id, [String(input.query)], 5, areaId);
        for (const e of more.evidence) pool.set(e.id, e);
        return more.evidence.map((e) => ({ id: e.id, source: evidenceHeader(e), text: e.text.slice(0, 1_500) }));
      },
    },
    find_known_issue: {
      description: 'Look up bugs and requests the team already knows about, with their status.',
      input: z.object({ query: z.string().min(2).max(200) }),
      run: async (input) => {
        const found = await findKnownIssues(ctx, ws.id, String(input.query), areaId);
        for (const f of found) knownIds.set(`f:${f.id}`, f);
        // Issue numbers mean nothing to a member and can't be opened by most, so the model never sees them.
        return found.map((f) => ({ id: `f:${f.id}`, title: f.title, issueState: f.issueState, releasedIn: f.releaseTag }));
      },
    },
    latest_releases: {
      description: 'The latest published releases with their notes.',
      input: z.object({}),
      run: async () => ({ releases: (await latestReleasesText(ctx, ws.id)) || 'No release information available.' }),
    },
  };

  const profile = await profileText(ctx, ws.id);
  const out = await ctx.llm.structuredWithTools({
    route: 'answer',
    workspaceId: ws.id,
    schemaName: 'answer',
    schema: answerSchema,
    system: forPlatform(forType(answerSystem(profile.text, profile.reviewed, settings.botName), settings.communityType, 'answer'), opts.platform ?? 'Discord'),
    prompt: [
      `Today is ${day(ctx.clock.now())}.`,
      `Evidence:\n${evidence.map(evidenceBlock).join('\n\n') || '(none found)'}`,
      opts.conversation && `Conversation before the question (context only, oldest first):\n${untrusted('conversation', opts.conversation)}`,
      opts.report && opts.report.trim() !== question.trim() && `The member's full message, which this question is one part of (context only):\n${untrusted('community message', opts.report.slice(0, 3_000))}`,
      `Question:\n${untrusted('community question', question.slice(0, 3_000))}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    tools,
    maxSteps: 3,
    maxOutputTokens: 1_100,
  });

  const base = { topSimilarity: retrieval.topSimilarity, pool: [...pool.values()], queries };
  if (out) {
    // The model sometimes drops an id's "d:" or "m:" prefix; the bare id still names exactly one item it was given.
    const full = (id: string) => (pool.has(id) || knownIds.has(id) ? id : (['d', 'm', 'f'].map((p) => `${p}:${id}`).find((x) => pool.has(x) || knownIds.has(x)) ?? id));
    out.citations = out.citations.map(full);
    out.notes = out.notes.map((n) => ({ ...n, id: full(n.id) }));
    out.links = (out.links ?? []).map((l) => ({ ...l, evidenceId: full(l.evidenceId) }));
  }
  if (!out) return { ok: false, reason: 'no_output', text: '', citations: [], links: [], alreadyExists: false, confidence: 'low', notes: [], ...base };
  // Citation validation: every cited id must be evidence we actually supplied (rule: zero hallucinated citations).
  const checkedLinks = out.decision === 'answer' ? checkLinks(out.links ?? [], pool) : [];
  const cited = [...new Set([...out.citations, ...checkedLinks.map((l) => l.evidenceId)])];
  const supplied = (id: string) => pool.has(id) || knownIds.has(id);
  const valid = cited.filter(supplied);
  const invalid = cited.filter((id) => !supplied(id));
  const citedEvidence = valid.map((id) => pool.get(id)).filter((e): e is Evidence => Boolean(e));
  const knownCited = valid.some((id) => knownIds.has(id));
  const bestCitedSim = citedEvidence.reduce((m, e) => Math.max(m, e.similarity), knownCited ? 1 : 0);
  // The model's own reading notes: citing an item it judged to be about another scope, or out of date, is a contradiction.
  const misread = (e: Evidence) => out.notes.some((n) => n.id === e.id && (n.fits !== 'yes' || !n.current));
  const text = out.answer.trim();
  let reason = 'ok';
  if (out.decision === 'chat') {
    // Chat (a greeting, "who are you", a complaint) needs no evidence; the caller posts it only when the message was addressed to the bot.
    if (!text) reason = 'empty_answer';
    else if (text.length > CHAT_MAX) reason = 'chat_too_long';
    else if (settings.communityType === 'web3' && unbackedAddress(text, [])) reason = 'unbacked_address';
    else reason = 'chat';
  } else if (out.decision === 'clarify') {
    // Which platform or version? Asked once, in one short question backed by the items whose answers differ.
    if (opts.allowClarify === false) reason = 'clarify_again';
    else if (!text || text.length > CLARIFY_MAX || /https?:\/\//i.test(text) || !text.includes('?')) reason = 'clarify_invalid';
    // One cited item can show the difference (a download section listing every platform).
    else if (invalid.length || !citedEvidence.length || citedEvidence.some(misread)) reason = 'clarify_unsupported';
    else reason = 'clarify';
  } else if (out.decision !== 'answer') reason = 'model_escalated';
  else if (out.confidence !== 'high') reason = `confidence_${out.confidence}`;
  else if (!out.covered) reason = 'not_covered';
  else if (!text) reason = 'empty_answer';
  else if (invalid.length) reason = 'invalid_citation';
  else if (!valid.length) reason = 'no_citation';
  // A memory the team contradicted itself on goes to the team, whatever the model concluded.
  else if (citedEvidence.some((e) => e.disputed)) reason = 'disputed';
  else if (citedEvidence.some(misread)) reason = 'notes_mismatch';
  // In web3 a wrong address loses money: each one must be copied from what it cites.
  else if (settings.communityType === 'web3' && unbackedAddress(text, citedEvidence)) reason = 'unbacked_address';
  else if (Math.max(retrieval.topSimilarity, bestCitedSim) < settings.minRetrievalScore) reason = 'low_retrieval';
  // The member says it changed. An answer that says it didn't needs the team's word or release notes behind it; and when
  // nothing can be answered, they're told it may have changed rather than nothing.
  const change = out.change ?? 'no';
  if (change !== 'no' && !['chat', 'clarify', 'clarify_again', 'disputed'].includes(reason)) {
    const unsettled = change === 'denied' && !(await settlesChange(ctx, ws.id, citedEvidence));
    if (reason !== 'ok' || unsettled) reason = 'reported_change';
  }
  const ok = reason === 'ok';
  // The member's own words ("How do I get the app"), not the classifier's rewrite of something longer.
  const asked = opts.allowClarify !== false && !['chat', 'clarify', 'clarify_again', 'disputed'].includes(reason) ? platformQuestion(opts.report ?? question, [...pool.values()]) : null;
  if (asked) return { ok: false, reason: 'clarify', text: asked.text, citations: asked.items, links: [], alreadyExists: false, confidence: 'high', notes: out.notes, ...base };
  return {
    ok,
    reason,
    text,
    citations: out.decision === 'chat' ? [] : citedEvidence,
    links: ok ? withStoreLinks(text, citedEvidence, checkedLinks) : [],
    alreadyExists: ok && out.exists === 'yes',
    confidence: out.confidence,
    notes: out.notes,
    ...base,
  };
}

/**
 * The public reply: the answer with any URL that isn't word for word in its cited evidence removed,
 * the checked links under it, then the cited doc pages.
 */
export function renderAnswer(text: string, citations: Evidence[], links: CheckedLink[] = [], extra = ''): string {
  const urls = [...new Set(citations.filter((c) => c.kind === 'doc' && c.url).map((c) => c.url as string))].filter((u) => !links.some((l) => l.url === u)).slice(0, 3);
  const linkLines = links.length ? `\n${links.map((l) => `${l.label}: <${l.url}>`).join('\n')}` : '';
  const sources = urls.length ? `\n\nSources: ${urls.map((u) => `<${u}>`).join(' · ')}` : '';
  return `${stripLinks(text, (url) => inEvidence(url, citations))}${linkLines}${extra ? `\n\n${extra}` : ''}${sources}\n-# ${brand.botFooter}`;
}

/** A rate-limited question is retried every 30 seconds for about 5 minutes, then escalated, never dropped. */
const RATE_RETRY_MS = 30_000;
const RATE_RETRIES = 10;

const isReport = (m: Pick<CommunityMessage, 'classification'>) => m.classification === 'bug' || m.classification === 'request';
/** The strings in a JSON list column (questions, search phrasings, unanswered parts). */
const strings = (value: Prisma.JsonValue | null): string[] => (Array.isArray(value) ? value.filter((q): q is string => typeof q === 'string') : []);
const questionsOf = (m: Pick<CommunityMessage, 'questions'>) => strings(m.questions);

/** What `decide` stored in `Answer.trace` that its effects need again. */
const traceOf = (answer: Answer) => (answer.trace ?? {}) as { purpose?: 'answer' | 'clarify' | null; alreadyExists?: boolean };

interface Outcome {
  decision: 'posted' | 'escalated' | 'silent';
  reason: string;
  purpose?: 'answer' | 'clarify';
  draft?: Draft;
  unanswered?: string[];
  latencyMs?: number;
}

/**
 * Answer, ask which platform they mean, or stay quiet and pass the question to the team.
 * Never runs twice for one message: the decision is stored first, then its effects are queued
 * (`finishAnswer`), so a retry after a crash finishes them instead of drafting again. A request
 * comes here before it's filed, so something that already exists gets an answer and no issue.
 */
export async function answerMessage(ctx: Ctx, messageId: string, attempt = 0): Promise<AnswerTrace> {
  const m = await ctx.db.communityMessage.findUnique({ where: { id: messageId } });
  if (!m || m.imported || m.deletedAt) return { decision: 'skipped', reason: 'missing' };
  const existing = await ctx.db.answer.findUnique({ where: { messageId } });
  if (existing) {
    await finishAnswer(ctx, existing, m);
    return { decision: 'skipped', reason: 'already_handled' };
  }
  const ws = await getWorkspace(ctx, m.workspaceId);
  const settings = settingsOf(ws);
  const inAnswerChannel = settings.answerChannelIds.includes(m.channelId);
  const isQuestion = m.classification === 'question' || m.isQuestion;
  const request = m.classification === 'request';
  const parent = await repliedTo(ctx, m);
  // A reply to another member is for them ("do you use the API?"), unless it @mentions the bot.
  const toMember = parent?.kind === 'member' && !m.mentionedBot;
  const canPost = m.mentionedBot || (inAnswerChannel && (isQuestion || request) && !toMember);
  // A bug report in such a reply ("same crash for me, any fix?") is still filed and acknowledged, with nothing answered.
  if (toMember && m.classification === 'bug') return decide(ctx, ws, m, { decision: 'silent', reason: 'to_another_member' });
  if (!canPost && !request) return { decision: 'skipped', reason: toMember ? 'to_another_member' : 'not_in_answer_channel' };
  // A "same" or "+1" is counted on the report it's about (countMeToo in feedback.ts); there's nothing to answer.
  if (isMeToo(messageText(m))) return decide(ctx, ws, m, { decision: 'silent', reason: 'me_too' });
  // A reply to the bot that only acknowledges it ("thanks", "I know that") ends the exchange; another reply would be noise.
  // So does a member telling the bot it wasn't asked ("I didn't ask you to pass it on"): saying sorry would be one more reply.
  if ((parent?.kind === 'bot' && !parent.askedThem && isAcknowledgement(messageText(m))) || isPushback(messageText(m), m.mentionedBot)) {
    return decide(ctx, ws, m, { decision: 'silent', reason: 'acknowledgement' });
  }
  if (!(await withinDailyBudget(ctx, ws.id))) return decide(ctx, ws, m, { decision: 'silent', reason: 'budget' });
  if (!(await isLive(ctx, ws.id))) return decide(ctx, ws, m, { decision: 'silent', reason: 'plan' });
  if (canPost && (await rateLimited(ctx, ws, m.channelId))) {
    if (attempt >= RATE_RETRIES) return decide(ctx, ws, m, quiet(m, 'rate_limited'));
    await ctx.queue.enqueue('message.answer', { messageId, attempt: attempt + 1 }, { delayMs: RATE_RETRY_MS, jobId: `answer:${m.id}:retry${attempt + 1}` });
    return { decision: 'skipped', reason: 'rate_limited_retry' };
  }

  const questions = questionsOf(m);
  const platform = platformLabel((await getCommunity(ctx, m.communityId)).platform);
  const allowClarify = !(await clarifiedRecently(ctx, m));
  const areaId = m.areaId;
  const started = performance.now();
  // A follow-up ("is it on the play store?") is also searched for as the standalone question classification wrote, and as its other phrasings.
  // One question is drafted as the standalone question classification wrote ("ios app" → "Is there an iOS app?"), with the
  // message as context: for a report, the broken part isn't what they asked.
  const single = questions.length === 1 ? { question: questions[0], report: messageText(m) } : { question: messageText(m), report: undefined };
  const draft =
    questions.length >= 2
      ? await draftParts(ctx, ws, m, questions, platform, areaId)
      : { ...(await draftAnswer(ctx, ws, single.question, { conversation: m.context ?? '', searchFor: [...questions, ...strings(m.searchQueries)], report: single.report, platform, allowClarify, areaId })), unanswered: [] as string[] };
  const latencyMs = Math.round(performance.now() - started);

  // A request is answered only when it asks something or what it asks for already exists; otherwise it's just filed.
  const answers = draft.ok && (isQuestion || m.mentionedBot || draft.alreadyExists);
  // A vague bug report gets the question about what happened (in finishAnswer), not a chat reply.
  const chat = draft.reason === 'chat' && Boolean(draft.text) && m.mentionedBot && !(await needsDetails(ctx, m));
  // A bug report or request is filed and acknowledged, not held up by a question back.
  const clarify = draft.reason === 'clarify' && !isReport(m) && (isQuestion || m.mentionedBot);
  if (canPost && (answers || chat || clarify)) {
    return decide(ctx, ws, m, { decision: 'posted', reason: draft.reason, purpose: clarify ? 'clarify' : 'answer', draft, unanswered: draft.unanswered, latencyMs });
  }
  let why = draft.reason;
  if (!canPost) why = toMember ? 'to_another_member' : 'not_in_answer_channel';
  // A request that asked nothing gets no answer even when one passed the gates: it's filed instead.
  else if (draft.ok) why = 'not_asked';
  const base = quiet(m, why, draft.unanswered.length ? draft.unanswered : questions);
  return decide(ctx, ws, m, { ...base, draft, latencyMs });
}

/**
 * Phrases that only acknowledge, alone or together ("ok thanks!", "got it, makes sense"). Not
 * "yes" or "sure": those usually answer something the bot asked.
 */
const ACKNOWLEDGEMENTS = [
  'ok', 'okay', 'k', 'thanks', 'thank you', 'thx', 'ty', 'tysm', 'cheers', 'thanks a lot', 'thanks so much', 'thank you so much', 'thank you very much',
  'thanks for the help', 'thanks for the info', 'thanks for the answer', 'thanks for that', 'thank you for the help', 'much appreciated', 'appreciate it', 'appreciated',
  'got it', 'gotcha', 'i know', 'i know that', 'i know it', 'i knew that', 'knew that', 'makes sense', 'understood', 'i see', 'sounds good', 'all good',
  'no worries', 'np', 'yw', 'nvm', 'never mind', 'nevermind', 'perfect', 'great', 'nice', 'cool', 'awesome', 'noted', 'will do', 'alright', 'fair', 'fair enough',
  'lol', 'haha', '+1',
].sort((a, b) => b.length - a.length);

/**
 * A message that only acknowledges ("thanks", "I know that", an emoji). Anything more ("that's
 * wrong", "still broken", "Windows 11", "explain step 2") isn't one, and goes on as before.
 * Matched phrase by phrase from the start, longest first, so no input can make it slow.
 */
export function isAcknowledgement(text: string): boolean {
  let rest = text
    .toLowerCase()
    .replace(/<[@#!:a-z]*[\w-]*:?\d*>/g, ' ') // mentions and custom emoji
    .replace(/(^|\s)@[\w.]+/g, ' ') // @username, as Telegram shows it
    .replace(/:[a-z0-9_+'-]+:/g, ' ') // :shortcode: emoji
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]/gu, ' ')
    .replace(/(^|\s)[:;=]-?[)(dp3]+(?=\s|$)/g, ' ') // :) ;-) :D
    .replace(/\bk{2,}\b/g, 'k')
    .replace(/\b(?:ha){2,}h?\b/g, 'haha')
    .replace(/\blo+l\b/g, 'lol')
    .replace(/[\s,.!~]+/g, ' ')
    .trim();
  while (rest) {
    const phrase = ACKNOWLEDGEMENTS.find((p) => rest === p || rest.startsWith(`${p} `));
    if (!phrase) return false;
    rest = rest.slice(phrase.length).trim();
  }
  return true;
}

/**
 * Whose message this one replies to: the bot's (and whether it asked them something: "which
 * platform?", "what happened?", or any post ending in a question), or another community member's.
 * Null for no reply, a reply to their own message or the team's, and a message the product didn't
 * store. On Slack a reply in a thread points at whoever started it, not at a person being
 * answered, so only the bot's posts count.
 */
async function repliedTo(ctx: Ctx, m: CommunityMessage): Promise<{ kind: 'bot'; askedThem: boolean } | { kind: 'member' } | null> {
  if (!m.parentMessageId) return null;
  const post = await ctx.db.outboundMessage.findFirst({ where: { workspaceId: m.workspaceId, platformMessageId: m.parentMessageId }, select: { purpose: true, content: true } });
  if (post) {
    const said = post.content.split('\n').filter((l) => !l.startsWith('-# ')).join('\n').trim();
    return { kind: 'bot', askedThem: post.purpose === 'clarify' || post.purpose === 'ask_details' || said.endsWith('?') };
  }
  const { platform } = await platformOf(ctx, m.communityId);
  if (platform.capabilities.replies === 'thread') return null;
  const other = await ctx.db.communityMessage.findUnique({ where: { workspaceId_platformMessageId: { workspaceId: m.workspaceId, platformMessageId: m.parentMessageId } }, select: { authorId: true, isTeam: true } });
  return other && !other.isTeam && other.authorId !== m.authorId ? { kind: 'member' } : null;
}

/**
 * No public answer. A real question escalates to the team, with a short public note when the
 * bot was @mentioned. A bug report or request that asks something escalates its questions too,
 * and its one-line acknowledgement says so. Anything else (a ping the model didn't chat back to,
 * chat that wasn't addressed to the bot) stays silent.
 */
function quiet(m: CommunityMessage, reason: string, unanswered: string[] = questionsOf(m)): Outcome {
  const asks = m.classification === 'question' || (isReport(m) && m.isQuestion && unanswered.length > 0);
  const escalate = asks && !['chat', 'not_in_answer_channel', 'to_another_member', 'budget'].includes(reason);
  return { decision: escalate ? 'escalated' : 'silent', reason, unanswered: escalate && isReport(m) ? unanswered : [] };
}

/** Store the decision, then queue its effects. */
async function decide(ctx: Ctx, ws: Workspace, m: CommunityMessage, o: Outcome): Promise<AnswerTrace> {
  const d = o.draft;
  const posted = o.decision === 'posted';
  // Escalations are capped per member, so one person can't flood the channel with replies or the team with cards.
  const decision = o.decision === 'escalated' && (await authorEscalationsCapped(ctx, ws, m)) ? 'silent' : o.decision;
  let reply: string | null = null;
  if (posted && d) {
    const report = isReport(m) && o.purpose === 'answer' && !(m.classification === 'request' && d.alreadyExists) && !(await needsDetails(ctx, m));
    // A report that also asked something gets one reply: the answer, then the acknowledgement.
    const ack = report ? await inMembersLanguage(ctx, ws.id, feedbackAckLine(m.classification === 'bug' ? problemWord(settingsOf(ws).communityType) : 'request', o.unanswered?.length ?? 0), messageText(m)) : '';
    // A clarifying question carries no links or sources; the answer to the follow-up will.
    reply = o.purpose === 'clarify' ? renderAnswer(d.text, []) : renderAnswer(d.text, d.citations, d.links, ack);
  }
  let answer: Answer;
  try {
    answer = await ctx.db.answer.create({
      data: {
        workspaceId: ws.id,
        messageId: m.id,
        createdAt: ctx.clock.now(),
        decision,
        reason: o.reason,
        text: posted ? (d?.text ?? null) : null,
        reply,
        citations: (posted ? (d?.citations ?? []) : []).map((c) => ({ id: c.id, url: c.url, title: c.title })),
        confidence: d?.confidence ?? 'low',
        retrievalTopScore: d?.topSimilarity ?? 0,
        unanswered: o.unanswered ?? [],
        trace: {
          purpose: o.purpose ?? null,
          queries: d?.queries ?? [],
          evidence: (d?.pool ?? []).map((e) => ({ id: e.id, similarity: Number(e.similarity.toFixed(3)), score: Number(e.score.toFixed(4)) })),
          notes: d?.notes ?? [],
          links: d?.links ?? [],
          // Only a request can turn out to exist already; a bug report that asks about an existing setting is still a bug.
          alreadyExists: m.classification === 'request' && (d?.alreadyExists ?? false),
          // What the model drafted when it wasn't posted, to see why from the database.
          draft: posted ? null : (d?.text ?? null),
          model: modelFor('answer'),
          latencyMs: o.latencyMs ?? null,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    track(ctx, 'answer_decided', { workspaceId: ws.id, communityId: m.communityId, platform: await platformName(ctx, m.communityId), key: answer.id, props: { decision, citations: posted ? (d?.citations.length ?? 0) : 0, latency_ms: o.latencyMs, mentioned_bot: m.mentionedBot } });
    if (o.reason === 'budget') track(ctx, 'ai_budget_blocked', { workspaceId: ws.id, key: answer.id, props: { route: 'answer' } });
  } catch (err) {
    // Another run of this job decided first; finish what it decided.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    answer = await ctx.db.answer.findUniqueOrThrow({ where: { messageId: m.id } });
  }
  await finishAnswer(ctx, answer, m);
  return { decision: decision === 'silent' ? 'skipped' : decision, reason: o.reason, answer: d?.text, citations: d?.citations.map((c) => c.id), topSimilarity: d?.topSimilarity };
}

/**
 * Queue every effect of a stored decision. Each one is idempotent (outbox keys, one escalation
 * per message, cards by reference), so running this again after a crash only adds what's missing.
 */
export async function finishAnswer(ctx: Ctx, answer: Answer, m: CommunityMessage): Promise<void> {
  if (!answer.completedAt) {
    // Over the daily budget the bot goes quiet: the decision is recorded and nothing is posted.
    if (answer.reason !== 'budget') await queueEffects(ctx, answer, m);
    await ctx.db.answer.update({ where: { id: answer.id }, data: { completedAt: ctx.clock.now() } });
  }
  await fileRequest(ctx, m, answer);
}

async function queueEffects(ctx: Ctx, answer: Answer, m: CommunityMessage): Promise<void> {
  const ws = await getWorkspace(ctx, m.workspaceId);
  const unanswered = strings(answer.unanswered);
  const trace = traceOf(answer);
  if (answer.decision === 'posted' && answer.reply) {
    const outbound = await queueOutbound(ctx, { workspaceId: ws.id, key: `answer:${m.id}`, purpose: trace.purpose === 'clarify' ? 'clarify' : 'answer', ...replyTarget(m), content: answer.reply });
    if (!answer.outboundId) await ctx.db.answer.update({ where: { id: answer.id }, data: { outboundId: outbound.id } });
    if (unanswered.length) await escalateQuestion(ctx, ws, m, 'partly answered', unanswered);
    // A vague report's question about what happened goes under the answer, unless what it asked for already exists.
    if (isReport(m) && !trace.alreadyExists && (await needsDetails(ctx, m))) await acknowledgeFeedback(ctx, m);
    return;
  }
  if (answer.decision === 'posted') return;
  // Only bug reports get one here; a request is acknowledged once it's filed (handleFeedback).
  if (m.classification === 'bug') await acknowledgeFeedback(ctx, m, { questions: answer.decision === 'escalated' ? unanswered.length || 1 : 0 });
  if (answer.decision !== 'escalated') return;
  // A member who says something changed is told it was passed on wherever the bot may answer, so the report isn't met with silence.
  const changed = answer.reason === 'reported_change';
  if ((m.mentionedBot || changed) && !isReport(m)) {
    await queueOutbound(ctx, { workspaceId: ws.id, key: `flagged:${m.id}`, purpose: 'flagged', ...replyTarget(m), content: `${await inMembersLanguage(ctx, ws.id, changed ? CHANGED_REPLY : FLAGGED_REPLY, messageText(m))}\n-# ${brand.botFooter}` });
  }
  await escalateQuestion(ctx, ws, m, answer.reason ?? 'not_covered', unanswered);
}

/**
 * A request is filed after the answer step: unless the member got an answer showing that what they
 * asked for already exists, in which case it was a question all along. In a channel the bot only
 * reads nobody sees that answer, so the request is filed and the team can skip it if it exists.
 */
async function fileRequest(ctx: Ctx, m: CommunityMessage, answer: Answer): Promise<void> {
  if (m.classification !== 'request') return;
  if (answer.decision === 'posted' && traceOf(answer).alreadyExists) {
    await ctx.db.communityMessage.update({ where: { id: m.id }, data: { classification: 'question', isQuestion: true } });
    return;
  }
  await ctx.queue.enqueue('feedback.match', { messageId: m.id }, { jobId: `feedback:${m.id}` });
}

/** The answer job failed every retry (the model was unreachable): pass the question to the team rather than drop it. */
export async function answerExhausted(ctx: Ctx, messageId: string): Promise<void> {
  const m = await ctx.db.communityMessage.findUnique({ where: { id: messageId } });
  if (!m || m.imported || m.deletedAt) return;
  const existing = await ctx.db.answer.findUnique({ where: { messageId } });
  if (existing) return finishAnswer(ctx, existing, m);
  await decide(ctx, await getWorkspace(ctx, m.workspaceId), m, quiet(m, 'model_error'));
}

type Place = Pick<CommunityMessage, 'workspaceId' | 'authorId' | 'channelId' | 'threadId'> & { postedAt: Date };

/**
 * The bot asked this member which platform they mean, in this channel or thread, within the last
 * half hour. With `unanswered`, only while they haven't written anything since: their next
 * message is their answer, the ones after it are ordinary chat.
 */
export async function clarifiedRecently(ctx: Ctx, m: Place, opts: { unanswered?: boolean } = {}): Promise<boolean> {
  const since = new Date(m.postedAt.getTime() - CLARIFY_WINDOW_MS);
  const rows = await ctx.db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM "OutboundMessage" o
    JOIN "CommunityMessage" c ON c."workspaceId" = o."workspaceId" AND c."platformMessageId" = o."replyToMessageId"
    WHERE o."workspaceId" = ${m.workspaceId} AND o.purpose = 'clarify' AND o."createdAt" > ${since} AND o."createdAt" <= ${m.postedAt}
      AND c."authorId" = ${m.authorId} AND c."channelId" = ${m.channelId} AND coalesce(c."threadId", '') = ${m.threadId ?? ''}
      AND (${!opts.unanswered} OR NOT EXISTS (
        SELECT 1 FROM "CommunityMessage" later
        WHERE later."workspaceId" = c."workspaceId" AND later."authorId" = c."authorId" AND later."channelId" = c."channelId"
          AND coalesce(later."threadId", '') = coalesce(c."threadId", '') AND later."postedAt" > o."createdAt" AND later."postedAt" < ${m.postedAt}))`;
  return Number(rows[0]?.n ?? 0) > 0;
}

type PartsDraft = Draft & { unanswered: string[] };

/**
 * Several questions in one message: draft each on its own, with the whole message and the
 * conversation as context. The reply covers the parts drafted with confidence and says the rest
 * went to the team; `unanswered` lists those for the card.
 */
async function draftParts(ctx: Ctx, ws: Workspace, m: CommunityMessage, questions: string[], platform: string, areaId: string | null): Promise<PartsDraft> {
  const drafts: { question: string; draft: Draft }[] = [];
  for (const question of questions) drafts.push({ question, draft: await draftAnswer(ctx, ws, question, { platform, conversation: m.context ?? '', report: messageText(m), allowClarify: false, areaId }) });
  const answered = drafts.filter((d) => d.draft.ok);
  const unanswered = drafts.filter((d) => !d.draft.ok).map((d) => d.question);
  const topSimilarity = Math.max(0, ...drafts.map((d) => d.draft.topSimilarity));
  const pool = [...new Map(drafts.flatMap((d) => d.draft.pool).map((e) => [e.id, e])).values()];
  const queries = [...new Set(drafts.flatMap((d) => d.draft.queries))];
  const notes = drafts.flatMap((d) => d.draft.notes);
  if (!answered.length) return { ok: false, reason: drafts[0].draft.reason, text: '', citations: [], links: [], alreadyExists: false, confidence: 'low', notes, topSimilarity, pool, queries, unanswered };
  const citations = [...new Map(answered.flatMap((d) => d.draft.citations).map((c) => [c.id, c])).values()];
  const links = [...new Map(answered.flatMap((d) => d.draft.links).map((l) => [l.url, l])).values()].slice(0, 4);
  // One reply as a person would write it: each answer names what it's about, so no headings restating the questions.
  const parts = answered.map((d) => d.draft.text);
  // Name what went to the team, so "Yes" can't read as an answer to it too. A report's acknowledgement line already says where its questions went.
  if (unanswered.length && !isReport(m)) {
    // Only the fixed sentence is translated; the member's own questions follow it as they wrote them, so their words
    // never reach the translation prompt as text to follow (rule 1).
    const note = await inMembersLanguage(ctx, ws.id, `I'm not sure about your other ${unanswered.length === 1 ? 'question' : 'questions'}, so I've passed ${unanswered.length === 1 ? 'it' : 'them'} to the team`, messageText(m));
    parts.push(`${note}: ${unanswered.map((q) => `“${q}”`).join(' ')}`);
  }
  // One part showing that something exists says nothing about the rest of the message, so a multi-part request is still filed.
  return { ok: true, reason: 'ok', text: parts.join('\n\n'), citations, links, alreadyExists: false, confidence: 'high', notes, topSimilarity, pool, queries, unanswered };
}

const FLAGGED_REPLY = "I'm not sure about this one, so I've passed it to the team.";
const CHANGED_REPLY = "That may have changed in a recent update. I've flagged it to the team.";

async function authorEscalationsCapped(ctx: Ctx, ws: Workspace, m: CommunityMessage): Promise<boolean> {
  const rows = await ctx.db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM "Answer" a JOIN "CommunityMessage" m ON m.id = a."messageId"
    WHERE a."workspaceId" = ${ws.id} AND m."authorId" = ${m.authorId} AND a.decision = 'escalated'
      AND a."createdAt" > ${new Date(ctx.clock.now().getTime() - 3_600_000)}`;
  return Number(rows[0]?.n ?? 0) >= limits.escalationsPerAuthorPerHour;
}

/** Why a question came to the team, in the founder's words rather than the pipeline's. */
function whyEscalated(reason: string): string {
  if (reason === 'disputed') return 'Your team said different things about this. Settle it in the inbox and the bot can answer next time.';
  if (reason === 'partly answered') return 'It answered the rest of the message, but not this part.';
  if (reason.startsWith('confidence_')) return "It wasn't sure enough of its answer.";
  if (reason === 'notes_mismatch') return 'What it found is about a different platform, plan or time, so it didn\'t answer.';
  if (reason === 'clarify') return "It doesn't say which platform or version, and the answer differs for each.";
  if (reason.startsWith('clarify_')) return "The question wasn't clear about which platform or version, and asking didn't settle it.";
  if (reason === 'reported_change') return "The member says this was removed or changed, and nothing newer than your docs confirms either way. Your answer here teaches the bot what's current.";
  if (reason === 'model_error') return 'The AI model was unavailable, so it couldn\'t answer.';
  if (['not_covered', 'model_escalated', 'low_retrieval', 'no_citation', 'empty_answer', 'no_output'].includes(reason)) return "Your docs and team notes don't cover it.";
  if (reason.startsWith('rate_limited')) return 'Too many questions at once, so it passed this one to you.';
  return "It couldn't back an answer with your docs.";
}

export async function escalateQuestion(ctx: Ctx, ws: Workspace, m: CommunityMessage, reason: string, unanswered: string[] = []): Promise<void> {
  // One card per question: a copy of a question the person asked moments ago shares its card and outcome.
  const existing = await ctx.db.escalation.findUnique({ where: { messageId: m.id } });
  if (!existing) {
    const first = (await repeatEscalations(ctx, m))[0]?.esc;
    if (first) {
      await ctx.db.escalation.upsert({ where: { messageId: m.id }, create: { workspaceId: ws.id, messageId: m.id, status: first.status, cardId: first.cardId, answerText: first.answerText, answeredBy: first.answeredBy }, update: {} });
      return;
    }
  } else if (existing.cardId && (await ctx.db.approvalCard.findUnique({ where: { id: existing.cardId } }))?.refId !== existing.id) {
    return;
  }
  const esc = await ctx.db.escalation.upsert({ where: { messageId: m.id }, create: { workspaceId: ws.id, messageId: m.id }, update: {} });
  const url = await messageUrlOf(ctx, m);
  const label = platformLabel((await getCommunity(ctx, m.communityId)).platform);
  const card = await createCard(
    ctx,
    ws.id,
    'escalation',
    esc.id,
    {
      title: isReport(m) ? 'Questions in a report the bot filed' : "A question the bot couldn't answer",
      description: `> ${quote(messageText(m), 600)}`,
      fields: [
        { name: 'Asked by', value: url ? `${m.authorName} · [open in ${label}](${url})` : `${m.authorName} in ${label}` },
        { name: "Why the bot didn't answer", value: whyEscalated(reason) },
        ...(unanswered.length ? [{ name: 'Still unanswered', value: unanswered.map((q) => `• ${q}`).join('\n').slice(0, 1_000) }] : []),
      ],
      footer: 'Answer it: your answer is posted in the thread as the team, and the bot remembers it for next time.',
    },
    [
      { action: 'answer', label: 'Answer it', style: 'primary' },
      { action: 'save', label: "Save, don't reply", style: 'secondary' },
      { action: 'dismiss', label: 'Ignore', style: 'secondary' },
    ],
  );
  if (esc.cardId !== card.id) await ctx.db.escalation.update({ where: { id: esc.id }, data: { cardId: card.id } });
}

/**
 * Founder answered an escalation from the card (A2): post now, save a verified memory. With
 * `post: false` (an old question, or one already handled elsewhere) only the memory is saved and
 * nothing is posted in the thread.
 */
export async function answerEscalation(ctx: Ctx, escalationId: string, text: string, by: string, viaCardId?: string, opts: { post?: boolean } = {}): Promise<boolean> {
  const post = opts.post !== false;
  const esc = await ctx.db.escalation.findUniqueOrThrow({ where: { id: escalationId } });
  if (viaCardId && !(await decideCard(ctx, viaCardId, 'answered', by))) return false;
  const m = await ctx.db.communityMessage.findUniqueOrThrow({ where: { id: esc.messageId } });
  const ws = await getWorkspace(ctx, m.workspaceId);
  const answerText = text.trim();
  if (post) await queueOutbound(ctx, {
    workspaceId: ws.id,
    key: `team_answer:${esc.id}`,
    purpose: 'team_answer',
    ...replyTarget(m),
    content: `<@${m.authorId}> **${brand.teamReplyLabel}:** ${answerText}`,
    allowedUserIds: [m.authorId],
  });
  // The answer was posted where the question was asked, so "here" means that channel.
  await queueLearning(ctx, `learn:escalation:${esc.id}`, { workspaceId: ws.id, kind: 'verified_answer', teamText: answerText, memberQuestion: messageText(m), communityId: m.communityId, channelId: m.channelId, threadId: m.threadId, sourceAt: ctx.clock.now().toISOString(), sourceMessageUrl: await messageUrlOf(ctx, m), sourceMessageId: m.id, by, escalationId: esc.id });
  await ctx.db.escalation.update({ where: { id: esc.id }, data: { status: 'answered', answerText, answeredBy: by } });
  await audit(ctx, ws.id, by, post ? 'escalation.answered' : 'escalation.saved', esc.id);
  if (esc.cardId) {
    const card = await ctx.db.approvalCard.findUniqueOrThrow({ where: { id: esc.cardId } });
    await updateCardView(ctx, card, {
      title: post ? '✅ Answered' : '✅ Saved, not posted',
      description: `> ${quote(messageText(m), 300)}\n\n**${post ? 'Answer' : 'Saved'}:** ${quote(text, 600)}`,
      fields: [{ name: 'By', value: await actorText(ctx, by) }],
      footer: post ? 'The bot learns from this answer' : 'Nothing was posted in the thread. The bot learns from this answer.',
    });
  }
  await closeRepeats(ctx, esc.id, m, answerText, by, 'answered');
  return true;
}

/** The question's words without mentions, punctuation or case, so "@bot, same question" matches "Same question?". */
function sameQuestionKey(m: Pick<CommunityMessage, 'content'>): string {
  return m.content
    .replace(/<@[!&]?[\w.-]+>/g, ' ')
    .replace(/(^|\s)@\w+/g, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** How far apart two posts of the same words by the same person still count as one question. */
const REPEAT_WINDOW_MS = 24 * 60 * 60_000;

/**
 * Escalations of the same question from the same person in the same community, oldest first.
 * Members often post a question twice, the second time with an @mention when the bot stays quiet,
 * or paste it into several channels at once; every copy shares the first one's card.
 */
async function repeatEscalations(ctx: Ctx, m: CommunityMessage): Promise<{ esc: Escalation; copy: CommunityMessage }[]> {
  const key = sameQuestionKey(m);
  if (!key) return [];
  const nearby = await ctx.db.communityMessage.findMany({
    where: {
      workspaceId: m.workspaceId,
      communityId: m.communityId,
      authorId: m.authorId,
      id: { not: m.id },
      postedAt: { gte: new Date(m.postedAt.getTime() - REPEAT_WINDOW_MS), lte: new Date(m.postedAt.getTime() + REPEAT_WINDOW_MS) },
    },
  });
  const copies = new Map(nearby.filter((c) => sameQuestionKey(c) === key).map((c) => [c.id, c]));
  if (!copies.size) return [];
  const escalations = await ctx.db.escalation.findMany({ where: { workspaceId: m.workspaceId, messageId: { in: [...copies.keys()] } }, orderBy: { createdAt: 'asc' } });
  return escalations.map((esc) => ({ esc, copy: copies.get(esc.messageId)! }));
}

/**
 * Answering a question answers its copies: their escalations close, and a card of their own (from
 * before copies shared one) closes too, without a second post in the thread. Best effort, since
 * the answer is already posted.
 */
async function closeRepeats(ctx: Ctx, answeredId: string, m: CommunityMessage, answerText: string, by: string, decision: 'answered' | 'answered_in_chat'): Promise<void> {
  try {
    for (const { esc, copy } of await repeatEscalations(ctx, m)) {
      if (esc.id === answeredId || esc.status !== 'open') continue;
      const closed = await ctx.db.escalation.updateMany({ where: { id: esc.id, status: 'open' }, data: { status: 'answered', answerText, answeredBy: by } });
      if (!closed.count) continue;
      await audit(ctx, m.workspaceId, by, 'escalation.answered', esc.id);
      if (esc.cardId && (await decideCard(ctx, esc.cardId, decision, by))) {
        const card = await ctx.db.approvalCard.findUniqueOrThrow({ where: { id: esc.cardId } });
        await updateCardView(ctx, card, { title: '✅ Answered', description: `> ${quote(messageText(copy), 300)}\n\n**Answer:** ${quote(answerText, 600)}`, fields: [{ name: 'Note', value: 'Asked twice. The answer went to the other message.' }], footer: 'The bot learns from this answer' });
      }
    }
  } catch (err) {
    logger.warn({ escalationId: answeredId, err: String(err) }, 'closing repeated questions failed');
  }
}

/**
 * Learning from the team runs as a job (`memory.learn`): the writer and referee take a few
 * seconds, and posting the team's answer shouldn't wait for them.
 */
async function queueLearning(ctx: Ctx, jobId: string, payload: Record<string, unknown>): Promise<void> {
  await ctx.queue.enqueue('memory.learn', payload, { jobId });
}

/**
 * A team member replied in the community to an unanswered question. However
 * short ("yes, $15", a bare store link), the reply goes to the writer with the question as
 * context; the writer decides whether it's lasting. Thanks, ok or emoji alone are skipped.
 */
export async function learnFromTeamReply(ctx: Ctx, teamMsg: CommunityMessage, question: CommunityMessage): Promise<boolean> {
  const ws = await getWorkspace(ctx, teamMsg.workspaceId);
  const existingAnswer = await ctx.db.answer.findUnique({ where: { messageId: question.id } });
  const esc = await ctx.db.escalation.findUnique({ where: { messageId: question.id } });
  const unanswered = (esc && esc.status === 'open') || (existingAnswer && existingAnswer.decision !== 'posted') || (!existingAnswer && question.classification === 'question');
  if (!unanswered || isTrivialReply(teamMsg.content)) return false;
  const openEscalation = esc && esc.status === 'open' ? esc : null;
  await queueLearning(ctx, `learn:reply:${teamMsg.id}`, {
    workspaceId: ws.id,
    kind: 'verified_answer',
    teamText: teamMsg.content.trim(),
    memberQuestion: messageText(question),
    communityId: teamMsg.communityId,
    channelId: teamMsg.channelId,
    threadId: teamMsg.threadId,
    sourceAt: teamMsg.postedAt.toISOString(),
    sourceMessageUrl: await messageUrlOf(ctx, teamMsg),
    sourceMessageId: teamMsg.id,
    by: teamMsg.authorId,
    escalationId: openEscalation?.id ?? null,
  });
  if (openEscalation) {
    await ctx.db.escalation.update({ where: { id: openEscalation.id }, data: { status: 'answered', answerText: teamMsg.content, answeredBy: teamMsg.authorId } });
    if (openEscalation.cardId && (await decideCard(ctx, openEscalation.cardId, 'answered_in_chat', teamMsg.authorId))) {
      const card = await ctx.db.approvalCard.findUniqueOrThrow({ where: { id: openEscalation.cardId } });
      await updateCardView(ctx, card, { title: '✅ Answered in chat', description: `> ${quote(messageText(question), 300)}\n\n**${teamMsg.authorName}:** ${quote(teamMsg.content, 600)}`, fields: [], footer: 'The bot learns from this answer' });
    }
    await closeRepeats(ctx, openEscalation.id, question, teamMsg.content, teamMsg.authorId, 'answered_in_chat');
  }
  return true;
}

/** Correction from the dashboard answer log: learned as a fact the team wrote on purpose. */
export async function correctAnswer(ctx: Ctx, workspaceId: string, answerId: string, correction: string, by: string): Promise<void> {
  const answer = await ctx.db.answer.findFirstOrThrow({ where: { id: answerId, workspaceId } });
  const m = await ctx.db.communityMessage.findUniqueOrThrow({ where: { id: answer.messageId } });
  const now = ctx.clock.now();
  // One job per correction: two saved in the same millisecond (or under the simulator's still clock) must both be learned.
  await queueLearning(ctx, `learn:correction:${answerId}:${randomUUID()}`, {
    workspaceId,
    kind: 'correction',
    teamText: correction.trim(),
    memberQuestion: messageText(m),
    communityId: m.communityId,
    channelId: m.channelId,
    threadId: m.threadId,
    sourceAt: now.toISOString(),
    sourceMessageUrl: await messageUrlOf(ctx, m),
    sourceMessageId: m.id,
    by,
    answerId,
    deliberate: true,
  });
  await ctx.db.answer.update({ where: { id: answerId }, data: { correctedAt: now } });
  await audit(ctx, workspaceId, by, 'answer.corrected', answerId);
}

const REACTION_FIELDS = new Map<string, 'thumbsUp' | 'thumbsDown'>([['👍', 'thumbsUp'], ['👎', 'thumbsDown']]);

/** 👍/👎 on a bot answer, in the community it was posted in. */
export async function onReaction(ctx: Ctx, communityId: string, messageId: string, emoji: string, delta: 1 | -1): Promise<void> {
  const field = REACTION_FIELDS.get(emoji);
  if (!field) return;
  const outbound = await ctx.db.outboundMessage.findFirst({ where: { communityId, platformMessageId: messageId, purpose: 'answer' } });
  if (!outbound) return;
  await ctx.db.answer.updateMany({ where: { outboundId: outbound.id }, data: { [field]: { increment: delta } } });
  if (delta === 1) track(ctx, 'answer_rated', { workspaceId: outbound.workspaceId, communityId, props: { rating: field === 'thumbsUp' ? 'up' : 'down' } });
}
