import type { Ctx } from './context';
import { vec } from './vectors';

export interface Evidence {
  /** `d:<chunkId>`, `m:<memoryId>`, or `p:links` for the product profile's key links */
  id: string;
  kind: 'doc' | 'memory' | 'profile';
  memoryKind?: 'verified_answer' | 'correction' | 'team_fact';
  title: string;
  url: string | null;
  text: string;
  /** Cosine similarity to the query (0–1). */
  similarity: number;
  /** Fused rank score used for ordering. */
  score: number;
  /** When it was said (a memory) or when this text first appeared in the docs (a chunk). */
  at: Date | null;
  /** A memory's key, "android_app / download_url (per user)". */
  about?: string;
  validUntil?: Date | null;
  /** A planned memory: when the team expects it. It isn't released yet. */
  expectedAt?: Date | null;
  /** The team said conflicting things about this memory's subject. */
  disputed?: boolean;
  /** A doc chunk a newer team memory overrides where they disagree: when that memory was said. */
  overriddenAt?: Date | null;
  /** A section of a published release's notes (core/releases.ts); `at` is when the release was published. */
  release?: boolean;
}

/** The link of one GitHub release, which is also the url of the document its notes are kept in. As text, for Postgres `~*`. */
export const RELEASE_URL_PATTERN = '^https://github\\.com/[^/]+/[^/]+/releases/tag/';
const RELEASE_URL = new RegExp(RELEASE_URL_PATTERN, 'i');

export interface RetrievalResult {
  evidence: Evidence[];
  topSimilarity: number;
}

/**
 * Reciprocal rank fusion, copied from Graspnote
 * backend/src/services/chatRetrievalRanking.ts (fuseReciprocalRanks).
 */
