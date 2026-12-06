import type { Ctx } from './context';
import { forType } from './communityTypes';
import { profileDraftSchema, PROFILE_DRAFT_SYSTEM, untrusted } from './prompts';
import { communityTypeOf } from './workspace';

/**
 * The product profile as prompt text. Trusted only once the team has saved
 * it: until then it is the model's draft of crawled pages, so it stays untrusted.
 */
export async function profileText(ctx: Ctx, workspaceId: string): Promise<{ text: string; reviewed: boolean }> {
  const p = await ctx.db.productProfile.findUnique({ where: { workspaceId } });
  if (!p) return { text: '', reviewed: false };
  const links = (p.links as { label: string; url: string }[]) ?? [];
  const team = (p.team as { name: string; role?: string }[]) ?? [];
  const text = [
    p.name && `Name: ${p.name}`,
    p.oneLiner && `What it is: ${p.oneLiner}`,
    p.audience && `Who it's for: ${p.audience}`,
    p.pricing && `Pricing: ${p.pricing}`,
    links.length && `Key links: ${links.map((l) => `${l.label} ${l.url}`).join('; ')}`,
    team.length && `Team: ${team.map((t) => `${t.name}${t.role ? ` (${t.role})` : ''}`).join(', ')}`,
    p.tone && `Tone: ${p.tone}`,
    p.extra && `Notes: ${p.extra}`,
  ]
    .filter(Boolean)
    .join('\n');
  return { text: p.editedAt || !text ? text : untrusted('drafted product profile', text), reviewed: Boolean(p.editedAt) };
}

/**
 * The profile's key links as an evidence item the answer step can cite and link (`p:links`), so a
 * download or sign-up link that lives only in the profile isn't stripped from answers.
 */
/** Which of a drafted profile's links the docs contain, per profile version: the check scans the docs, so it runs once, not on every answer. */
const knownLinkCache = new Map<string, Set<string>>();

export async function profileLinks(ctx: Ctx, workspaceId: string): Promise<{ text: string; reviewed: boolean; at: Date | null } | null> {
  const p = await ctx.db.productProfile.findUnique({ where: { workspaceId } });
  if (!p) return null;
  const all = ((p.links as { label: string; url: string }[] | null) ?? []).filter((l) => /^https?:\/\//i.test(l.url));
  const version = `${workspaceId}:${p.draftedAt?.getTime() ?? 0}:${JSON.stringify(all)}`;
  let known = knownLinkCache.get(version);
  if (!known && !p.editedAt) {
    // A drafted profile's link counts only when the docs contain it word for word: the drafter may have made it up.
    known = new Set<string>();
    for (const l of all) {
      // Only public docs vouch for a link: the profile goes into answers in every channel.
      if ((await ctx.db.document.count({ where: { workspaceId, url: l.url, source: { areaId: null } } })) || (await ctx.db.chunk.count({ where: { workspaceId, areaId: null, text: { contains: l.url } } }))) known.add(l.url);
    }
    knownLinkCache.set(version, known);
  }
  const links = p.editedAt ? all : all.filter((l) => known?.has(l.url));
  if (!links.length) return null;
  return { text: `${p.name ? `${p.name} key links:` : 'Key links:'}\n${links.map((l) => `- ${l.label}: ${l.url}`).join('\n')}`, reviewed: Boolean(p.editedAt), at: p.editedAt ?? p.draftedAt };
}

/** Pasted docs describe the whole product, so they come first; then a site's overview-like pages. */
function profileRank(url: string): number {
  if (url.startsWith('text:')) return 0;
  if (/pricing|overview|introduction|quickstart|faq|about|index|\/docs\/?$/i.test(url)) return 1;
  return 2;
}

/**
 * Drafts the profile from ingested pages, and drafts it again whenever the docs
 * change, until the team saves its own edits; it never overwrites those.
 */
export async function draftProfile(ctx: Ctx, workspaceId: string): Promise<boolean> {
  const profile = await ctx.db.productProfile.upsert({ where: { workspaceId }, create: { workspaceId }, update: {} });
  if (profile.editedAt) return false;
  // The profile goes into every answer in every channel, so it's drafted from public docs only (docs/communities-plan.md § 6.6).
  const docs = await ctx.db.document.findMany({ where: { workspaceId, source: { areaId: null } }, orderBy: { url: 'asc' }, take: 60 });
  if (!docs.length) return false;
  const preferred = docs
    .map((d) => ({ d, rank: profileRank(d.url) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 6)
    .map((x) => x.d);
  const chunks = await ctx.db.chunk.findMany({ where: { documentId: { in: preferred.map((d) => d.id) }, ordinal: { lt: 2 } }, orderBy: [{ documentId: 'asc' }, { ordinal: 'asc' }] });
  const pages = preferred
    .map((d) => untrusted(d.url, chunks.filter((c) => c.documentId === d.id).map((c) => c.text).join('\n').slice(0, 2_500)))
    .join('\n\n');
  const out = await ctx.llm.structured({ route: 'profile', workspaceId, schemaName: 'profile_draft', schema: profileDraftSchema, system: forType(PROFILE_DRAFT_SYSTEM, await communityTypeOf(ctx, workspaceId), 'profile'), prompt: pages, maxOutputTokens: 700 });
  if (!out) return false;
  const known = new Set(docs.map((d) => d.url));
  const links = out.links.filter((l) => known.has(l.url) || docs.some((d) => l.url.startsWith(new URL(d.url).origin))).slice(0, 6);
  await ctx.db.productProfile.update({
    where: { workspaceId },
    data: { name: out.name, oneLiner: out.oneLiner, audience: out.audience, pricing: out.pricing, links, tone: out.tone, draftedAt: ctx.clock.now() },
  });
  return true;
}
