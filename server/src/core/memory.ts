import { randomUUID } from 'node:crypto';
import { env } from '../config/env';
import { logger } from '../config/logger';
import type { Memory, Prisma } from '../generated/prisma/client';
import { LlmUnavailableError } from '../ports';
import type { Ctx } from './context';
import { forType } from './communityTypes';
import { approvalCommunity, getCommunity, platformLabel } from './community';
import { communityTypeOf } from './workspace';
import { docReconcileSchema, DOC_RECONCILE_SYSTEM, forPlatform, memoryJudgeSchema, MEMORY_JUDGE_SYSTEM, memoryWriteSchema, MEMORY_WRITE_SYSTEM, untrusted, type MemoryCardDraft } from './prompts';
import { orTsQuery, RELEASE_URL_PATTERN } from './retrieval';
import { vec } from './vectors';

/**
 * Memory. What the team says becomes cards: one standalone fact each, keyed by
 * entity + attribute + scope, in the same ranked search as doc chunks.
 *
 * - The writer rewrites the team's words into cards. Facts come only from the team, never from
 *   the member question it answers, and code checks every link and number against the team's text,
 *   both ways: nothing invented, and nothing that matters left out.
 * - A plan is not a fact: its date is `expectedAt`, never `validFrom`, and it is current now as
 *   "planned, not released yet". Claims that can go stale get a `reviewBy` date, after which they
 *   are held until the team says they're still true.
 * - The referee decides how each card relates to what is already known (same, adds, replaces,
 *   withdraws, disputed). Plain code files the result in one transaction per workspace.
 * - Nothing is deleted: a replaced card stays as history, and the team can restore it.
 * - Cards that disagree, and a held message with the cards it may change, share a dispute group.
 *   `memoryChecks.ts` turns each group, and each held message, into one card for the team.
 */

export type MemoryKindName = 'verified_answer' | 'correction' | 'team_fact';

export interface LearnInput {
  workspaceId: string;
  kind: MemoryKindName;
  /** What the team said: the only source of facts. */
  teamText: string;
  /** The member question it answers, if any: context only. */
  memberQuestion?: string | null;
  /** Where it was said ("#bug-reports"), so "here" can be resolved. */
  place?: string | null;
  /** When the team said it. */
  sourceAt: Date;
  sourceMessageUrl?: string | null;
  /** The stored CommunityMessage it came from, so learning again can find where it was said. */
  sourceMessageId?: string | null;
  by?: string | null;
  answerId?: string | null;
  /** Written on purpose as a fact (/cm-remember, a correction): durable, and kept as written if rewriting fails. */
  deliberate?: boolean;
  budget?: 'daily' | 'import';
  /** Anything that needs the team waits in the dashboard inbox only (history import, learning again). */
  quiet?: boolean;
  /**
   * The area the fact belongs to (docs/communities-plan.md § 6.6): the area of the channel its
   * message was posted in, worked out from `sourceMessageId` when left out. Without a message (the
   * dashboard, /remember, the approvals channel) it belongs to everyone.
   */
  areaId?: string | null;
  /** How many nearby doc sections the referee weighs (3 when left out). */
  docSections?: number;
}

/** Where the team said it, so the prompt names the platform ("in Slack"): its message's community, else the approvals channel's. */
async function platformSaidOn(ctx: Ctx, input: LearnInput): Promise<string> {
  const m = input.sourceMessageId ? await ctx.db.communityMessage.findUnique({ where: { id: input.sourceMessageId }, select: { communityId: true } }) : null;
  const community = m ? await getCommunity(ctx, m.communityId) : await approvalCommunity(ctx, input.workspaceId).catch(() => null);
  return platformLabel(community?.platform ?? 'discord');
}

/** The input with its area worked out. */
async function withArea(ctx: Ctx, input: LearnInput): Promise<LearnInput & { areaId: string | null }> {
  if (input.areaId !== undefined) return { ...input, areaId: input.areaId };
  const m = input.sourceMessageId ? await ctx.db.communityMessage.findUnique({ where: { id: input.sourceMessageId }, select: { areaId: true } }) : null;
  return { ...input, areaId: m?.areaId ?? null };
}

export interface Card {
  entity: string | null;
  attribute: string | null;
  scope: string;
  question: string | null;
  statement: string;
  keywords: string[];
  validFrom: Date | null;
  validUntil: Date | null;
  /** A plan's expected date: the card is current now and says it isn't released yet. Never a start date. */
  expectedAt: Date | null;
  /** A claim that can go stale ("next update", an ETA), so it gets a review date. */
  volatile: boolean;
}

/** added: new · replaced: it replaced older cards · known: already known · disputed · history: something newer already replaced it · review: kept for the dashboard only. */
export type CardAction = 'added' | 'replaced' | 'known' | 'disputed' | 'history' | 'review';

export interface LearnResult {
  durability: 'durable' | 'one_off' | 'unclear' | 'failed';
  cards: { id: string; action: CardAction }[];
}

// ─── Writer ──────────────────────────────────────────────────────

const URL_RE = /https?:\/\/[^\s<>)"'`\]]+/gi;