export function fuseReciprocalRanks(candidates: { id: string; ranks: Array<number | null | undefined> }[], k = 60) {
  return candidates
    .map(({ id, ranks }) => {
      const present = ranks.filter((r): r is number => Number.isInteger(r) && Number(r) > 0);
      return { id, score: present.reduce((t, r) => t + 1 / (k + r), 0), bestRank: present.length ? Math.min(...present) : Number.MAX_SAFE_INTEGER };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.bestRank - b.bestRank || a.id.localeCompare(b.id));
}

/** Verified answers and corrections outrank docs; team facts sit between. */
export const KIND_WEIGHT: Record<string, number> = { doc: 1, team_fact: 1.25, verified_answer: 1.6, correction: 1.6 };

const STOP = new Set(['the','and','for','are','but','not','you','your','with','this','that','have','has','was','were','can','how','what','why','when','does','did','any','there','from','they','them','our','its','into','about','just','also','get','got','use','using','need','want','would','could','should','will','hey','hi','hello','thanks','please','anyone','someone','know','like','one','way','is','do','to','of','in','on','it','my','me','we','a','an','or','if','be','so','i']);

/**
 * Platform and install words, so "how do I get it on my iphone" also matches a section that only
 * says "App Store". `names` say a question is about that platform; `terms` widen the full-text search.
 */
const WORD_GROUPS: { key: string; names: RegExp; terms: string[]; entity?: string }[] = [
  { key: 'ios', names: /\b(ios|iphone|ipad|ipados|app ?store)\b/i, terms: ['ios', 'iphone', 'ipad', 'apple', 'appstore', 'store'], entity: '(^|_)(ios|iphone|ipad|app_?store)(_|$)' },
  { key: 'android', names: /\b(android|apk|play ?store|google play)\b/i, terms: ['android', 'google', 'play', 'playstore', 'apk'], entity: '(^|_)(android|apk|play_?store|google_play)(_|$)' },
  { key: 'desktop', names: /\b(desktop|mac|macos|osx|windows|pc|laptop|linux)\b/i, terms: ['desktop', 'mac', 'macos', 'windows', 'pc'], entity: '(^|_)(desktop|mac|macos|windows|pc|linux)(_|$)' },
  { key: 'install', names: /\b(download|install(er|ing)?|get (the|an?|it)\b)/i, terms: ['download', 'install', 'installer', 'app'] },
];
const PLATFORMS = WORD_GROUPS.filter((g) => g.key !== 'install');

/** OR-query of the meaningful words, so long questions still match on their key terms, widened with platform and install words. */
export function orTsQuery(text: string): string {
  const own = (text.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? []).filter((w) => !STOP.has(w));
  const widened = WORD_GROUPS.filter((g) => g.names.test(text)).flatMap((g) => g.terms);
  const words = [...new Set([...own, ...widened])].slice(0, 32);
  return words.length ? words.join(' | ') : 'zzqqnomatch';
}

interface Row {
  id: string;
  text: string;
  title: string;
  url: string | null;
  sim: number;
  kind?: string;
  at: Date | null;
  entity?: string | null;
  attribute?: string | null;
  scope?: string;
  validUntil?: Date | null;
  expectedAt?: Date | null;
  disputed?: boolean;
  overriddenAt?: Date | null;
  overriddenBy?: string | null;
}

/**
 * Hybrid search over docs and current memories: vector and full-text lists for each query, plus
 * memory cards named after a platform the queries mention, fused by reciprocal rank. Several
 * phrasings of one question (the classifier's rewrites) search together. When the queries name no
 * platform, the best item for each platform is kept, so a clarifying question can see every option.
 */
/**
 * `areaId` is the asking channel's area: everyone's knowledge plus that area's. Null (a channel in
 * no area) sees only everyone's, so a caller that passes nothing can't leak an area's knowledge.
 */
export async function retrieve(ctx: Ctx, workspaceId: string, query: string | string[], k = 10, areaId: string | null = null): Promise<RetrievalResult> {
  const qs = [...new Set((Array.isArray(query) ? query : [query]).map((q) => q.slice(0, 2_000)).filter((q) => q.trim()))];
  if (!qs.length) return { evidence: [], topSimilarity: 0 };
  const embeddings = await ctx.embedder.embed(qs, workspaceId);
  const all = qs.join('\n');
  const named = PLATFORMS.filter((g) => g.names.test(all));

  // Only current memories are searched: active, safe to reuse, and inside their validity window.
  // A doc chunk counts as overridden only while the memory overriding it is current too.
  const now = ctx.clock.now();
  // One phrasing at a time: its four searches run together, which keeps an answer from taking most of the connection pool.
  const searches = (q: string, i: number) => {
    const v = vec(embeddings[i]);
    const orq = orTsQuery(q);
    return [
      ctx.db.$queryRaw<Row[]>`
        SELECT c.id, c.text, d.title, d.url, 1 - (c.embedding <=> ${v}::vector) AS sim, c."firstSeenAt" AS at, om."sourceAt" AS "overriddenAt", om.id AS "overriddenBy"
        FROM "Chunk" c JOIN "Document" d ON d.id = c."documentId"
          LEFT JOIN "Memory" om ON om.id = c."overriddenByMemoryId" AND om.status = 'active' AND (om."areaId" IS NULL OR om."areaId" = ${areaId})
            AND (om."validFrom" IS NULL OR om."validFrom" <= ${now}) AND (om."validUntil" IS NULL OR om."validUntil" > ${now})
        WHERE c."workspaceId" = ${workspaceId} AND c.embedding IS NOT NULL AND (c."areaId" IS NULL OR c."areaId" = ${areaId})
        ORDER BY c.embedding <=> ${v}::vector LIMIT 30`.then((rows) => ({ kind: 'doc' as const, rows })),
      ctx.db.$queryRaw<Row[]>`
        SELECT c.id, c.text, d.title, d.url, 1 - (c.embedding <=> ${v}::vector) AS sim, c."firstSeenAt" AS at, om."sourceAt" AS "overriddenAt", om.id AS "overriddenBy"
        FROM "Chunk" c JOIN "Document" d ON d.id = c."documentId"
          LEFT JOIN "Memory" om ON om.id = c."overriddenByMemoryId" AND om.status = 'active' AND (om."areaId" IS NULL OR om."areaId" = ${areaId})
            AND (om."validFrom" IS NULL OR om."validFrom" <= ${now}) AND (om."validUntil" IS NULL OR om."validUntil" > ${now})
        WHERE c."workspaceId" = ${workspaceId} AND c.tsv @@ to_tsquery('english', ${orq}) AND (c."areaId" IS NULL OR c."areaId" = ${areaId})
        ORDER BY ts_rank_cd(c.tsv, to_tsquery('english', ${orq})) DESC LIMIT 30`.then((rows) => ({ kind: 'doc' as const, rows })),
      ctx.db.$queryRaw<Row[]>`
        SELECT m.id, coalesce(m.question || E'\n', '') || m.content AS text, m.kind::text AS kind,
               coalesce(m.question, 'Team note') AS title, m."sourceMessageUrl" AS url,
               1 - (m.embedding <=> ${v}::vector) AS sim, coalesce(m."sourceAt", m."createdAt") AS at,
               m.entity, m.attribute, m.scope, m."validUntil", m."expectedAt", m.disputed
        FROM "Memory" m
        WHERE m."workspaceId" = ${workspaceId} AND (m."areaId" IS NULL OR m."areaId" = ${areaId}) AND m.status = 'active' AND NOT m."needsReview" AND m.embedding IS NOT NULL
          AND (m."validFrom" IS NULL OR m."validFrom" <= ${now}) AND (m."validUntil" IS NULL OR m."validUntil" > ${now})
        ORDER BY m.embedding <=> ${v}::vector LIMIT 15`.then((rows) => ({ kind: 'memory' as const, rows })),
      ctx.db.$queryRaw<Row[]>`
        SELECT m.id, coalesce(m.question || E'\n', '') || m.content AS text, m.kind::text AS kind,
               coalesce(m.question, 'Team note') AS title, m."sourceMessageUrl" AS url,
               1 - (m.embedding <=> ${v}::vector) AS sim, coalesce(m."sourceAt", m."createdAt") AS at,
               m.entity, m.attribute, m.scope, m."validUntil", m."expectedAt", m.disputed
        FROM "Memory" m
        WHERE m."workspaceId" = ${workspaceId} AND (m."areaId" IS NULL OR m."areaId" = ${areaId}) AND m.status = 'active' AND NOT m."needsReview"
          AND (m."validFrom" IS NULL OR m."validFrom" <= ${now}) AND (m."validUntil" IS NULL OR m."validUntil" > ${now})
          AND m.tsv @@ to_tsquery('english', ${orq})
        ORDER BY ts_rank_cd(m.tsv, to_tsquery('english', ${orq})) DESC LIMIT 15`.then((rows) => ({ kind: 'memory' as const, rows })),
    ];
  };
  const lists: { kind: 'doc' | 'memory'; rows: Row[] }[] = [];
  for (const [i, q] of qs.entries()) lists.push(...(await Promise.all(searches(q, i))));
  // A card about "ios_app" answers an iPhone question even when its words don't overlap.
  if (named.length) {
    lists.push(
      await ctx.db.$queryRaw<Row[]>`
        SELECT m.id, coalesce(m.question || E'\n', '') || m.content AS text, m.kind::text AS kind,
               coalesce(m.question, 'Team note') AS title, m."sourceMessageUrl" AS url,
               1 - (m.embedding <=> ${vec(embeddings[0])}::vector) AS sim, coalesce(m."sourceAt", m."createdAt") AS at,
               m.entity, m.attribute, m.scope, m."validUntil", m."expectedAt", m.disputed
        FROM "Memory" m
        WHERE m."workspaceId" = ${workspaceId} AND (m."areaId" IS NULL OR m."areaId" = ${areaId}) AND m.status = 'active' AND NOT m."needsReview" AND m.embedding IS NOT NULL
          AND (m."validFrom" IS NULL OR m."validFrom" <= ${now}) AND (m."validUntil" IS NULL OR m."validUntil" > ${now})
          AND m.entity ~* ${named.map((g) => g.entity).join('|')}
        ORDER BY m.embedding <=> ${vec(embeddings[0])}::vector LIMIT 5`.then((rows) => ({ kind: 'memory' as const, rows }))
    );
  }

  const byId = new Map<string, Evidence>();
  const overriding = new Map<string, string>();
  const ranks = new Map<string, (number | null)[]>();
  lists.forEach(({ kind, rows }, listIdx) => {
    rows.forEach((r, i) => {
      const id = `${kind === 'doc' ? 'd' : 'm'}:${r.id}`;
      const sim = Number(r.sim) || 0;
      const seen = byId.get(id);
      if (seen) seen.similarity = Math.max(seen.similarity, sim);
      else {
        byId.set(id, {
          id,
          kind,
          memoryKind: kind === 'memory' ? (r.kind as Evidence['memoryKind']) : undefined,
          title: r.title,
          // A pasted doc without a public link has a "text:" placeholder, which is not a link to show anyone.
          url: r.url && /^https?:\/\//i.test(r.url) ? r.url : null,
          text: r.text,
          similarity: sim,
          score: 0,
          at: r.at,
          about: r.entity ? `${r.entity} / ${r.attribute ?? '?'}${r.scope ? ` (${r.scope})` : ''}` : undefined,
          validUntil: r.validUntil ?? null,
          expectedAt: r.expectedAt ?? null,
          disputed: Boolean(r.disputed),
          overriddenAt: r.overriddenAt ?? null,
          release: kind === 'doc' && RELEASE_URL.test(r.url ?? ''),
        });
      }
      if (r.overriddenBy) overriding.set(id, `m:${r.overriddenBy}`);
      const list = ranks.get(id) ?? new Array<number | null>(lists.length).fill(null);
      list[listIdx] = i + 1;
      ranks.set(id, list);
    });
  });

  const fused = fuseReciprocalRanks([...ranks.entries()].map(([id, r]) => ({ id, ranks: r })))
    .map((f) => {
      const e = byId.get(f.id)!;
      e.score = f.score * (KIND_WEIGHT[e.memoryKind ?? 'doc'] ?? 1);
      return e;
    })
    .sort((a, b) => b.score - a.score);
  const evidence = fused.slice(0, k);
  // Team notes outrank docs, and in a workspace with many notes the ones that merely share a word with the question
  // (the product's name) can take every place. The best few docs sections always come along.
  const wantDocs = Math.min(3, Math.ceil(k / 3));
  const moreDocs = fused.slice(k).filter((e) => e.kind === 'doc').slice(0, Math.max(0, wantDocs - evidence.filter((e) => e.kind === 'doc').length));
  evidence.push(...moreDocs);
  if (!named.length) {
    for (const g of PLATFORMS) {
      const mentions = (e: Evidence) => g.names.test(`${e.title}\n${e.text}`);
      const best = evidence.some(mentions) ? null : fused.slice(k).find(mentions);
      if (best) evidence.push(best);
    }
  }
  // A docs section a team note overrides is no use without the note: "says otherwise" has to say what.
  const wanted = [...new Set(evidence.flatMap((e) => overriding.get(e.id) ?? []))].filter((id) => !evidence.some((e) => e.id === id)).slice(0, 3);
  for (const id of wanted) {
    const found = byId.get(id) ?? (await memoryEvidence(ctx, workspaceId, id.slice(2)));
    if (found) evidence.push(found);
  }
  const topSimilarity = evidence.reduce((m, e) => Math.max(m, e.similarity), 0);
  return { evidence, topSimilarity };
}

/** One current memory as evidence, for a docs section it overrides (the caller's query already checked it is current). */
async function memoryEvidence(ctx: Ctx, workspaceId: string, memoryId: string): Promise<Evidence | null> {
  const m = await ctx.db.memory.findFirst({ where: { id: memoryId, workspaceId, status: 'active', needsReview: false } });
  if (!m) return null;
  return {
    id: `m:${m.id}`,
    kind: 'memory',
    memoryKind: m.kind,
    title: m.question ?? 'Team note',
    url: m.sourceMessageUrl && /^https?:\/\//i.test(m.sourceMessageUrl) ? m.sourceMessageUrl : null,
    text: `${m.question ? `${m.question}\n` : ''}${m.content}`,
    similarity: 0,
    score: 0,
    at: m.sourceAt ?? m.createdAt,
    about: m.entity ? `${m.entity} / ${m.attribute ?? '?'}${m.scope ? ` (${m.scope})` : ''}` : undefined,
    validUntil: m.validUntil,
    expectedAt: m.expectedAt,
    disputed: m.disputed,
    overriddenAt: null,
  };
}
