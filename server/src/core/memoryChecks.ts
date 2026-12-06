import { randomUUID } from 'node:crypto';
import type { ApprovalCard, Memory } from '../generated/prisma/client';
import { LlmUnavailableError, type CardView } from '../ports';
import type { InteractionResult } from './actions';
import { createCard, decideCard, quote, reopenCard, updateCardView, type CardAction } from './cards';
import type { Ctx } from './context';
import { confirmMemory, day, deleteMemory, learn, LEFT_OUT, reviewIsDue } from './memory';

/**
 * Memory checks: the only memory work a founder does. Each dispute group (cards the team said
 * different things about, or a held message and the cards it may change) and each held message
 * becomes one card in the inbox and the approval channel, settled with one tap or one sentence.
 * The cards follow the memories: `syncMemoryChecks` opens, refreshes and closes them, so an edit or
 * delete on the Memories page settles a card as well.
 */

const MAX_CHOICES = 3;

const saidAt = (m: Memory) => m.sourceAt ?? m.createdAt;
const label = (m: Memory, newest: boolean) => `Said ${saidAt(m).toISOString().slice(0, 10)}${newest ? ' (newest)' : ''}${m.disputed ? '' : ' · your edit'}`;
const subject = (m: Memory) => (m.entity ? `${m.entity} ${m.attribute ?? ''}`.replace(/_/g, ' ').trim() : 'this');
const source = (m: Memory) => (m.sourceMessageUrl ? ` · [message](${m.sourceMessageUrl})` : '');

function conflictCard(members: Memory[]): { view: CardView; actions: CardAction[] } {
  const newest = Math.max(...members.map((m) => saidAt(m).getTime()));
  const view: CardView = {
    title: members.length > 1 ? `Your team said different things about ${subject(members[0])}` : `Is this still right? (${subject(members[0])})`,
    description: 'Until you pick, the bot sends questions about this to you instead of answering. The one you keep is used; the others become old versions.',
    fields: members.slice(0, 6).map((m, i) => ({ name: `${i + 1}. ${label(m, members.length > 1 && saidAt(m).getTime() === newest)}`, value: `${quote(m.content, 400)}${source(m)}` })),
  };
  if (members.length === 1) {
    return { view, actions: [{ action: `keep_${members[0].id}`, label: 'Still right', style: 'primary' }, { action: `drop_${members[0].id}`, label: 'Remove it' }, { action: 'rewrite', label: 'Write the right fact' }] };
  }
  return {
    view,
    actions: [
      ...members.slice(0, MAX_CHOICES).map((m, i) => ({ action: `keep_${m.id}`, label: `Keep ${i + 1}: ${quote(m.content, 40)}`, style: i === 0 ? ('primary' as const) : ('secondary' as const) })),
      { action: 'both_right', label: members.length > 2 ? 'All are right' : 'Both are right' },
      { action: 'rewrite', label: 'Write the right fact' },
    ],
  };
}

function reviewCard(held: Memory, related: Memory[]): { view: CardView; actions: CardAction[] } {
  const words = `> ${quote(held.rawContent ?? held.content, 500)}${source(held)}`;
  return {
    view: {
      title: "The bot can't use this team reply yet",
      description: held.rawQuestion ? `${words}\nIn reply to: “${quote(held.rawQuestion, 200)}”` : words,
      fields: [
        { name: 'Why', value: `${held.changeReason?.startsWith(LEFT_OUT) ? "The bot couldn't save it without losing details" : "It doesn't say enough on its own"}${held.changeReason ? ` (${held.changeReason.replace(/\.$/, '')})` : ''}. Write what it means as a full fact, for example “The --json flag shipped in version 1.8.”, and the bot will use it.` },
        ...(related.length ? [{ name: 'It may change these, so the bot asks you about them for now', value: related.slice(0, 4).map((m) => `• ${quote(m.content, 200)}`).join('\n') }] : []),
      ],
    },
    actions: [
      { action: 'rewrite', label: 'Write the fact', style: 'primary' },
      { action: 'discard', label: 'Nothing to save' },
    ],
  };
}

/** A card whose review date passed: the team says whether it's still true. */
function stillTrueCard(m: Memory): { view: CardView; actions: CardAction[] } {
  const plan = m.expectedAt ? ` It was planned for ${day(m.expectedAt)}.` : '';
  return {
    view: {
      title: 'Is this still true?',
      description: `> ${quote(m.content, 500)}${source(m)}`,
      fields: [{ name: 'Why', value: `Your team said this on ${day(saidAt(m))}, and it could change.${plan} The bot stopped answering from it on ${day(m.reviewBy ?? saidAt(m))} until you check it.` }],
    },
    actions: [
      { action: 'confirm', label: 'Still true', style: 'primary' },
      { action: 'rewrite', label: 'Write the right fact' },
      { action: 'discard', label: 'Remove it' },
    ],
  };
}

