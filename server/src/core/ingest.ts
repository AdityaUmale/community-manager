import { createHash, randomUUID } from 'node:crypto';
import { CHUNKER_VERSION, chunkDocument } from '../adapters/ingest/chunker';
import { crawlSite } from '../adapters/ingest/crawler';
import { extractMarkdown } from '../adapters/ingest/extract';
import { limits } from '../config/limits';
import { logger } from '../config/logger';
import type { Source } from '../generated/prisma/client';
import { track } from './analytics';
import type { Ctx } from './context';
import type { DocEdit } from './memory';
import { isReleaseSource, syncReleases } from './releases';
import { vec } from './vectors';

const UNTITLED = 'Pasted docs';

/** A section's fingerprint: the same heading and text always gets the same hash. */
export function chunkHash(heading: string, text: string): string {
  return createHash('sha256').update(`${heading}\n${text}`).digest('hex');
}

export interface DocInput {
  url: string;
  title: string;
  text: string;
  /** When the text was published, when that is known (a release's notes); otherwise new text is dated when it is first seen. */
  at?: Date;
}

/** `areaId` keeps a new source to one area from its first sync (docs/communities-plan.md § 6.6); null is everyone. */
export async function addSource(ctx: Ctx, workspaceId: string, kind: 'docs_site' | 'github_repo', url: string, areaId: string | null = null) {
  const source = await ctx.db.source.upsert({
    where: { workspaceId_kind_url: { workspaceId, kind, url } },
    create: { workspaceId, kind, url, areaId },
    update: {},
  });
  await queueSync(ctx, source.id);
  return source;
}

export async function queueSync(ctx: Ctx, sourceId: string): Promise<void> {
  await ctx.queue.enqueue('source.sync', { sourceId }, { jobId: `sync:${sourceId}:${ctx.clock.now().getTime()}` });
}

/**
 * A PDF the team uploaded (a handbook, course notes, rules), kept as text like pasted docs and
 * titled with its file name, so uploading the same file again updates it. Null when it has no
 * text to read (a scanned PDF). `cut` is true when the text was longer than a doc may be.
 */
export async function addPdfSource(ctx: Ctx, workspaceId: string, fileName: string, bytes: Uint8Array, areaId: string | null = null): Promise<{ source: Awaited<ReturnType<typeof addTextSource>>; cut: boolean } | null> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(bytes);
  if (doc.numPages > limits.pdfUploadMaxPages) throw new Error(`That PDF has ${doc.numPages} pages; the limit is ${limits.pdfUploadMaxPages}`);
  const { text } = await extractText(doc, { mergePages: true });
  const body = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (body.length < 40) return null;
  const title = fileName.replace(/\.pdf$/i, '').replace(/[\r\n#]+/g, ' ').trim().slice(0, 120) || 'Uploaded PDF';
  const room = limits.textDocMaxChars - title.length - 4;
  return { source: await addTextSource(ctx, workspaceId, `# ${title}\n\n${body.slice(0, room)}`, areaId), cut: body.length > room };
}

/**
 * Docs pasted in the dashboard (usually written by the founder's AI agent from
 * our prompt). The title is the first heading. It syncs like any source, so a
 * chunker change re-chunks it too. It has no public link, so answers show none.
 */
export async function addTextSource(ctx: Ctx, workspaceId: string, content: string, areaId: string | null = null) {
  const title = extractMarkdown(content, UNTITLED).title.slice(0, 200);
  // Pasting a doc with the same title in the same area is a new version of it: only the sections that changed count as
  // new. One with that title in another area is a different doc, so neither replaces the other.
  const earlier = title === UNTITLED ? null : await ctx.db.source.findFirst({ where: { workspaceId, kind: 'text', areaId, title: { equals: title, mode: 'insensitive' } }, omit: { content: true } });
  if (earlier) {
    const updated = await ctx.db.source.update({ where: { id: earlier.id }, data: { title, content }, omit: { content: true } });
    await queueSync(ctx, earlier.id);
    return updated;
  }
  const source = await ctx.db.source.create({ data: { workspaceId, kind: 'text', url: `text:${randomUUID()}`, title, content, areaId }, omit: { content: true } });
  await queueSync(ctx, source.id);
  return source;
}

async function loadDocs(ctx: Ctx, source: Source): Promise<DocInput[]> {
  if (source.kind === 'text') {
    const page = extractMarkdown(source.content ?? '', source.title ?? 'Pasted docs');
    return [{ url: source.url, title: page.title, text: page.text }];
  }
  if (source.kind === 'docs_site') {
    const pages = await crawlSite(ctx.fetch, source.url);
    return pages.map((p) => ({ url: p.url, title: p.title, text: p.text }));
  }
  const connection = await ctx.db.trackerConnection.findFirst({ where: { workspaceId: source.workspaceId, provider: 'github' } });
  if (!connection) throw new Error('GitHub source needs a connected GitHub repo');
  const docs = await ctx.trackers(connection).listRepoDocs();
  return docs.map((d) => {
    const page = extractMarkdown(d.content, d.path);
    return { url: d.url, title: page.title, text: page.text };
  });
}

/** Re-sync: unchanged pages (same content hash) are skipped; vanished pages are removed. */
export async function syncSource(ctx: Ctx, sourceId: string): Promise<{ pages: number; changed: number }> {
  const source = await ctx.db.source.findUniqueOrThrow({ where: { id: sourceId } });
  if (isReleaseSource(source)) {
    const { releases, fresh } = await syncReleases(ctx, source.workspaceId);
    return { pages: releases, changed: fresh };
  }
  await ctx.db.source.update({ where: { id: sourceId }, data: { status: 'syncing', error: null } });
  const started = ctx.clock.now().getTime();
  try {
    const docs = await loadDocs(ctx, source);
    let changed = 0;
    const keep = new Set<string>();
    for (const doc of docs) {
      keep.add(doc.url);
      if (await upsertDocument(ctx, source.workspaceId, sourceId, doc)) changed++;
    }
    const removed = await ctx.db.document.deleteMany({ where: { sourceId, url: { notIn: [...keep] } } });
    await ctx.db.source.update({ where: { id: sourceId }, data: { status: 'ready', lastSyncedAt: ctx.clock.now() } });
    // The docs changed, so the product profile is re-drafted (unless the team has edited it).
    if (changed || removed.count) await ctx.queue.enqueue('profile.draft', { workspaceId: source.workspaceId });
    track(ctx, 'knowledge_ingestion_completed', { workspaceId: source.workspaceId, props: { source_kind: source.kind, documents: docs.length, duration_ms: ctx.clock.now().getTime() - started } });
    return { pages: docs.length, changed };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ sourceId, err: message }, 'source sync failed');
    await ctx.db.source.update({ where: { id: sourceId }, data: { status: 'error', error: message } });
    track(ctx, 'knowledge_ingestion_failed', { workspaceId: source.workspaceId, props: { source_kind: source.kind, reason: 'sync_error' } });
    throw err;
  }
}

