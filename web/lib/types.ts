/** Response shapes of server/src/api/app.ts, trimmed to what the dashboard reads. */

export type Role = 'admin' | 'member';

/** A workspace the person can open: they're on its team list, or nobody is yet and they manage one of its communities (role null: opening it makes them its admin). */
export interface WorkspaceSummary {
  id: string;
  name: string;
  role: Role | null;
  setupDone: boolean;
  platforms: Platform[];
  /** Its Discord server's icon, or null. */
  iconUrl: string | null;
}

/** A community the bot is in. `canOpen` is false when its workspace has a team the person isn't on. */
export interface ConnectedCommunity {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  setupDone: boolean;
  canOpen: boolean;
}

export interface Me {
  user: { userId: string; name: string; email: string | null; discordId: string | null; telegramId: string | null; slackIds: string[]; signIns: string[]; image: string | null };
  workspaces: WorkspaceSummary[];
  guilds: { id: string; name: string; canManage: boolean; workspaceId: string | null; setupDone: boolean; canOpen: boolean }[];
  /** Telegram groups the person owns or can add admins in. */
  telegramGroups: ConnectedCommunity[];
  /** Slack workspaces the person installed the bot in, or is an owner or admin of. */
  slackWorkspaces: ConnectedCommunity[];
  /** The Telegram bot's username, or null when Telegram isn't set up on this server. */
  telegramBot: string | null;
  /** Whether "Add to Slack" is set up on this server. */
  slackEnabled: boolean;
  /** Whether Sign in with Google is set up on this server. */
  googleEnabled: boolean;
  /** Why the Discord server list is missing: the stored sign-in expired, or Discord didn't answer. */
  discordError: 'expired' | 'unavailable' | null;
  inviteUrl: string | null;
}

export type Platform = 'discord' | 'telegram' | 'slack';

/** Which sign-in buttons to show before anyone is signed in. */
export interface PublicConfig {
  google: boolean;
  discord: boolean;
  telegram: boolean;
  slack: boolean;
}

export interface CommunitySummary {
  id: string;
  platform: Platform;
  name: string;
  status: string;
  /** Telegram: false when privacy mode hides ordinary messages from the bot. */
  readsAll: boolean;
}

export interface TelegramSetupStatus {
  linked: boolean;
  telegramName: string | null;
  done: boolean;
  expired: boolean;
  workspaceId: string | null;
  groupName: string | null;
}

/** What the community is about (docs/communities-plan.md C1). */
export type CommunityType = 'software' | 'game' | 'course' | 'creator' | 'web3' | 'club';

export interface Settings {
  readChannelIds: string[];
  answerChannelIds: string[];
  teamRoleIds: string[];
  /** People picked as team where there are no roles (Slack). */
  teamUserIds: string[];
  minRetrievalScore: number;
  mergeAutoThreshold: number;
  mergeGreyThreshold: number;
  autoPostShipped: boolean;
  approvedShippedCount: number;
  /** Null: no daily AI spending limit. */
  dailyBudgetUsd: number | null;
  historyImportedAt: string | null;
  botName: string | null;
  botAvatarUrl: string | null;
  communityType: CommunityType;
  /** Someone answered "What is your community about?". */
  communityTypeChosen: boolean;
}

/** A group of channels whose knowledge stays inside it (docs/communities-plan.md § 6.6). */
export interface Area {
  id: string;
  name: string;
  channels: { communityId: string; channelId: string }[];
}

export interface Profile {
  name: string;
  oneLiner: string;
  audience: string;
  pricing: string;
  links: { label: string; url: string }[];
  tone: string;
  extra: string;
  draftedAt: string | null;
  editedAt: string | null;
}

export interface Source {
  id: string;
  kind: 'docs_site' | 'github_repo' | 'text';
  /** For a text doc: its public link, or a "text:" placeholder when it has none. */
  url: string;
  title: string | null;
  status: string;
  lastSyncedAt: string | null;
  error: string | null;
  /** The area whose channels may use it; null for everyone. */
  areaId: string | null;
}

export type ShippedRule = 'auto' | 'linear_completed' | 'linear_completed_with_label' | 'github_release';

export interface Connection {
  id: string;
  provider: 'linear' | 'github' | 'jira' | 'gitlab' | 'asana' | 'clickup';
  /** Linear keeps a team id, GitHub a repo, the others a project's id and name. */
  destination: { teamId?: string; repo?: string; id?: string; name?: string };
  shippedRule: ShippedRule;
  shippedLabel: string | null;
  alwaysCreate: boolean;
  isDefault: boolean;
}