/** A group is settled when nothing in it is held and at most one card is left, with nothing it disagrees with. */
function settled(members: Memory[]): boolean {
  if (members.some((m) => m.needsReview)) return false;
  const disputed = members.filter((m) => m.disputed).length;
  return disputed === 0 || (disputed === 1 && members.length === 1);
}

/** Opens, refreshes and closes the workspace's memory checks to match its memories. */
export async function syncMemoryChecks(ctx: Ctx, workspaceId: string, opts: { quiet?: boolean } = {}): Promise<void> {
  // Cards disputed before groups existed form one group, so none of them is cleared by mistake.
  const ungrouped = await ctx.db.memory.findMany({ where: { workspaceId, status: 'active', disputed: true, disputeGroup: null }, select: { id: true } });
  if (ungrouped.length) await ctx.db.memory.updateMany({ where: { id: { in: ungrouped.map((m) => m.id) } }, data: { disputeGroup: randomUUID() } });

  const live = await ctx.db.memory.findMany({ where: { workspaceId, status: 'active', OR: [{ disputeGroup: { not: null } }, { needsReview: true }] }, orderBy: [{ sourceAt: 'asc' }, { createdAt: 'asc' }] });
  const groups = new Map<string, Memory[]>();
  for (const m of live) if (m.disputeGroup) groups.set(m.disputeGroup, [...(groups.get(m.disputeGroup) ?? []), m]);

  const wanted = new Map<string, { kind: 'memory_conflict' | 'memory_review'; refId: string; view: CardView; actions: CardAction[] }>();
  for (const [group, members] of groups) {
    if (settled(members)) {
      await ctx.db.memory.updateMany({ where: { id: { in: members.map((m) => m.id) } }, data: { disputed: false, disputeGroup: null } });
      continue;
    }
    // A held message's card covers its group; a plain disagreement gets its own.
    if (!members.some((m) => m.needsReview)) wanted.set(`memory_conflict:${group}`, { kind: 'memory_conflict', refId: group, ...conflictCard(members) });
  }
  const now = ctx.clock.now();
  for (const held of live.filter((m) => m.needsReview)) {
    const related = held.disputeGroup ? (groups.get(held.disputeGroup) ?? []).filter((m) => m.id !== held.id && m.disputed && !m.needsReview) : [];
    wanted.set(`memory_review:${held.id}`, { kind: 'memory_review', refId: held.id, ...(reviewIsDue(held, now) ? stillTrueCard(held) : reviewCard(held, related)) });
  }

  const cards = await ctx.db.approvalCard.findMany({ where: { workspaceId, kind: { in: ['memory_conflict', 'memory_review'] } } });
  for (const card of cards) {
    const want = wanted.get(`${card.kind}:${card.refId}`);
    wanted.delete(`${card.kind}:${card.refId}`);
    if (!want) {
      if (card.status === 'open' && (await decideCard(ctx, card.id, 'settled', 'system'))) await updateCardView(ctx, card, { title: '✅ Settled', description: 'Nothing left to check here.', fields: [] });
      continue;
    }
    if (card.status !== 'open') await reopenCard(ctx, card.id);
    else if (JSON.stringify(card.view) === JSON.stringify(want.view)) continue;
    await updateCardView(ctx, card, want.view, want.actions);
  }
  for (const want of wanted.values()) await createCard(ctx, workspaceId, want.kind, want.refId, want.view, want.actions, opts);
}

/** The memories a check card is about: a group's live cards, or a held message and the cards it may change. */
async function membersOf(ctx: Ctx, card: ApprovalCard): Promise<{ held: Memory | null; members: Memory[] }> {
  if (card.kind === 'memory_review') {
    const held = await ctx.db.memory.findFirst({ where: { id: card.refId, workspaceId: card.workspaceId, status: 'active' } });
    const related = held?.disputeGroup ? await ctx.db.memory.findMany({ where: { workspaceId: card.workspaceId, status: 'active', disputeGroup: held.disputeGroup, disputed: true, id: { not: held.id } } }) : [];
    return { held, members: related };
  }
  return { held: null, members: await ctx.db.memory.findMany({ where: { workspaceId: card.workspaceId, status: 'active', disputeGroup: card.refId } }) };
}