export function urlsIn(text: string): string[] {
  return [...new Set((text.match(URL_RE) ?? []).map((u) => u.replace(/[.,;:!?]+$/, '')))];
}

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
/** Dates the writer may restate in its own format; their numbers aren't checked against the team's text. */
const DATE_RE = new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})(?:,?\\s+\\d{4})?|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b(?:19|20)\\d{2}\\b`, 'gi');

function numbersIn(text: string): Set<string> {
  // Mentions (<#channel>, <@user>, Slack's <!here>) and custom emoji carry ids, not facts.
  const bare = text.replace(URL_RE, ' ').replace(/<(?:[#@!][^>\s]*|a?:\w+:\d+)>/g, ' ').replace(DATE_RE, ' ').replace(/(\d),(?=\d{3}\b)/g, '$1');
  return new Set(bare.match(/\d+(?:\.\d+)?/g) ?? []);
}

/** What a link is, from its host alone: a bare store link still says which platform it serves. */
const LINK_HINTS: [RegExp, string][] = [
  [/^https?:\/\/play\.google\.com\//i, 'a Google Play link, so it is the Android app'],
  [/^https?:\/\/(apps|itunes)\.apple\.com\//i, 'an Apple App Store link, so it is the iPhone and iPad (iOS) app'],
  [/^https?:\/\/testflight\.apple\.com\//i, 'a TestFlight link, so it is an iOS beta'],
  [/^https?:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)\//i, 'a Chrome Web Store link, so it is the Chrome extension'],
  [/^https?:\/\/github\.com\/[^/]+\/[^/]+\/issues/i, 'a GitHub Issues link, so it is the issue tracker'],
  [/^https?:\/\/(discord\.gg|discord\.com\/invite)\//i, 'a Discord invite'],
];

export function linkHints(text: string): string[] {
  return urlsIn(text).flatMap((u) => LINK_HINTS.filter(([re]) => re.test(u)).map(([, hint]) => `${u} is ${hint}.`));
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || null;

function date(s: string | null): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The longest fact the team can write, and the longest one the writer keeps; the dashboard's fields use the same limit. */
export const FACT_MAX_CHARS = 1_500;

function toCard(d: MemoryCardDraft): Card {
  const expectedAt = date(d.expectedAt);
  const validFrom = date(d.validFrom);
  return {
    entity: key(d.entity),
    attribute: key(d.attribute),
    scope: d.scope.trim().slice(0, 120),
    // A question never needs a link, and one copied from a member could carry theirs.
    question: d.question.replace(URL_RE, '').replace(/\s+/g, ' ').trim().slice(0, 300) || null,
    statement: d.statement.trim().slice(0, FACT_MAX_CHARS),
    keywords: d.keywords.map((k) => k.trim()).filter(Boolean).slice(0, 10),
    // An ETA filed as a start date too would hide the announcement until that day.
    validFrom: expectedAt && validFrom && day(validFrom) === day(expectedAt) ? null : validFrom,
    validUntil: date(d.validUntil),
    expectedAt,
    volatile: d.volatile || expectedAt !== null,
  };
}

const DAY_MS = 86_400_000;
/** How long after a plan's date, or after a volatile claim was said, the team is asked whether it's still true. */
const REVIEW_AFTER_EXPECTED_DAYS = 14;
const REVIEW_AFTER_SAID_DAYS = 30;

/** When a claim that can go stale is checked again. Stable facts never are. */
export function reviewByFor(card: Pick<Card, 'expectedAt' | 'volatile'>, saidAt: Date): Date | null {
  if (card.expectedAt) return new Date(card.expectedAt.getTime() + REVIEW_AFTER_EXPECTED_DAYS * DAY_MS);
  return card.volatile ? new Date(saidAt.getTime() + REVIEW_AFTER_SAID_DAYS * DAY_MS) : null;
}

/** Every link and number in the cards comes from the team. */
function inventedIn(teamText: string, cards: Card[]): string | null {
  const teamUrls = urlsIn(teamText);
  const teamNumbers = numbersIn(teamText);
  for (const c of cards) {
    if (!c.statement) return 'A card was empty';
    if (urlsIn(c.statement).some((u) => !teamUrls.includes(u))) return 'A card had a link the team did not write';
    if ([...numbersIn(c.statement)].some((n) => !teamNumbers.has(n))) return 'A card had a number the team did not write';
  }
  return null;
}

/** Links that carry no fact: a GIF, an uploaded file, a link to a Discord message. */
const NOISE_LINK = /^https?:\/\/([a-z0-9-]+\.)*(tenor\.com|giphy\.com|discordapp\.com|discordapp\.net)\//i;

/** Words that change what a fact says. The team's wording (`team`) may come back in the writer's own (`card`). */
const QUALIFIERS: { label: string; team: RegExp; card: RegExp }[] = [
  { label: 'up to', team: /\bup to\b/i, card: /\b(up to|at most|max(imum)?)\b/i },
  { label: 'at least', team: /\bat least\b/i, card: /\b(at least|min(imum)?)\b/i },
  { label: 'starting', team: /\bstart(s|ing)\b/i, card: /\b(start(s|ing)?|from)\b/i },
  { label: 'also', team: /\balso\b|\bas well\b|\btoo\b(?=\s*(?:[.!?,)]|$))/im, card: /\b(also|too|as well|both)\b/i },
  { label: 'only', team: /\bonly\b/i, card: /\b(only|exclusively)\b/i },
];
const PER = /\bper\s+([a-z]+)/gi;

/** "per month" in a card: "per month", "a month", "/mo" or "monthly". */
function perUnit(unit: string): RegExp {
  const forms = ({ month: 'months?|mo', year: 'years?|yr' } as Record<string, string>)[unit] ?? `${unit}s?`;
  const adverb = ({ month: 'monthly', year: 'yearly|annually|annual', week: 'weekly', day: 'daily' } as Record<string, string>)[unit];
  return new RegExp(`\\b(?:per|each|every|a|an)\\s+(?:${forms})\\b|/\\s*(?:${forms})\\b${adverb ? `|\\b(?:${adverb})\\b` : ''}`, 'i');
}

const contentWords = (s: string) => s.toLowerCase().replace(URL_RE, ' ').match(/[a-z][a-z0-9]{3,}/g) ?? [];

/**
 * What the team wrote that no card kept: every link, plus the numbers and qualifiers ("up to",
 * "per user", "starting", "also") of each sentence the cards are about. A sentence no card is
 * about may be left out, since a long announcement carries more than fits; a link may not.
 */
export function missingDetails(teamText: string, cards: Card[]): string[] {
  const text = cards.map((c) => c.statement).join('\n');
  const cardUrls = new Set(urlsIn(text));
  const cardNumbers = numbersIn(text);
  const cardWords = new Set(contentWords(text));
  const missing = new Set<string>();
  for (const u of urlsIn(teamText)) if (!NOISE_LINK.test(u) && !cardUrls.has(u)) missing.add(u);
  const sentences = teamText.split(/\n+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  for (const s of sentences) {
    const numbers = [...numbersIn(s)];
    const words = contentWords(s);
    // A shared single digit ("4 GB" in two plans) is a coincidence unless it's the sentence's only number.
    const about =
      sentences.length === 1 ||
      numbers.some((n) => cardNumbers.has(n) && (n.length > 1 || numbers.length === 1)) ||
      urlsIn(s).some((u) => cardUrls.has(u)) ||
      (words.length > 0 && words.filter((w) => cardWords.has(w)).length / words.length >= 0.5);
    if (!about) continue;
    for (const n of numbers) if (!cardNumbers.has(n)) missing.add(n);
    for (const q of QUALIFIERS) if (q.team.test(s) && !q.card.test(text)) missing.add(`"${q.label}"`);
    for (const [, unit] of s.matchAll(PER)) if (!perUnit(unit.toLowerCase()).test(text)) missing.add(`"per ${unit.toLowerCase()}"`);
  }
  return [...missing];
}

/** How a held card's reason starts when the writer twice dropped what the team wrote. */
export const LEFT_OUT = 'The cards left out what the team wrote';
const leftOut = (missing: string[]) => (missing.length ? `${LEFT_OUT}: ${missing.join(', ')}`.slice(0, 300) : null);

/** Every link and number in the cards comes from the team, and the cards keep what the team wrote. */
export function checkCards(teamText: string, cards: Card[]): string | null {
  return inventedIn(teamText, cards) ?? leftOut(missingDetails(teamText, cards));
}

/** A date as YYYY-MM-DD, the form prompts show dates in. */
export const day = (d: Date) => d.toISOString().slice(0, 10);

/** How each kind of memory is named in prompts. */
export const MEMORY_KIND_LABEL: Record<string, string> = { verified_answer: 'Team answer', correction: 'Team correction', team_fact: 'Team note' };

type WriterOutput = { durability: 'durable' | 'one_off' | 'unclear'; facts: MemoryCardDraft[] };
/** `leftOut`: the only problem is what the cards left out; every card is right as far as it goes. */
type Written = { durability: LearnResult['durability']; cards: Card[]; problem: string | null; leftOut?: boolean };

/** One call to the writer. `missing` names what its last cards left out, for the one retry. */
async function callWriter(ctx: Ctx, input: LearnInput, missing: string[] = []): Promise<WriterOutput | null> {
  const profile = await ctx.db.productProfile.findUnique({ where: { workspaceId: input.workspaceId }, select: { name: true } });
  const hints = linkHints(input.teamText);
  const prompt = [
    `Product: ${profile?.name || 'the product'}`,
    `Said on: ${day(input.sourceAt)}`,
    input.place && `Said in: ${input.place}`,
    hints.length && `Link hints:\n${hints.map((h) => `- ${h}`).join('\n')}`,
    input.memberQuestion && `MEMBER QUESTION (context only, never a source of facts):\n${untrusted('member question', input.memberQuestion.slice(0, 2_000))}`,
    `TEAM MESSAGE (the only source of facts):\n${untrusted('team message', input.teamText.slice(0, 3_000))}`,
    input.deliberate && 'The team wrote this on purpose as a fact to remember, so it is durable.',
    missing.length && `Your last cards LEFT OUT these details of the team message. Write the cards again so each one appears, copied exactly, in the card it belongs to:\n${missing.map((m) => `- ${m}`).join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return ctx.llm.structured({
    route: 'facts',
    workspaceId: input.workspaceId,
    schemaName: 'memory_write',
    schema: memoryWriteSchema,
    system: forPlatform(forType(MEMORY_WRITE_SYSTEM, await communityTypeOf(ctx, input.workspaceId), 'memory'), await platformSaidOn(ctx, input)),
    prompt,
    maxOutputTokens: 900,
    budget: input.budget,
  });
}