export interface WorkspaceDetail {
  /** guildId and approvalPlatform are null until onboarding connects the first community. */
  workspace: { id: string; guildId: string | null; guildName: string; iconUrl: string | null; approvalChannelId: string | null; approvalPlatform: Platform | null };
  communities: CommunitySummary[];
  settings: Settings;
  profile: Profile | null;
  sources: Source[];
  connections: Connection[];
  counts: { openCards: number; feedback: number; memories: number; documents: number };
  inviteUrl: string | null;
  /** Whether a Discord server can be added from Settings: the bot's app and the person's server list are set up. */
  discordEnabled: boolean;
  /** Whether a Telegram group can be added: the Telegram bot is set up on this server. */
  telegramEnabled: boolean;
  /** Whether "Add to Slack" is set up on this server. */
  slackEnabled: boolean;
  /** The signed-in person's role here: admins change the setup and invite people. */
  role: Role;
  /** Who owns the workspace: the admin nobody else can remove, and the only one who can delete all data. */
  owner: { name: string | null; you: boolean };
  /** The plan, for the paused banner. `enabled` is false when billing is off on this server: always live. */
  billing: { enabled: boolean; live: boolean; reason: QuietReason | null; inTrial: boolean; trialEndsAt: string | null; answerMonthEnd: string | null };
}

/** Why the bot is paused (server core/billing.ts). */
export type QuietReason = 'no_plan' | 'payment_failed' | 'ended' | 'out_of_answers';
export type PlanId = 'team' | 'growth' | 'scale';
export type BillingInterval = 'month' | 'year';

/** `GET /w/:id/billing`: the plan, its use this month, and the plans on offer. */
export interface BillingSummary {
  enabled: boolean;
  live: boolean;
  reason: QuietReason | null;
  plan: PlanId | null;
  interval: BillingInterval | null;
  status: string | null;
  /** A checkout was started but not finished. */
  pending: boolean;
  inTrial: boolean;
  trialEndsAt: string | null;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** A change waiting for the next billing date: "Moving to Team on <date>". */
  scheduledChange: { plan: PlanId; interval: BillingInterval; at: string | null } | null;
  answerMonthEnd: string | null;
  answersUsed: number;
  answersLimit: number | null;
  communitiesUsed: number;
  communitiesLimit: number | null;
  hasPaymentMethod: boolean;
  /** Who pays; only they open Dodo's portal, which lists everything they pay for. */
  payer: { name: string; you: boolean; onTeam: boolean } | null;
  /** The payer left the team and you own the workspace. */
  canTakeOver: boolean;
  trialAvailable: boolean;
  trialDays: number;
  plans: { id: 'team' | 'growth'; name: string; monthly: number; yearly: number; communities: number; answers: number; available: boolean }[];
}

/** `GET /w/:id/people`: the team list, and the unused invite links (admins only). */
export interface People {
  you: string;
  /** The owner's user id; null for a workspace from before owners. */
  ownerId: string | null;
  /** Whether this server can email invites; otherwise admins send the link themselves. */
  canEmail: boolean;
  members: { userId: string; name: string; email: string | null; image: string | null; role: Role; joinedAt: string; signIns: string[] }[];
  /** Where an invite was emailed, if it was. */
  invites: { id: string; role: Role; email: string | null; createdAt: string; expiresAt: string; createdByName: string | null }[];
}

/** `GET /invites/:token`: what an invite link is for. */
export interface InvitePreview {
  workspaceId: string;
  workspaceName: string;
  role: Role;
  state: 'valid' | 'used' | 'expired';
  invitedBy: string | null;
}

export interface Channel {
  id: string;
  name: string;
  kind: 'text' | 'thread' | 'forum' | 'forum_post' | 'private';
  archived: boolean;
  community: { id: string; platform: Platform; name: string };
}

export interface InboxCard {
  id: string;
  kind: string;
  createdAt: string;
  view: { title: string; description: string; fields: { name: string; value: string }[]; footer?: string; url?: string } | null;
  buttons: { customId: string; label: string; style: string; url?: string }[];
  /** Starting text for an action's form, keyed by input id. */
  prefill: Record<string, string>;
  /** The communities the card is about; empty for workspace-wide cards. */
  communityIds: string[];
}

export interface LinkedIssue {
  identifier: string;
  url: string;
  state: string;
  /** Done but not live yet: waiting for a production deploy, a release, or the team. */
  waitingFor: 'deploy' | 'release' | 'you' | null;
  releasedAt: string | null;
  releaseTag: string | null;
}