/** A button on a memory check card, from Discord or the dashboard inbox. */
export async function handleMemoryCheck(ctx: Ctx, card: ApprovalCard, action: string, fields: Record<string, string>, by: string): Promise<InteractionResult> {
  const { held, members } = await membersOf(ctx, card);
  const now = ctx.clock.now();
  const [verb, memoryId] = action.split(/_(?=[0-9a-f-]{36}$)/);
  const target = members.find((m) => m.id === memoryId);
  let message: string;

  if (((verb === 'keep' || verb === 'drop') && !target) || (verb === 'confirm' && !(held && reviewIsDue(held, now)))) return { ok: false, message: 'That card changed. Open the inbox again.' };
  if (verb === 'rewrite' && (fields.text ?? '').trim().length < 5) return { ok: false, message: 'Write the fact as a full sentence.' };
  if (!['keep', 'drop', 'both_right', 'rewrite', 'discard', 'confirm'].includes(verb)) return { ok: false, message: 'That action is not available on this card.' };
  if (!(await decideCard(ctx, card.id, verb, by))) return { ok: false, message: 'Already handled.' };

  if (verb === 'keep' && target) {
    const others = members.filter((m) => m.id !== target.id);
    await ctx.db.memory.updateMany({ where: { id: { in: others.map((m) => m.id) } }, data: { status: 'superseded', supersededById: target.id, supersededAt: now, changeReason: 'The team kept a different version' } });
    await ctx.db.memory.update({ where: { id: target.id }, data: { disputed: false, disputeGroup: null } });
    message = 'Kept. The bot answers from it again.';
  } else if (verb === 'drop' && target) {
    await deleteMemory(ctx, card.workspaceId, target.id);
    message = 'Removed. The bot no longer uses it.';
  } else if (verb === 'both_right') {
    await ctx.db.memory.updateMany({ where: { id: { in: members.map((m) => m.id) } }, data: { disputed: false, disputeGroup: null } });
    message = 'Done. The bot uses all of them again.';
  } else if (verb === 'confirm' && held) {
    await confirmMemory(ctx, card.workspaceId, held.id);
    message = 'Kept. The bot answers from it again and asks you again in 30 days.';
  } else if (verb === 'discard') {
    if (held) await deleteMemory(ctx, card.workspaceId, held.id);
    message = held && reviewIsDue(held, now) ? 'Removed. The bot no longer uses it.' : "Removed. The bot won't use that reply.";
  } else {
    // The founder's sentence is the truth: what it replaces leaves first, so the referee doesn't weigh it against them.
    const replaced = held ? [held] : members;
    await ctx.db.memory.updateMany({ where: { id: { in: replaced.map((m) => m.id) } }, data: { status: 'superseded', supersededAt: now, changeReason: 'The team wrote the right fact' } });
    let res: Awaited<ReturnType<typeof learn>>;
    try {
      res = await learn(ctx, { workspaceId: card.workspaceId, kind: 'team_fact', teamText: fields.text.trim(), memberQuestion: held?.rawQuestion ?? null, sourceAt: now, by, deliberate: true, areaId: held?.areaId ?? null });
    } catch (err) {
      // Nothing stays half saved: cards already filed from this sentence go, and the replaced facts and the card come back, so the founder can try again.
      await ctx.db.memory.updateMany({ where: { workspaceId: card.workspaceId, createdByUserId: by, rawContent: fields.text.trim(), writtenAt: { gte: now }, status: 'active' }, data: { status: 'deleted' } });
      for (const m of replaced) await ctx.db.memory.update({ where: { id: m.id }, data: { status: m.status, supersededAt: m.supersededAt, changeReason: m.changeReason } });
      await reopenCard(ctx, card.id);
      if (err instanceof LlmUnavailableError) return { ok: false, message: 'The AI model is busy right now. Nothing changed; try again in a minute.' };
      throw err;
    }
    const newId = res.cards[0]?.id ?? null;
    if (newId) {
      await ctx.db.memory.updateMany({ where: { id: { in: replaced.map((m) => m.id) } }, data: { supersededById: newId } });
      // A card the held reply may have changed, which the founder's fact now contradicts, is out of date.
      const group = (await ctx.db.memory.findUnique({ where: { id: newId }, select: { disputeGroup: true } }))?.disputeGroup;
      const outdated = group ? await ctx.db.memory.findMany({ where: { id: { in: members.map((m) => m.id) }, disputeGroup: group, status: 'active' }, select: { id: true } }) : [];
      if (outdated.length) {
        await ctx.db.memory.updateMany({ where: { id: { in: outdated.map((m) => m.id) } }, data: { status: 'superseded', supersededById: newId, supersededAt: now, changeReason: 'Replaced by what the team wrote' } });
        await ctx.db.memory.update({ where: { id: newId }, data: { disputed: false } });
      }
    }
    message = 'Saved. The bot uses it from now on.';
  }
  await updateCardView(ctx, card, { title: '✅ Settled', description: message, fields: [] });
  await syncMemoryChecks(ctx, card.workspaceId);
  return { ok: true, message };
}
