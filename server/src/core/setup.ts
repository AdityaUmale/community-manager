import { env } from '../config/env';
import { entitlement } from './billing';
import { createCard, DISMISS } from './cards';
import type { Ctx } from './context';
import { getWorkspace, settingsOf } from './workspace';

/** What a connected workspace still needs before its bot answers anyone, in the order setup asks for it. */
export type SetupStep = 'channels' | 'docs' | 'plan';

const STEP_WORDS: Record<SetupStep, string> = {
  channels: 'pick where I answer',
  docs: 'add your docs',
  plan: 'start your plan',
};

/** The steps left. A doc still being read counts as added; a failed one doesn't. */
export async function setupLeft(ctx: Ctx, workspaceId: string): Promise<SetupStep[]> {
  const ws = await getWorkspace(ctx, workspaceId);
  const left: SetupStep[] = [];
  if (settingsOf(ws).answerChannelIds.length === 0) left.push('channels');
  if ((await ctx.db.source.count({ where: { workspaceId, status: { not: 'error' } } })) === 0) left.push('docs');
  if ((await entitlement(ctx, workspaceId)).reason === 'no_plan') left.push('plan');
  return left;
}

/** "add your docs and start your plan" */
export function setupLeftWords(left: SetupStep[]): string {
  const words = left.map((step) => STEP_WORDS[step]);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : (words[0] ?? '');
}

/** The onboarding wizard, which opens at the first unfinished step. */
export const setupUrl = (workspaceId: string): string => `${env.APP_URL}/setup/${workspaceId}`;

/** What the bot tells the person who connected it, where only the team reads: it isn't answering yet, and what's left. */
export function setupNotice(left: SetupStep[], workspaceId: string): string {
  const steps = left.length === 1 ? 'One step is left' : `${left.length} steps are left`;
  return `I'm not answering anyone yet. ${steps}: ${setupLeftWords(left)}. Finish setup here: ${setupUrl(workspaceId)}`;
}

/**
 * Runs a while after a community is connected (`onCommunityJoined` queues it), so someone still in
 * the wizard isn't interrupted. If setup has stalled, a card goes to the team's private place (the
 * approvals channel, or a Telegram founder's chat with the bot). Nothing is said where members read.
 * A workspace with nobody on its dashboard team gets none: the link would lead nowhere for them.
 */
export async function nudgeSetup(ctx: Ctx, communityId: string): Promise<boolean> {
  const community = await ctx.db.community.findUnique({ where: { id: communityId } });
  if (!community || community.status !== 'active') return false;
  const ws = await getWorkspace(ctx, community.workspaceId);
  if (ws.status !== 'active' || (await ctx.db.workspaceMember.count({ where: { workspaceId: ws.id } })) === 0) return false;
  const left = await setupLeft(ctx, ws.id);
  if (left.length === 0) return false;
  await createCard(ctx, ws.id, 'setup_notice', ws.id, { title: 'Setup isn’t finished', description: setupNotice(left, ws.id), fields: [] }, DISMISS);
  return true;
}