export interface FeedbackItem {
  id: string;
  number: number;
  kind: 'bug' | 'request';
  title: string;
  summary: string;
  status: string;
  reporterCount: number;
  createdAt: string;
  /** Done without a tracker: what everyone who asked was told. Declined: the reason, if any. */
  outcome: string | null;
  declinedAt: string | null;
  issue: LinkedIssue | null;
  /** Where it was reported, in the order of the first report from each community. */
  communityIds: string[];
}

export interface FeedbackDetail {
  item: Omit<FeedbackItem, 'issue' | 'communityIds'> & {
    reports: { id: string; communityId: string; quote: string; authorName: string; messageUrl: string; createdAt: string }[];
  };
  issue: LinkedIssue | null;
  notices: { id: string; threadKey: string; channelId: string; status: string; skipReason: string | null; draftText: string }[];
}

export interface CommunityMessage {
  id: string;
  communityId: string;
  authorName: string;
  content: string;
  postedAt: string;
}

export interface AnswerRow {
  id: string;
  decision: 'posted' | 'silent' | 'escalated';
  text: string | null;
  citations: { id: string; url: string | null; title: string }[];
  confidence: string;
  retrievalTopScore: number;
  thumbsUp: number;
  thumbsDown: number;
  correctedAt: string | null;
  createdAt: string;
  question: CommunityMessage | null;
  /** After the bot passed it on: the team answered it, ignored it, or (null) nothing yet. */
  handled: 'answered' | 'dismissed' | null;
  teamAnswer: string | null;
  /** Who answered it from the Inbox: a name for a dashboard user, null for someone in chat. */
  answeredBy: { name: string | null; you: boolean } | null;
  /** What the team taught the bot for this question, while it's still in use. */
  taught: string | null;
}

export interface MemoryRow {
  id: string;
  kind: 'verified_answer' | 'correction' | 'team_fact';
  question: string | null;
  content: string;
  status: 'active' | 'superseded' | 'deleted';
  supersededById: string | null;
  supersededAt: string | null;
  changeReason: string | null;
  sourceMessageUrl: string | null;
  /** The community of the team message it was learned from; null when it was added on the dashboard. */
  communityId: string | null;
  createdAt: string;
  rawQuestion: string | null;
  rawContent: string | null;
  entity: string | null;
  attribute: string | null;
  scope: string;
  validFrom: string | null;
  validUntil: string | null;
  /** A plan: when the team expects it. */
  expectedAt: string | null;
  /** After this date the fact is held until the team says it's still true. */
  reviewBy: string | null;
  disputed: boolean;
  needsReview: boolean;
  sourceAt: string | null;
  /** When the team last edited it here. */
  revisedAt: string | null;
  /** When the row last changed; an edit sends it back, so it can't overwrite someone else's newer change. */
  updatedAt: string;
}

/** `GET /api/w/:id/insights?period=`: what to act on and what people ask about (server/src/core/insights.ts). */
export type InsightsPeriod = '7d' | '30d' | '90d' | 'all';

export interface TopicRow {
  /** The question that best stands for the topic, in the asker's words. */
  example: string;
  count: number;
  /** Questions in the period before; null for all time. */
  previous: number | null;
  answerId: string | null;
  communityIds: string[];
}

export interface Insights {
  period: InsightsPeriod;
  since: string | null;
  actions: {
    docGaps: TopicRow[];
    downvoted: { answerId: string; question: string; thumbsDown: number; communityId: string | null }[];
    mostReported: { itemId: string; number: number; title: string; kind: 'bug' | 'request'; people: number; status: string; communityIds: string[] }[];
    shippedUntold: { itemId: string; number: number; title: string; people: number }[];
    waiting: { count: number; oldestAt: string | null };
  };
  topics: TopicRow[];
  topicsPending: number;
  /** What a ranked row's share is of: members' questions in the period, and reporters summed over items. */
  totals: { questions: number; reports: number };
}

/** `GET /w/:id/activity` (server/src/core/activity.ts). */
export interface ActivityCounts {
  bot: number;
  team: number;
  unanswered: number;
  problems: number;
  requests: number;
}

export interface Activity {
  period: InsightsPeriod;
  bucket: 'day' | 'week' | 'month';
  tz: string;
  /** The period's first day, YYYY-MM-DD in `tz`. */
  first: string;
  /** `start` is the bucket's first day, YYYY-MM-DD in `tz`; `days`, how many of its days are in the period. */
  points: (ActivityCounts & { start: string; days: number })[];
  totals: ActivityCounts;
  previous: ActivityCounts | null;
}
