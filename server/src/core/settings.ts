import { z } from 'zod';
import { env } from '../config/env';
import { COMMUNITY_TYPES } from './communityTypes';

/** A list of ids, each kept once: a channel picked twice would count twice everywhere it's shown. */
const ids = () =>
  z
    .array(z.string())
    .default([])
    .transform((list) => [...new Set(list)]);

export const settingsSchema = z.object({
  readChannelIds: ids(),
  answerChannelIds: ids(),
  teamRoleIds: ids(),
  /** People who count as team without a role: Slack has no roles, so the founder picks them. */
  teamUserIds: ids(),
  /** Minimum hybrid retrieval score before an answer may post. Tuned in Phase 9. */
  minRetrievalScore: z.number().default(0.3),
  mergeAutoThreshold: z.number().default(0.9),
  mergeGreyThreshold: z.number().default(0.45),
  channelAnswersPer30s: z.number().default(3),
  channelAnswersPerHour: z.number().default(60),
  autoPostShipped: z.boolean().default(false),
  approvedShippedCount: z.number().default(0),
  /** A daily AI spending limit in USD; null means no limit (the default until pricing is decided). */
  dailyBudgetUsd: z.number().nullable().default(null),
  importBudgetUsd: z.number().default(env.IMPORT_BUDGET_USD),
  historyImportedAt: z.string().nullable().default(null),
  budgetNoticeDay: z.string().nullable().default(null),
  /** The bot's name and avatar in this server, set from the dashboard; null means Discord's default. */
  botName: z.string().nullable().default(null),
  botAvatarUrl: z.string().nullable().default(null),
  /** What the community is about (docs/communities-plan.md C1); existing workspaces are software products. */
  communityType: z.enum(COMMUNITY_TYPES).default('software'),
  /** Someone answered the setup question, so the step shows as done. */
  communityTypeChosen: z.boolean().default(false),
});

export type WorkspaceSettings = z.infer<typeof settingsSchema>;

export function parseSettings(raw: unknown): WorkspaceSettings {
  return settingsSchema.parse(raw ?? {});
}