function readWriter(input: LearnInput, out: WriterOutput): Written & { missing: string[] } {
  const durability = input.deliberate ? 'durable' : out.durability;
  if (durability === 'one_off') return { durability, cards: [], problem: null, missing: [] };
  if (durability === 'unclear') return { durability, cards: [], problem: 'It is unclear what this refers to', missing: [] };
  const cards = out.facts.slice(0, 10).map(toCard);
  if (!cards.length) return { durability, cards, problem: 'No fact was found', missing: [] };
  const invented = inventedIn(input.teamText, cards);
  const missing = invented ? [] : missingDetails(input.teamText, cards);
  return { durability, cards, problem: invented ?? leftOut(missing), missing };
}

/**
 * The writer alone: cards for what the team said, checked, but not saved. Cards that left out a
 * link, number or qualifier get one retry that names them; a second miss is the problem.
 */
export async function writeCards(ctx: Ctx, input: LearnInput): Promise<Written> {
  const out = await callWriter(ctx, input);
  if (!out) return { durability: 'failed', cards: [], problem: 'The memory writer did not answer' };
  let written = readWriter(input, out);
  if (written.missing.length) {
    const again = await callWriter(ctx, input, written.missing);
    if (again) written = readWriter(input, again);
  }
  return { durability: written.durability, cards: written.cards, problem: written.problem, leftOut: written.missing.length > 0 };
}

/** The text a card is embedded and full-text indexed by: the card plus the team's own words. */
function indexText(card: Card, teamText: string): string {
  return [
    [card.entity, card.attribute, card.scope].filter(Boolean).join(' '),
    card.question && `Q: ${card.question}`,
    `A: ${card.statement}`,
    card.keywords.length && `Keywords: ${card.keywords.join(', ')}`,
    teamText.trim() !== card.statement && `Team said: ${teamText.trim()}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** The team's words as a card, for when the writer can't make a safe one. */
function rawCard(input: LearnInput): Card {
  return { entity: null, attribute: null, scope: '', question: input.memberQuestion?.replace(URL_RE, '').trim().slice(0, 300) || null, statement: input.teamText.trim(), keywords: [], validFrom: null, validUntil: null, expectedAt: null, volatile: false };
}

/** Thanks, ok or emoji only: nothing to learn, however short the question it answers. */
export function isTrivialReply(text: string): boolean {
  const bare = text.replace(/<a?:\w+:\d+>/g, ' ').replace(/:[a-z0-9_+'-]+:/g, ' ');
  return /^(?:thanks?|thank you|thx|ty|np|ok(?:ay)?|k|kk|lol|lmao|haha|nice|cool|great|noted|\+1|[\W_])*$/iu.test(bare.trim());
}

/** Learn from what the team said: write cards, let the referee place each one, file them. */
export async function learn(ctx: Ctx, given: LearnInput): Promise<LearnResult> {
  const input = await withArea(ctx, given);
  const written = await writeCards(ctx, input);
  if (written.durability === 'one_off') return { durability: 'one_off', cards: [] };
  if (written.problem && written.leftOut && !input.deliberate) {
    // The cards are right but miss something the team wrote (a long announcement's link): the bot
    // uses them, and the team's own words wait in the inbox so the rest can be written in.
    const cards = await fileAll(ctx, input, written.cards);
    const held = await holdTeamWords(ctx, input, written.problem);
    await queueChecks(ctx, input);
    return { durability: 'durable', cards: [...cards, { id: held.id, action: 'review' }] };
  }
  if (written.problem) {
    // Not safe to reuse automatically, so it's kept for the dashboard. A fact the team wrote on
    // purpose is already standalone, so it's used as written.
    if (input.deliberate) return { durability: 'durable', cards: [await fileCard(ctx, input, rawCard(input))] };
    const held = await holdTeamWords(ctx, input, written.problem);
    if (LOOKS_LIKE_UPDATE.test(input.teamText)) await holdRelated(ctx, input, held.id, held.card, held.embedding);
    await queueChecks(ctx, input);
    return { durability: written.durability === 'unclear' ? 'unclear' : 'failed', cards: [{ id: held.id, action: 'review' }] };
  }
  const cards = await fileAll(ctx, input, written.cards);
  if (cards.some((c) => c.action === 'disputed')) await queueChecks(ctx, input);
  return { durability: 'durable', cards };
}

/** Files one message's cards in turn; each one's siblings are kept from the referee (`fileCard`). */
async function fileAll(ctx: Ctx, input: LearnInput, written: Card[]): Promise<LearnResult['cards']> {
  const cards: LearnResult['cards'] = [];
  for (const card of written) cards.push(await fileCard(ctx, input, card, cards.map((c) => c.id)));
  return cards;
}

/** The team's own words as a card held for review with `reason`: shown in the inbox, never used in answers. */
async function holdTeamWords(ctx: Ctx, input: LearnInput, reason: string): Promise<{ id: string; card: Card; embedding: number[] }> {
  const card = rawCard(input);
  const [embedding] = await ctx.embedder.embed([indexText(card, input.teamText)], input.workspaceId);
  return { id: await insertCard(ctx, ctx.db, input, card, embedding, { needsReview: true, changeReason: reason }), card, embedding };
}

/** Something now needs the team: a card in the inbox, posted to Discord unless it came from a history import. */
async function queueChecks(ctx: Ctx, input: LearnInput): Promise<void> {
  await ctx.queue.enqueue('memory.checks', { workspaceId: input.workspaceId, quiet: input.quiet ?? input.budget === 'import' });
}

/** Puts cards in one dispute group, merging the groups any of them were already in. */
async function joinDispute(tx: Tx, workspaceId: string, ids: string[]): Promise<void> {
  const rows = await tx.memory.findMany({ where: { workspaceId, id: { in: ids }, disputeGroup: { not: null } }, select: { disputeGroup: true } });
  const groups = [...new Set(rows.map((r) => r.disputeGroup as string))];
  await tx.memory.updateMany({ where: { workspaceId, OR: [{ id: { in: ids } }, { disputeGroup: { in: groups } }] }, data: { disputeGroup: groups[0] ?? randomUUID() } });
}

/** Prices, numbers, links or change words: a held message like this may update what the bot knows. */
const LOOKS_LIKE_UPDATE = /\d|https?:\/\/|\b(now|new|newly|chang|updat|no longer|discontinu|moved|renam|replac|pric|plans?|instead|anymore)/i;

/**
 * A held message that may update a live card: the bot shouldn't keep answering with the old value
 * until the team looks at it, so cards the referee says it may replace or contradict become disputed
 * (questions about them go to the team). Nothing is replaced on the strength of a held message.
 */
async function holdRelated(ctx: Ctx, input: LearnInput, heldId: string, card: Card, embedding: number[]): Promise<void> {
  await ctx.db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${input.workspaceId}))::text AS locked`;
      const memories = await memoryCandidates(tx, input.workspaceId, card, embedding, ctx.clock.now(), [], [], input.areaId ?? null);
      if (!memories.length) return;
      const decisions = await judge(ctx, input, card, memories, []);
      const affected = memories.filter((m) => ['replaces', 'withdraws', 'disputed'].includes(decisions?.get(m.ref)?.relation ?? '') && m.at <= input.sourceAt);
      if (!affected.length) return;
      await tx.memory.updateMany({ where: { id: { in: affected.map((m) => m.id) } }, data: { disputed: true } });
      await joinDispute(tx, input.workspaceId, [heldId, ...affected.map((m) => m.id)]);
    },
    { timeout: 120_000, maxWait: 60_000 },
  );
}

