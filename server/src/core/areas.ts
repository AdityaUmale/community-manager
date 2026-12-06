import type { Ctx } from './context';

/**
 * Areas (docs/communities-plan.md § 6.6): named groups of channels, such as paid members or one
 * cohort. What the bot learns in an area's channel stays in that area, and a channel in no area
 * only sees what belongs to everyone. Enforced in the queries, never in a prompt. A workspace
 * without areas has every areaId null, so every filter matches every row and nothing changes.
 */

/** The area a channel belongs to, or null when it's open to everyone. Threads use their parent channel. */
export async function areaOfChannel(ctx: Ctx, communityId: string, channelId: string): Promise<string | null> {
  const row = await ctx.db.areaChannel.findUnique({ where: { communityId_channelId: { communityId, channelId } }, select: { areaId: true } });
  return row?.areaId ?? null;
}

export interface AreaView {
  id: string;
  name: string;
  channels: { communityId: string; channelId: string }[];
}

export async function listAreas(ctx: Ctx, workspaceId: string): Promise<AreaView[]> {
  const areas = await ctx.db.area.findMany({ where: { workspaceId }, include: { channels: { select: { communityId: true, channelId: true } } }, orderBy: { createdAt: 'asc' } });
  return areas.map((a) => ({ id: a.id, name: a.name, channels: a.channels }));
}

/**
 * Creates or updates an area and sets its channels. A channel moves out of any other area it was
 * in. Channels must belong to the workspace's communities.
 */
export async function saveArea(ctx: Ctx, workspaceId: string, input: { id?: string; name: string; channels: { communityId: string; channelId: string }[] }): Promise<AreaView> {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error('An area needs a name');
  const communities = new Set((await ctx.db.community.findMany({ where: { workspaceId }, select: { id: true } })).map((c) => c.id));
  const channels = input.channels.filter((c) => communities.has(c.communityId));
  return ctx.db.$transaction(async (tx) => {
    const area = input.id
      ? await tx.area.update({ where: { id: (await tx.area.findFirstOrThrow({ where: { id: input.id, workspaceId } })).id }, data: { name } })
      : await tx.area.create({ data: { workspaceId, name } });
    await tx.areaChannel.deleteMany({ where: { areaId: area.id } });
    for (const c of channels) {
      await tx.areaChannel.upsert({
        where: { communityId_channelId: { communityId: c.communityId, channelId: c.channelId } },
        create: { areaId: area.id, workspaceId, communityId: c.communityId, channelId: c.channelId },
        update: { areaId: area.id },
      });
    }
    return { id: area.id, name: area.name, channels };
  });
}

/**
 * Deletes an area and frees its channels. What it held keeps the deleted area's id, so it's never
 * answered anywhere: deleting an area can't make paid knowledge public.
 */
export async function deleteArea(ctx: Ctx, workspaceId: string, areaId: string): Promise<boolean> {
  const { count } = await ctx.db.area.deleteMany({ where: { id: areaId, workspaceId } });
  return count > 0;
}

/**
 * Puts a source (and every chunk of it) in an area, or back to everyone with null. It holds the source's lock, which
 * a sync takes while it writes chunks, so a sync never writes a chunk with the old area. The product profile is
 * drafted again, since it's drafted from public docs only.
 */
export async function setSourceArea(ctx: Ctx, workspaceId: string, sourceId: string, areaId: string | null): Promise<boolean> {
  if (areaId && !(await ctx.db.area.findFirst({ where: { id: areaId, workspaceId } }))) return false;
  const moved = await ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${sourceId}))::text AS locked`;
    const { count } = await tx.source.updateMany({ where: { id: sourceId, workspaceId }, data: { areaId } });
    if (count) await tx.$executeRaw`UPDATE "Chunk" c SET "areaId" = ${areaId} FROM "Document" d WHERE d.id = c."documentId" AND d."sourceId" = ${sourceId}`;
    return count > 0;
  });
  if (moved) await ctx.queue.enqueue('profile.draft', { workspaceId });
  return moved;
}
