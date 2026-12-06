import { brand } from '../config/brand';
import type { Ctx } from './context';
import { learn } from './memory';
import { manualShip } from './shipping';
import { audit, getWorkspace, memberRoles } from './workspace';
import { env } from '../config/env';

export interface CommandInput {
  /** The community the command was run in. */
  communityId: string;
  userId: string;
  name: string;
  options: Record<string, string | number | undefined>;
}

export const COMMANDS = [
  { name: `${brand.commandPrefix}-optout`, description: 'Stop (or resume) being mentioned when something you reported ships', options: [] },
  { name: `${brand.commandPrefix}-remember`, description: 'Team only: teach the bot a fact about the product', options: [{ name: 'fact', description: 'The fact, in one sentence', type: 3, required: true }] },
  { name: `${brand.commandPrefix}-shipped`, description: 'Team only: mark a feedback item as shipped', options: [{ name: 'item', description: 'Item number, e.g. 12', type: 4, required: true }] },
  { name: `${brand.commandPrefix}-status`, description: 'Team only: what the bot is tracking', options: [] },
] as const;

/** Slash commands (Phase 3). Replies are ephemeral. */
export async function handleCommand(ctx: Ctx, input: CommandInput): Promise<string> {
  const community = await ctx.db.community.findUnique({ where: { id: input.communityId } });
  const ws = community?.status === 'active' ? await getWorkspace(ctx, community.workspaceId) : null;
  if (!community || !ws || ws.status !== 'active') return 'This server is not set up yet.';
  // Telegram commands allow only letters, digits and underscores: /cm_remember is /cm-remember.
  const name = input.name.replace(new RegExp(`^${brand.commandPrefix}[-_]`), '');

  if (name === 'optout') {
    const existing = await ctx.db.mentionOptOut.findUnique({ where: { workspaceId_userId: { workspaceId: ws.id, userId: input.userId } } });
    if (existing) {
      await ctx.db.mentionOptOut.delete({ where: { id: existing.id } });
      return "You'll be mentioned again when something you reported ships.";
    }
    await ctx.db.mentionOptOut.create({ data: { workspaceId: ws.id, communityId: community.id, userId: input.userId } });
    return "Done. You won't be mentioned in \"it shipped\" replies. Run it again to undo.";
  }

  const roles = await memberRoles(ctx, ws, community, input.userId);
  if (!roles.team) return 'Only the team can use this command.';

  if (name === 'remember') {
    const fact = String(input.options.fact ?? '').trim();
    if (fact.length < 5) return 'Give me a full sentence to remember.';
    const res = await learn(ctx, { workspaceId: ws.id, kind: 'team_fact', teamText: fact, sourceAt: ctx.clock.now(), by: input.userId, deliberate: true });
    await audit(ctx, ws.id, input.userId, 'memory.remember', res.cards[0]?.id);
    const actions = res.cards.map((c) => c.action);
    if (actions.length && actions.every((a) => a === 'known')) return 'I already knew that.';
    if (actions.includes('replaced')) return 'Saved, and replaced an older note that said otherwise.';
    if (actions.includes('disputed')) return "Saved, but it disagrees with an older note, so I'll pass questions about it to the team. Check Memories in the dashboard.";
    return "Saved. I'll use it in answers.";
  }
  if (name === 'shipped') {
    const n = Number(input.options.item);
    if (!Number.isInteger(n)) return 'Give the item number, e.g. 12.';
    switch (await manualShip(ctx, ws.id, n, input.userId)) {
      case 'ok':
        return `Marked #${n} as shipped. Replies are waiting for your approval with the other cards.`;
      case 'already':
        return `#${n} is already shipped.`;
      case 'not_found':
        return `There's no item #${n}.`;
    }
  }
  if (name === 'status') {
    const [pending, tracked, shipped, escalations] = await Promise.all([
      ctx.db.feedbackItem.count({ where: { workspaceId: ws.id, status: 'pending_approval' } }),
      ctx.db.feedbackItem.count({ where: { workspaceId: ws.id, status: 'tracked' } }),
      ctx.db.feedbackItem.count({ where: { workspaceId: ws.id, status: { in: ['shipped', 'closed'] } } }),
      ctx.db.escalation.count({ where: { workspaceId: ws.id, status: 'open' } }),
    ]);
    return `Feedback waiting: ${pending} · tracked: ${tracked} · shipped: ${shipped} · open questions: ${escalations}\nDashboard: ${env.APP_URL}/w/${ws.id}`;
  }
  return 'Unknown command.';
}