// ─── Referee ─────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;

interface MemoryCandidate {
  ref: string;
  id: string;
  kind: string;
  entity: string | null;
  attribute: string | null;
  scope: string;
  content: string;
  at: Date;
  validFrom: Date | null;
  validUntil: Date | null;
  expectedAt: Date | null;
  areaId: string | null;
}

interface ChunkCandidate {
  ref: string;
  id: string;
  title: string;
  heading: string;
  text: string;
  at: Date;
}

/**
 * Live cards that could be about the same thing: the same key, similar meaning, or shared words.
 * `exceptIds` (cards just written from the same message) are left out before the closest few are
 * picked, so they can't take the places of older cards about the same thing.
 */
async function memoryCandidates(
  tx: Tx,
  workspaceId: string,
  card: Pick<Card, 'entity' | 'attribute' | 'statement' | 'keywords'>,
  embedding: number[],
  now: Date,
  alsoIds: string[] = [],
  exceptIds: string[] = [],
  areaId?: string | null,
  alsoPublic = false,
): Promise<MemoryCandidate[]> {
  // Facts in the same area (any area when left out). With `alsoPublic`, an area fact also sees the public facts it
  // may differ from; the caller never lets it replace or dispute them (`fileCard`).
  const anyArea = areaId === undefined;
  const v = vec(embedding);
  const q = orTsQuery(`${card.statement} ${card.keywords.join(' ')}`);
  const rows = await tx.$queryRaw<Omit<MemoryCandidate, 'ref'>[]>`
    WITH live AS (
      SELECT * FROM "Memory"
      WHERE "workspaceId" = ${workspaceId} AND status = 'active' AND NOT "needsReview" AND embedding IS NOT NULL
        AND ("validUntil" IS NULL OR "validUntil" > ${now}) AND NOT (id = ANY(${exceptIds}))
        AND (${anyArea}::boolean OR "areaId" IS NOT DISTINCT FROM ${areaId ?? null} OR (${alsoPublic}::boolean AND "areaId" IS NULL))
    ), picked AS (
      SELECT id FROM live WHERE entity = ${card.entity ?? ''} AND attribute = ${card.attribute ?? ''}
      UNION SELECT id FROM live WHERE id = ANY(${alsoIds})
      UNION (SELECT id FROM live WHERE 1 - (embedding <=> ${v}::vector) >= 0.45 ORDER BY embedding <=> ${v}::vector LIMIT 5)
      UNION (SELECT id FROM live WHERE tsv @@ to_tsquery('english', ${q}) ORDER BY ts_rank_cd(tsv, to_tsquery('english', ${q})) DESC LIMIT 5)
    )
    SELECT id, kind::text AS kind, entity, attribute, scope, content, coalesce("sourceAt", "createdAt") AS at, "validFrom", "validUntil", "expectedAt", "areaId"
    FROM live WHERE id IN (SELECT id FROM picked)
    ORDER BY coalesce("sourceAt", "createdAt") LIMIT 12`;
  return rows.map((r, i) => ({ ...r, ref: `m${i + 1}` }));
}

/** Doc sections close in meaning, which a newer team card may override where they disagree. */
async function chunkCandidates(tx: Tx, workspaceId: string, embedding: number[], limit = 3): Promise<ChunkCandidate[]> {
  const v = vec(embedding);
  const rows = await tx.$queryRaw<Omit<ChunkCandidate, 'ref'>[]>`
    SELECT c.id, d.title, c.heading, left(c.text, 1500) AS text, c."firstSeenAt" AS at
    FROM "Chunk" c JOIN "Document" d ON d.id = c."documentId"
    WHERE c."workspaceId" = ${workspaceId} AND c.embedding IS NOT NULL AND 1 - (c.embedding <=> ${v}::vector) >= 0.45
      AND d.url !~* ${RELEASE_URL_PATTERN}
    ORDER BY c.embedding <=> ${v}::vector LIMIT ${limit}`;
  return rows.map((r, i) => ({ ...r, ref: `c${i + 1}` }));
}

function cardHeader(c: { entity: string | null; attribute: string | null; scope: string; validFrom: Date | null; validUntil: Date | null; expectedAt: Date | null }): string {
  const applies = `${c.validFrom ? `from ${day(c.validFrom)}` : 'now'}${c.validUntil ? ` until ${day(c.validUntil)}` : ''}`;
  return `key: ${c.entity ?? '?'} / ${c.attribute ?? '?'}${c.scope ? ` (${c.scope})` : ''}; applies ${applies}${c.expectedAt ? `; a plan, expected ${day(c.expectedAt)}, not released yet` : ''}`;
}

/** An existing card as the referee sees it. */
function existingCard(m: MemoryCandidate): string {
  return `[${m.ref}] ${MEMORY_KIND_LABEL[m.kind] ?? 'Team note'}, said ${day(m.at)}; ${cardHeader(m)}\n${untrusted('existing fact', m.content)}`;
}

type Decision = { relation: string; reason: string };