export async function upsertDocument(ctx: Ctx, workspaceId: string, sourceId: string, doc: DocInput): Promise<boolean> {
  const contentHash = createHash('sha256').update(`v${CHUNKER_VERSION}\n${doc.title}\n${doc.text}`).digest('hex');
  const existing = await ctx.db.document.findUnique({ where: { sourceId_url: { sourceId, url: doc.url } } });
  if (existing?.contentHash === contentHash) return false;
  const document = existing
    ? await ctx.db.document.update({ where: { id: existing.id }, data: { title: doc.title, contentHash } })
    : await ctx.db.document.create({ data: { workspaceId, sourceId, url: doc.url, title: doc.title, contentHash } });

  // Sections whose text didn't change keep their chunk and the date it first appeared, so a
  // re-paste to fix one typo doesn't make every old sentence look newer than a team update.
  const pieces = chunkDocument(doc.title, doc.text);
  const old = await ctx.db.chunk.findMany({ where: { documentId: document.id }, select: { id: true, ordinal: true, heading: true, text: true, contentHash: true, overriddenByMemoryId: true } });
  const unclaimed = new Map(old.map((c) => [c.id, c]));
  const fresh: typeof pieces = [];
  for (const p of pieces) {
    const same = [...unclaimed.values()].find((c) => c.contentHash === chunkHash(p.heading, p.text));
    if (!same) {
      fresh.push(p);
      continue;
    }
    unclaimed.delete(same.id);
    if (same.ordinal !== p.ordinal) await ctx.db.chunk.update({ where: { id: same.id }, data: { ordinal: p.ordinal } });
  }
  const removed = [...unclaimed.values()];
  await ctx.db.chunk.deleteMany({ where: { id: { in: removed.map((c) => c.id) } } });
  if (!fresh.length) return true;

  const vectors = await ctx.embedder.embed(fresh.map((p) => p.text), workspaceId);
  const edits: DocEdit[] = [];
  // A chunk gets its source's area as it's written, under the source's lock (`setSourceArea` takes it too), so an
  // area's docs are never briefly open to everyone, even while the area is being changed.
  await ctx.db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${sourceId}))::text AS locked`;
      const areaId = (await tx.source.findUnique({ where: { id: sourceId }, select: { areaId: true } }))?.areaId ?? null;
      for (let i = 0; i < fresh.length; i++) {
        const p = fresh[i];
        const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "Chunk" (id, "workspaceId", "documentId", ordinal, heading, text, embedding, tsv, "contentHash", "firstSeenAt", "areaId")
      VALUES (gen_random_uuid(), ${workspaceId}, ${document.id}, ${p.ordinal}, ${p.heading}, ${p.text},
              ${vec(vectors[i])}::vector, to_tsvector('english', ${p.text}), ${chunkHash(p.heading, p.text)}, ${doc.at ?? ctx.clock.now()}, ${areaId})
          RETURNING id`;
        // An edited section: the same heading had other text before (or it's the only section that changed).
        const before = removed.filter((c) => c.heading === p.heading);
        const was = before.length ? before : removed.length === 1 && fresh.length === 1 ? removed : [];
        if (was.length) edits.push({ chunkId: rows[0].id, oldText: was.map((c) => c.text).join('\n\n'), overriddenBy: was.flatMap((c) => (c.overriddenByMemoryId ? [c.overriddenByMemoryId] : [])) });
      }
    },
    { timeout: 60_000, maxWait: 30_000 },
  );
  if (edits.length) await ctx.queue.enqueue('memory.reconcile_docs', { workspaceId, edits }, { jobId: `reconcile:${document.id}:${contentHash.slice(0, 16)}` });
  return true;
}
