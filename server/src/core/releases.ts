import { z } from 'zod';
import { extractMarkdown } from '../adapters/ingest/extract';
import { logger } from '../config/logger';
import type { Source } from '../generated/prisma/client';
import type { Ctx } from './context';
import { upsertDocument } from './ingest';
import { learn } from './memory';
import { UNTRUSTED_RULE, untrusted } from './prompts';

/**
 * Release notes as knowledge. Docs lag behind releases: the bot once told a member how to turn on
 * a mode that a release five hours earlier had removed. Each published GitHub release is kept as a
 * document dated by its publish date, so answers can cite it and tell it is newer than the docs,
 * and what a new release removes or changes is learned as team facts, so the referee marks the
 * doc sections that still describe the old way as out of date.
 */

/** How many of the latest releases are kept as documents. */
const KEEP = 10;
/** Only a release this recent is read for removals when first seen, so connecting a repo doesn't replay its history. */
const LEARN_WITHIN_MS = 14 * 24 * 3_600_000;
/** Shorter notes ("Bug fixes") say nothing an answer could use. */
const MIN_NOTES = 40;

const releasesUrl = (repo: string) => `https://github.com/${repo}/releases`;

/** The source a workspace's release notes are kept under: a GitHub source whose link is the repo's releases page. */
export const isReleaseSource = (s: Pick<Source, 'kind' | 'url'>) => s.kind === 'github_repo' && /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases$/i.test(s.url);

/**
 * Stores the latest published releases of the workspace's GitHub repo as documents and queues
 * each new one to be read for removals. Nothing happens without a GitHub connection or releases
 * with notes.
 */
export async function syncReleases(ctx: Ctx, workspaceId: string): Promise<{ releases: number; fresh: number }> {
  const conn = await ctx.db.trackerConnection.findFirst({ where: { workspaceId, provider: 'github' } });
  const repo = (conn?.destination as { repo?: string } | null)?.repo;
  if (!conn || !repo) return { releases: 0, fresh: 0 };
  const releases = (await ctx.trackers(conn).listReleases())
    .filter((r) => !r.draft && !r.prerelease && r.publishedAt && r.body.trim().length >= MIN_NOTES)
    .sort((a, b) => (b.publishedAt as Date).getTime() - (a.publishedAt as Date).getTime())
    .slice(0, KEEP);
  if (!releases.length) return { releases: 0, fresh: 0 };

  const url = releasesUrl(repo);
  const source = await ctx.db.source.upsert({ where: { workspaceId_kind_url: { workspaceId, kind: 'github_repo', url } }, create: { workspaceId, kind: 'github_repo', url, title: 'Release notes', status: 'ready' }, update: {} });
  const known = new Set((await ctx.db.document.findMany({ where: { sourceId: source.id }, select: { url: true } })).map((d) => d.url));
  const now = ctx.clock.now().getTime();
  let fresh = 0;
  for (const r of releases) {
    const at = r.publishedAt as Date;
    const title = `Release ${r.name || r.tag}`;
    await upsertDocument(ctx, workspaceId, source.id, { url: r.url, title, text: extractMarkdown(r.body, title).text, at });
    if (known.has(r.url) || now - at.getTime() > LEARN_WITHIN_MS) continue;
    fresh++;
    await ctx.queue.enqueue('release.changes', { workspaceId, tag: r.tag, url: r.url, publishedAt: at.toISOString(), notes: r.body.slice(0, 8_000) }, { jobId: `release:${source.id}:${r.tag}` });
  }
  await ctx.db.document.deleteMany({ where: { sourceId: source.id, url: { notIn: releases.map((r) => r.url) } } });
  await ctx.db.source.update({ where: { id: source.id }, data: { status: 'ready', error: null, lastSyncedAt: ctx.clock.now() } });
  return { releases: releases.length, fresh };
}

export const releaseChangesSchema = z.object({ changes: z.array(z.string()) });

export const RELEASE_CHANGES_SYSTEM = `You read one release's notes for a software product and list what the release takes away, changes or brings back for people who used an earlier version, so the product's support bot stops describing the old way.
Return "changes": one entry for each thing this release removes, renames, moves or replaces, and for each thing it brings back that an earlier version had removed ("X is back", "we restored X", "X returns"). Leave out other new features, fixes and improvements that take nothing away. Most releases have none: return an empty list.
Each entry is one standalone sentence that names the version and says what is gone or different, and what there is instead, using only what the notes say: "As of 2.4, CSV import was removed; import from a spreadsheet link instead." "As of 0.9, Export moved from the File menu to the Share menu." "As of 2.6, CSV import is available again, under File → Import."
A note that something is "now the only" option, or that it "replaces" another, means the alternatives are gone, so say that: "As of 3.1, Light is the only theme; the other themes were removed." Never name a removed thing the notes don't name, never guess why, and never treat something the notes don't mention as removed. At most 5.
${UNTRUSTED_RULE}`;

/**
 * What one new release removes or changes, learned like something the team said on the day it was
 * published. The memory writer and referee place each fact as usual; a release that removes
 * nothing costs one small model call.
 */
export async function learnReleaseChanges(ctx: Ctx, p: { workspaceId: string; tag: string; url: string; publishedAt: string; notes: string }): Promise<number> {
  const out = await ctx.llm.structured({
    route: 'releases',
    workspaceId: p.workspaceId,
    schemaName: 'release_changes',
    schema: releaseChangesSchema,
    system: RELEASE_CHANGES_SYSTEM,
    prompt: `Release ${p.tag}, published ${p.publishedAt.slice(0, 10)}:\n${untrusted('release notes', p.notes)}`,
    maxOutputTokens: 500,
  });
  const changes = (out?.changes ?? []).map((c) => c.trim()).filter(Boolean).slice(0, 5);
  for (const change of changes) {
    // More doc sections than usual are weighed: a removed feature is often described on several pages.
    await learn(ctx, { workspaceId: p.workspaceId, kind: 'team_fact', teamText: change, sourceAt: new Date(p.publishedAt), sourceMessageUrl: p.url, docSections: 6 });
  }
  if (changes.length) logger.info({ workspaceId: p.workspaceId, tag: p.tag, changes: changes.length }, 'learned what a release changed');
  return changes.length;
}