/** The referee is asked again about items it skipped only when its first answer took less than this. */
const REFEREE_RETRY_WITHIN_MS = 40_000;

/** Relations that change what the bot knows, or drop the new card as already known. */
export const CHANGES = new Set(['same', 'replaces', 'withdraws', 'disputed']);

/**
 * Whether Haiku's first look settles a comparison without the referee: it decided every item, and
 * every item is "adds" or "unrelated", so nothing is replaced, withdrawn, disputed or already known.
 * An existing card with the new card's key is where a replacement is likeliest, so it always goes
 * to the referee.
 */
export function gateSettles(first: Map<string, Decision> | null, refs: string[], card: Card, memories: MemoryCandidate[]): first is Map<string, Decision> {
  if (!first || !refs.every((ref) => first.has(ref))) return false;
  if ([...first.values()].some((d) => CHANGES.has(d.relation))) return false;
  return !memories.some((m) => m.entity !== null && m.entity === card.entity && m.attribute === card.attribute);
}

/**
 * The referee's decision on every existing card and doc section. The team's message is shown too,
 * so a fact from an announcement ("Cloud now has three plans: … Pro $49/mo") reads as the update
 * it is. An item it leaves out is asked about once more; one still without a decision gets none
 * (`fileCard` then treats a card with the same key as disputed). Null when the referee didn't answer.
 *
 * Haiku looks first (`memory_gate`, the same prompt). With `MEMORY_GATE=on`, a comparison it settles
 * (`gateSettles`) skips the referee. With `shadow`, the referee always decides and the log line
 * "memory gate" says whether Haiku would have skipped it, and whether the referee then changed
 * something (a miss). `off` asks only the referee.
 */
async function judge(ctx: Ctx, input: LearnInput, card: Card, memories: MemoryCandidate[], chunks: ChunkCandidate[]): Promise<Map<string, Decision> | null> {
  const source = input.teamText.trim() !== card.statement.trim() && `The team's message the NEW fact was written from (context only):\n${untrusted('team message', input.teamText.slice(0, 4_000))}`;
  const prompt = [
    `NEW fact (${MEMORY_KIND_LABEL[input.kind]}, said ${day(input.sourceAt)}; ${cardHeader(card)}):\n${untrusted('new fact', card.statement)}`,
    source,
    memories.length && `EXISTING facts:\n${memories.map(existingCard).join('\n\n')}`,
    chunks.length && `DOC sections:\n${chunks.map((c) => `[${c.ref}] docs "${c.title}${c.heading ? ` › ${c.heading}` : ''}", text since ${day(c.at)}\n${untrusted('docs', c.text)}`).join('\n\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  async function ask(route: 'memory_gate' | 'memory_judge', text: string): Promise<Map<string, Decision> | null> {
    const out = await ctx.llm.structured({ route, workspaceId: input.workspaceId, schemaName: 'memory_judge', schema: memoryJudgeSchema, system: MEMORY_JUDGE_SYSTEM, prompt: text, maxOutputTokens: 900, budget: input.budget });
    // "[M1]", "m1:" and "m1" are the same item.
    return out ? new Map(out.decisions.map((d) => [d.id.toLowerCase().replace(/[^a-z0-9]/g, ''), { relation: d.relation, reason: d.reason }])) : null;
  }
  const refs = [...memories.map((m) => m.ref), ...chunks.map((c) => c.ref)];
  async function referee(): Promise<Map<string, Decision> | null> {
    const started = Date.now();
    const decisions = await ask('memory_judge', prompt);
    const missing = refs.filter((ref) => !decisions?.has(ref));
    // The callers hold the workspace's lock in a 120-second transaction: a slow first answer gets no second try.
    if (!decisions || !missing.length || Date.now() - started > REFEREE_RETRY_WITHIN_MS) return decisions;
    // One more try for what it left out; its first decisions stand.
    const more = await ask('memory_judge', `${prompt}\n\nYour last answer had no decision for ${missing.join(', ')}. Give a decision for every item: ${refs.join(', ')}.`);
    return new Map([...(more ?? []), ...decisions]);
  }

  // An import's referee is Haiku already, so a first look would be the same call twice.
  const mode = input.budget === 'import' ? 'off' : env.MEMORY_GATE;
  if (mode === 'off') return referee();
  // A first look that fails (an outage) settles nothing, and the referee still decides.
  const gate = () => ask('memory_gate', prompt).catch(() => null);
  let settled = false;
  let decisions: Map<string, Decision> | null;
  if (mode === 'on') {
    const first = await gate();
    if (gateSettles(first, refs, card, memories)) {
      logger.info({ workspaceId: input.workspaceId, mode, settled: true, items: refs.length }, 'memory gate');
      return first;
    }
    decisions = await referee();
  } else {
    // In shadow mode both run at once, so the first look adds no time inside the caller's transaction.
    const [first, refereed] = await Promise.all([gate(), referee()]);
    settled = gateSettles(first, refs, card, memories);
    decisions = refereed;
  }
  // A miss: Haiku would have skipped a comparison where the referee changed something.
  const changed = refs.some((ref) => CHANGES.has(decisions?.get(ref)?.relation ?? ''));
  logger.info({ workspaceId: input.workspaceId, mode, settled, refereeChanged: changed, miss: settled && changed, items: refs.length }, 'memory gate');
  return decisions;
}

type Window = { validFrom: Date | null; validUntil: Date | null; expectedAt: Date | null };
const sameWindow = (a: Window, b: Window) =>
  (a.validFrom?.getTime() ?? 0) === (b.validFrom?.getTime() ?? 0) && (a.validUntil?.getTime() ?? 0) === (b.validUntil?.getTime() ?? 0) && (a.expectedAt?.getTime() ?? 0) === (b.expectedAt?.getTime() ?? 0);

/** A plan never replaces or disputes a current fact ("not available yet" and "planned for Dec 1" are both true); it can replace an older plan. */
const comparable = (card: Card, m: MemoryCandidate) => !card.expectedAt || m.expectedAt !== null;

/** Places one card among what's known, in one transaction per workspace so updates can't interleave. */
/**
 * `siblings` are the cards just filed from the same message. The writer split them into separate
 * facts on purpose, so the referee never compares against them: a "three plans" summary card would
 * otherwise make the Pro price card look already known and drop it.
 */
async function fileCard(ctx: Ctx, input: LearnInput, card: Card, siblings: string[] = []): Promise<{ id: string; action: CardAction }> {
  const [embedding] = await ctx.embedder.embed([indexText(card, input.teamText)], input.workspaceId);
  return ctx.db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${input.workspaceId}))::text AS locked`;
      const now = ctx.clock.now();
      const memories = await memoryCandidates(tx, input.workspaceId, card, embedding, now, [], siblings, input.areaId ?? null, true);
      // A plan never overrides the docs (below), so the referee isn't shown them for one.
      const chunks = card.expectedAt ? [] : await chunkCandidates(tx, input.workspaceId, embedding, input.docSections);
      const decisions = memories.length || chunks.length ? await judge(ctx, input, card, memories, chunks) : new Map<string, Decision>();
      const rel = (ref: string) => decisions?.get(ref)?.relation;
      // An area fact is weighed against public facts but never replaces or disputes one: it's the newer word in its own
      // channels only, and open channels keep the public fact as it was.
      const sameArea = (m: MemoryCandidate) => m.areaId === (input.areaId ?? null);

      const known = memories.find((m) => rel(m.ref) === 'same' && sameWindow(m, card));
      const replacing = memories.filter((m) => sameArea(m) && m.id !== known?.id && comparable(card, m) && (rel(m.ref) === 'replaces' || rel(m.ref) === 'withdraws'));
      if (known) {
        // Already known, often from another card of this same message ("three plans: … Pro $49"), but what it
        // replaces still goes: otherwise the old "$89" would stay current next to it.
        const older = replacing.filter((m) => m.at <= input.sourceAt);
        await retire(tx, older, known.id, card, now, decisions);
        return { id: known.id, action: older.length ? ('replaced' as const) : ('known' as const) };
      }
      // Learned late (an imported or old message): something the team said after it already replaced it.
      const newer = replacing.find((m) => m.at > input.sourceAt);
      // A card with the same key that the referee didn't decide on (or couldn't run for) is treated as disputed, not overwritten.
      const disputedWith = memories.filter((m) => sameArea(m) && comparable(card, m) && (rel(m.ref) === 'disputed' || (!rel(m.ref) && m.entity !== null && m.entity === card.entity && m.attribute === card.attribute)));

      const id = await insertCard(ctx, tx, input, card, embedding, newer
        ? { status: 'superseded', supersededById: newer.id, supersededAt: now, changeReason: 'The team said something newer about this before it was learned' }
        : { disputed: disputedWith.length > 0 });
      if (newer) return { id, action: 'history' as const };

      await retire(tx, replacing, id, card, now, decisions);
      if (disputedWith.length) {
        await tx.memory.updateMany({ where: { id: { in: disputedWith.map((m) => m.id) } }, data: { disputed: true } });
        await joinDispute(tx, input.workspaceId, [id, ...disputedWith.map((m) => m.id)]);
      }
      // A plan doesn't make the docs out of date. A removal does, like a new value: the section still describes what is gone.
      for (const c of card.expectedAt ? [] : chunks) {
        if ((rel(c.ref) === 'replaces' || rel(c.ref) === 'withdraws') && c.at <= input.sourceAt) await tx.chunk.update({ where: { id: c.id }, data: { overriddenByMemoryId: id } });
      }
      let action: CardAction = 'added';
      if (replacing.length) action = 'replaced';
      else if (disputedWith.length) action = 'disputed';
      return { id, action };
    },
    { timeout: 120_000, maxWait: 60_000 },
  );
}

/** Cards a new fact replaces or withdraws: superseded now, or, for a change that starts later, ended on that date. */
async function retire(tx: Tx, cards: MemoryCandidate[], byId: string, card: Card, now: Date, decisions: Map<string, Decision> | null): Promise<void> {
  for (const m of cards) {
    const decision = decisions?.get(m.ref);
    const changeReason = `${decision?.relation === 'withdraws' ? 'Withdrawn' : 'Replaced'}: ${decision?.reason ?? ''}`.slice(0, 300);
    if (card.validFrom && card.validFrom > now) {
      // The change starts later, so the old card stays true until then.
      await tx.memory.update({ where: { id: m.id }, data: { validUntil: card.validFrom, supersededById: byId, changeReason } });
    } else {
      await tx.memory.update({ where: { id: m.id }, data: { status: 'superseded', supersededById: byId, supersededAt: now, changeReason } });
    }
  }
}

async function insertCard(
  ctx: Ctx,
  db: Tx,
  input: LearnInput,
  card: Card,
  embedding: number[],
  opts: { status?: 'active' | 'superseded'; supersededById?: string; supersededAt?: Date; changeReason?: string; disputed?: boolean; needsReview?: boolean } = {},
): Promise<string> {
  const now = ctx.clock.now();
  const text = indexText(card, input.teamText);
  const rows = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO "Memory" (id, "workspaceId", kind, question, content, "sourceMessageUrl", "sourceMessageId", "createdByUserId", "answerId", status, embedding, tsv,
      "rawQuestion", "rawContent", entity, attribute, scope, keywords, "validFrom", "validUntil", "expectedAt", "reviewBy", "sourceAt", disputed, "needsReview", "writtenAt",
      "supersededById", "supersededAt", "changeReason", "createdAt", "updatedAt", "areaId")
    VALUES (gen_random_uuid(), ${input.workspaceId}, ${input.kind}::"MemoryKind", ${card.question}, ${card.statement}, ${input.sourceMessageUrl ?? null},
      ${input.sourceMessageId ?? null}, ${input.by ?? null}, ${input.answerId ?? null}, ${opts.status ?? 'active'}::"MemoryStatus", ${vec(embedding)}::vector, to_tsvector('english', ${text}),
      ${input.memberQuestion ?? null}, ${input.teamText}, ${card.entity}, ${card.attribute}, ${card.scope}, ${card.keywords.join(', ')},
      ${card.validFrom}, ${card.validUntil}, ${card.expectedAt}, ${reviewByFor(card, input.sourceAt)}, ${input.sourceAt}, ${opts.disputed ?? false}, ${opts.needsReview ?? false}, ${now},
      ${opts.supersededById ?? null}, ${opts.supersededAt ?? null}, ${opts.changeReason ?? null}, ${now}, ${now}, ${input.areaId ?? null})
    RETURNING id`;
  return rows[0].id;
}

// ─── Doc edits ───────────────────────────────────────────────────

export interface DocEdit {
  chunkId: string;
  oldText: string;
  /** Cards that had overridden the old text of this section. */
  overriddenBy: string[];
}

/** A doc section the team edited may update cards about the same thing, or still be older than them. */
export async function reconcileDocEdits(ctx: Ctx, workspaceId: string, edits: DocEdit[]): Promise<void> {
  for (const edit of edits) {
    const chunk = await ctx.db.chunk.findFirst({ where: { id: edit.chunkId, workspaceId }, include: { document: { select: { title: true } } } });
    if (!chunk) continue;
    const [embedding] = await ctx.embedder.embed([chunk.text], workspaceId);
    await ctx.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${workspaceId}))::text AS locked`;
        const now = ctx.clock.now();
        // A doc section only updates facts in its own area: an area-only doc never replaces a public fact.
        const memories = await memoryCandidates(tx, workspaceId, { entity: null, attribute: null, statement: chunk.text, keywords: [] }, embedding, now, edit.overriddenBy, [], chunk.areaId);
        if (!memories.length) return;
        const out = await ctx.llm.structured({
          route: 'memory_judge',
          workspaceId,
          schemaName: 'doc_reconcile',
          schema: docReconcileSchema,
          system: DOC_RECONCILE_SYSTEM,
          prompt: [
            `Docs "${chunk.document.title}${chunk.heading ? ` › ${chunk.heading}` : ''}", edited ${day(now)}.`,
            `OLD text:\n${untrusted('docs', edit.oldText.slice(0, 2_000))}`,
            `NEW text:\n${untrusted('docs', chunk.text.slice(0, 2_000))}`,
            `CARDS:\n${memories.map(existingCard).join('\n\n')}`,
          ].join('\n\n'),
          maxOutputTokens: 900,
        });
        const updated = new Set<string>();
        let newerCard: string | null = null;
        for (const d of out?.decisions ?? []) {
          const m = memories.find((x) => x.ref === d.id.replace(/[[\]]/g, '').trim());
          if (!m) continue;
          if (d.relation === 'doc_updates') {
            updated.add(m.id);
            await tx.memory.update({ where: { id: m.id }, data: { status: 'superseded', supersededAt: now, changeReason: `Replaced by updated docs (${chunk.document.title}): ${d.reason}`.slice(0, 300) } });
          } else if (d.relation === 'memory_newer') {
            newerCard ??= m.id;
          }
        }
        // A card that overrode the old text still overrides the edited section, unless the edit changed exactly that fact.
        newerCard ??= edit.overriddenBy.find((id) => !updated.has(id) && memories.some((m) => m.id === id)) ?? null;
        if (newerCard) await tx.chunk.update({ where: { id: chunk.id }, data: { overriddenByMemoryId: newerCard } });
      },
      { timeout: 120_000, maxWait: 60_000 },
    );
  }
}

// ─── Dashboard edits ─────────────────────────────────────────────

/**
 * The team's own edit: kept as written, and trusted, so it's no longer disputed or waiting for review.
 * It stays in its dispute group, so the cards it disagreed with stay on hold until the team settles them.
 * Where and when it was first said stay; the writer reads the new text once for the card's key,
 * dates and review date, so old ones don't stick. If the writer fails, the old ones are kept.
 */
export async function updateMemoryContent(ctx: Ctx, workspaceId: string, id: string, content: string, question?: string | null): Promise<void> {
  const mem = await ctx.db.memory.findFirstOrThrow({ where: { id, workspaceId } });
  const q = question === undefined ? mem.question : question;
  const now = ctx.clock.now();
  // When the model is unreachable the edit still saves, keeping the card's key and dates.
  const written = await callWriter(ctx, { workspaceId, kind: mem.kind, teamText: content, memberQuestion: q, sourceAt: now, deliberate: true }).catch((err: unknown) => {
    if (err instanceof LlmUnavailableError) return null;
    throw err;
  });
  const read = written?.facts[0];
  const card: Card = read
    ? { ...toCard(read), question: q, statement: content }
    : { entity: mem.entity, attribute: mem.attribute, scope: mem.scope, question: q, statement: content, keywords: mem.keywords ? mem.keywords.split(', ') : [], validFrom: mem.validFrom, validUntil: mem.validUntil, expectedAt: mem.expectedAt, volatile: mem.reviewBy !== null };
  // A newer card that takes over on a later date ended this one then; rewording it doesn't undo that.
  if (mem.supersededById) card.validUntil = mem.validUntil;
  const text = indexText(card, content);
  const [v] = await ctx.embedder.embed([text], workspaceId);
  // The team just wrote it, so it counts as checked now: a review date already past moves out like a "Still true".
  const due = reviewByFor(card, now);
  const reviewBy = due && due <= now ? new Date(now.getTime() + REVIEW_AGAIN_DAYS * DAY_MS) : due;
  await ctx.db.$executeRaw`
    UPDATE "Memory" SET content = ${content}, question = ${q}, embedding = ${vec(v)}::vector, tsv = to_tsvector('english', ${text}),
      entity = ${card.entity}, attribute = ${card.attribute}, scope = ${card.scope}, keywords = ${card.keywords.join(', ')},
      "validFrom" = ${card.validFrom}, "validUntil" = ${card.validUntil}, "expectedAt" = ${card.expectedAt}, "reviewBy" = ${reviewBy},
      "changeReason" = ${mem.needsReview ? null : mem.changeReason}, disputed = false, "needsReview" = false, "revisedAt" = ${now}, "updatedAt" = ${now}
    WHERE id = ${id} AND "workspaceId" = ${workspaceId}`;
}

// ─── Review dates ────────────────────────────────────────────────

/** Why a card whose review date passed is on hold. */
export const REVIEW_DUE_REASON = 'Review date passed: is this still true?';
/** After the team says a card is still true, it's checked again this much later. */
const REVIEW_AGAIN_DAYS = 30;

/** A card on hold because its review date passed, waiting for the team to say whether it's still true. */
export function reviewIsDue(m: Pick<Memory, 'needsReview' | 'reviewBy' | 'changeReason'>, now: Date): boolean {
  // Held by the review sweep, not for another reason (a later message that may update it).
  return m.needsReview && m.changeReason === REVIEW_DUE_REASON && m.reviewBy !== null && m.reviewBy <= now;
}

/**
 * Hourly (`memory.review_due`): current cards past their review date are held, so the bot stops
 * answering from them, and each one asks the team in the inbox whether it's still true. A disputed
 * card waits until its dispute is settled.
 */
export async function holdDueReviews(ctx: Ctx): Promise<number> {
  const now = ctx.clock.now();
  const due = await ctx.db.memory.findMany({
    where: { status: 'active', needsReview: false, disputed: false, reviewBy: { lte: now }, OR: [{ validUntil: null }, { validUntil: { gt: now } }] },
    select: { id: true, workspaceId: true },
  });
  const byWorkspace = new Map<string, string[]>();
  for (const m of due) byWorkspace.set(m.workspaceId, [...(byWorkspace.get(m.workspaceId) ?? []), m.id]);
  for (const [workspaceId, ids] of byWorkspace) {
    await ctx.db.memory.updateMany({ where: { workspaceId, id: { in: ids }, needsReview: false }, data: { needsReview: true, changeReason: REVIEW_DUE_REASON } });
    await ctx.queue.enqueue('memory.checks', { workspaceId, quiet: true });
  }
  return due.length;
}

/** "Still true": the team checked a card whose review date passed. The bot uses it again, and asks again in 30 days. */
export async function confirmMemory(ctx: Ctx, workspaceId: string, id: string): Promise<boolean> {
  const now = ctx.clock.now();
  const res = await ctx.db.memory.updateMany({
    where: { id, workspaceId, status: 'active', needsReview: true, changeReason: REVIEW_DUE_REASON, reviewBy: { lte: now } },
    data: { needsReview: false, changeReason: null, reviewBy: new Date(now.getTime() + REVIEW_AGAIN_DAYS * DAY_MS) },
  });
  return res.count > 0;
}

/** Returns false when there was nothing to delete: no such card, or it was deleted already. */
export async function deleteMemory(ctx: Ctx, workspaceId: string, id: string): Promise<boolean> {
  const { count } = await ctx.db.memory.updateMany({ where: { id, workspaceId, status: { not: 'deleted' } }, data: { status: 'deleted' } });
  return count > 0;
}

/** Undoes a delete; the card comes back exactly as it was. */
export async function undeleteMemory(ctx: Ctx, workspaceId: string, id: string): Promise<void> {
  await ctx.db.memory.updateMany({ where: { id, workspaceId, status: 'deleted' }, data: { status: 'active' } });
}

/** Brings back a replaced card. The card that replaced it becomes history in turn, so only one is current. */
export async function restoreMemory(ctx: Ctx, workspaceId: string, id: string): Promise<void> {
  const mem = await ctx.db.memory.findFirstOrThrow({ where: { id, workspaceId } });
  const now = ctx.clock.now();
  await ctx.db.$transaction(async (tx) => {
    if (mem.supersededById) {
      await tx.memory.updateMany({ where: { id: mem.supersededById, workspaceId, status: 'active' }, data: { status: 'superseded', supersededById: mem.id, supersededAt: now, changeReason: 'The team restored an older card' } });
    }
    await tx.memory.update({ where: { id }, data: { status: 'active', supersededById: null, supersededAt: null, changeReason: null, validUntil: mem.supersededById ? null : mem.validUntil, disputed: false, needsReview: false, disputeGroup: null } });
  });
}

// ─── Learning again ──────────────────────────────────────────────

/** Where a memory's message was said and what it replied to, recovered from its Discord link. */
export type MemoryContext = (m: Memory) => Promise<{ place: string | null; repliedTo: string | null }>;

/** What learning one memory again would do, from a dry run. */
export interface RelearnProposal {
  id: string;
  teamText: string;
  memberQuestion: string | null;
  /** Why it is held now. */
  heldBecause: string | null;
  /** New cards, nothing (a one-off), or held again with `problem`. */
  outcome: 'cards' | 'one_off' | 'held';
  problem: string | null;
  cards: { statement: string; key: string; validFrom: Date | null; validUntil: Date | null; expectedAt: Date | null; reviewBy: Date | null; referee: string[] }[];
}

/**
 * Learns memories again with the current writer, oldest first so updates apply in order:
 * `unwritten` ones saved before memory cards existed, or `held` ones it couldn't turn into cards
 * (cards held for their review date wait for the team instead). Each old row becomes history
 * pointing at what replaced it. A dry run saves nothing and returns what each would become.
 */
export async function relearnMemories(ctx: Ctx, workspaceId: string, which: 'unwritten' | 'held', contextOf: MemoryContext, opts: { dryRun?: boolean } = {}): Promise<{ count: number; proposals: RelearnProposal[] }> {
  const old = await ctx.db.memory.findMany({
    where:
      which === 'unwritten'
        ? { workspaceId, status: 'active', writtenAt: null }
        : { workspaceId, status: 'active', needsReview: true, OR: [{ reviewBy: null }, { reviewBy: { gt: ctx.clock.now() } }] },
    orderBy: [{ sourceAt: 'asc' }, { createdAt: 'asc' }],
  });
  const proposals: RelearnProposal[] = [];
  for (const m of old) {
    const context = await contextOf(m);
    const input: LearnInput = {
      workspaceId,
      kind: m.kind,
      teamText: m.rawContent ?? m.content,
      memberQuestion: m.rawQuestion ?? m.question ?? context.repliedTo,
      place: context.place,
      sourceAt: m.sourceAt ?? m.createdAt,
      sourceMessageUrl: m.sourceMessageUrl,
      sourceMessageId: m.sourceMessageId,
      by: m.createdByUserId,
      answerId: m.answerId,
      deliberate: m.kind === 'correction',
      quiet: true,
      // Learned again, it keeps the area it had, even if its channel has moved since or it had no message.
      areaId: m.areaId,
    };
    if (opts.dryRun) {
      proposals.push(await proposeRelearn(ctx, m, input));
      continue;
    }
    // Out of the referee's way while it's placed again.
    await ctx.db.memory.update({ where: { id: m.id }, data: { needsReview: true } });
    const res = await learn(ctx, input);
    let changeReason = which === 'unwritten' ? 'Rewritten as a memory card' : 'Learned again';
    if (res.durability === 'one_off') changeReason = 'Looked like a one-off, so it is no longer reused';
    await ctx.db.memory.update({
      where: { id: m.id },
      data: { status: 'superseded', supersededById: res.cards[0]?.id ?? null, supersededAt: ctx.clock.now(), changeReason, writtenAt: ctx.clock.now(), needsReview: false },
    });
  }
  return { count: old.length, proposals };
}

/** What `learn` would do with a memory, saving nothing: the writer's cards, and what the referee would decide for each. */
async function proposeRelearn(ctx: Ctx, m: Memory, given: LearnInput): Promise<RelearnProposal> {
  const input = await withArea(ctx, given);
  const written = await writeCards(ctx, input);
  const base = { id: m.id, teamText: input.teamText, memberQuestion: input.memberQuestion ?? null, heldBecause: m.changeReason, problem: written.problem };
  if (written.durability === 'one_off') return { ...base, outcome: 'one_off', cards: [] };
  if (written.problem && !input.deliberate) return { ...base, outcome: 'held', cards: [] };
  const cards: RelearnProposal['cards'] = [];
  for (const card of written.problem ? [rawCard(input)] : written.cards) {
    cards.push({
      statement: card.statement,
      key: `${card.entity ?? '?'} / ${card.attribute ?? '?'}${card.scope ? ` (${card.scope})` : ''}`,
      validFrom: card.validFrom,
      validUntil: card.validUntil,
      expectedAt: card.expectedAt,
      reviewBy: reviewByFor(card, input.sourceAt),
      referee: await refereePreview(ctx, input, card),
    });
  }
  return { ...base, outcome: 'cards', cards };
}

/** The referee's decisions for a card, read-only: what it would replace, withdraw, dispute or override. */
async function refereePreview(ctx: Ctx, input: LearnInput, card: Card): Promise<string[]> {
  const [embedding] = await ctx.embedder.embed([indexText(card, input.teamText)], input.workspaceId);
  const memories = await memoryCandidates(ctx.db, input.workspaceId, card, embedding, ctx.clock.now(), [], [], input.areaId ?? null);
  const chunks = card.expectedAt ? [] : await chunkCandidates(ctx.db, input.workspaceId, embedding);
  if (!memories.length && !chunks.length) return [];
  const decisions = await judge(ctx, input, card, memories, chunks);
  if (!decisions) return ['The referee did not answer, so a card with the same key would be disputed'];
  const shown = (d: Decision | undefined) => d && !['unrelated', 'adds'].includes(d.relation);
  const undecided = (x: MemoryCandidate) => !decisions.has(x.ref) && x.entity !== null && x.entity === card.entity && x.attribute === card.attribute;
  return [
    ...memories.filter((x) => comparable(card, x) && shown(decisions.get(x.ref))).map((x) => `${decisions.get(x.ref)?.relation}: "${x.content.slice(0, 160)}" (${decisions.get(x.ref)?.reason})`),
    ...memories.filter((x) => comparable(card, x) && undecided(x)).map((x) => `disputed: "${x.content.slice(0, 160)}" (the referee didn't decide on this card with the same key)`),
    ...chunks.filter((x) => ['replaces', 'withdraws'].includes(decisions.get(x.ref)?.relation ?? '')).map((x) => `overrides docs "${x.title}${x.heading ? ` › ${x.heading}` : ''}" (${decisions.get(x.ref)?.reason})`),
  ];
}
