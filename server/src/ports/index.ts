/**
 * Ports: the only ways core logic touches the outside world. Production wires
 * real adapters; the simulator and tests wire the fakes in `src/fakes/`.
 */
import type { z } from 'zod';
import type { Route } from '../config/models';
import type { Interval, SelfServePlan } from '../config/plans';

// ─── Community platforms (Discord, Telegram, Slack) ─────────────

/**
 * A message as an adapter delivers it. Ids are unique within a workspace: Discord's are global,
 * and adapters for platforms whose ids repeat per channel or chat qualify them.
 */
export interface PlatformMessage {
  id: string;
  channelId: string;
  /** Set when the message lives in a thread or forum post; then channelId === threadId. */
  threadId: string | null;
  authorId: string;
  authorName: string;
  authorIsBot: boolean;
  content: string;
  postedAt: Date;
  mentionsBot: boolean;
  referenceMessageId: string | null;
  attachments: PlatformAttachment[];
  /**
   * Set when the platform itself says the author speaks for the team without being a member
   * the bot can look up: a Telegram admin posting anonymously, or the group's linked channel.
   */
  authorRole?: 'team';
}

/**
 * A file on a message. `url` is a Discord CDN link that expires after about a day, or a reference
 * only the adapter can download: `tg-file:<file_id>` (Telegram's URL holds the bot token) or
 * `slack-file:<url_private>` (Slack's needs the token in a header).
 */
export interface PlatformAttachment {
  url: string;
  name: string;
  contentType: string | null;
  size: number;
}

export type ChannelKind = 'text' | 'thread' | 'forum' | 'forum_post' | 'private';

export interface ChannelInfo {
  id: string;
  name: string;
  kind: ChannelKind;
  parentId: string | null;
  archived: boolean;
  locked: boolean;
}

export interface MemberInfo {
  userId: string;
  displayName: string;
  roleIds: string[];
  /**
   * Can manage the community: Manage Server on Discord; the creator, or an admin who can add admins,
   * on Telegram; an owner or admin of the Slack workspace, or the person who installed the bot, on Slack.
   */
  canManageGuild: boolean;
  /** The platform counts them as team without a team role: any Telegram admin, Slack's owners and admins. */
  isTeam?: boolean;
}

export interface CardButton {
  /** `<cardId>:<action>` */
  customId: string;
  label: string;
  style: 'primary' | 'secondary' | 'success' | 'danger' | 'link';
  url?: string;
}

export interface CardView {
  title: string;
  description: string;
  fields: { name: string; value: string }[];
  footer?: string;
  url?: string;
}

export interface SendRequest {
  channelId: string;
  content: string;
  /** Reply reference; the platform must not fail when the message was deleted. */
  replyToMessageId?: string | null;
  /** The only users that may be pinged. Roles, @everyone and @here never are. */
  allowedUserIds: string[];
  /** Deduplication key; the platform drops a second send with the same nonce. */
  nonce: string;
  embeds?: CardView[];
  buttons?: CardButton[];
  /** Asks the reader to reply to this message (Telegram forms). */
  forceReply?: boolean;
}

export interface SendResult {
  messageId: string;
  channelId: string;
}

export class PlatformError extends Error {
  constructor(
    /** `unconfirmed`: the request may have reached the platform (a timeout or dropped connection). */
    public code: 'unknown_channel' | 'unknown_message' | 'missing_access' | 'thread_locked' | 'thread_exists' | 'rate_limited' | 'unconfirmed' | 'other',
    message: string,
    /** For `rate_limited`: how long the platform asked to wait. */
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}

/** What a platform can do; core checks these, never the platform's name. */
export interface PlatformCapabilities {
  /** Replies can go in a thread on the message (Discord, Slack). Otherwise the bot replies to the message. */
  threads: boolean;
  /** Reading past messages: free, slow (Slack before Marketplace approval), or impossible (Telegram). */
  history: 'remote' | 'throttled' | 'none';
  /** How a card asks for text: a modal, or a message the founder replies to. */
  forms: 'modal' | 'force_reply';
  /** Where approval cards go: a private channel the bot creates, or the founder's private chat with the bot. */
  approvals: 'private_channel' | 'founder_chat';
  /** The bot's name and logo: per community, per message, or fixed. */
  botProfile: 'per_community' | 'per_message' | 'none';
  /** After a crash mid-send: the platform drops a resend with the same nonce, the sender looks it up, or nobody can tell. */
  sendRecovery: 'nonce' | 'lookup' | 'none';
  /** The longest message the platform accepts. */
  maxChars: number;
  /** Text can link a channel by id, as Discord's `<#id>`. */
  channelRefs: boolean;
  /** The platform's name in text people read, as in "open in Discord". */
  label: string;
  /**
   * What a reply points at: one person's message (Discord, Telegram), or the thread it's posted
   * in (Slack, where every reply in a thread points at the message that started it).
   */
  replies: 'message' | 'thread';
}

/** The bot in one community. Every call is scoped to that community. */
export interface CommunityPlatform {
  readonly botUserId: string;
  readonly capabilities: PlatformCapabilities;
  getMessage(channelId: string, messageId: string): Promise<PlatformMessage | null>;
  /** null when the user is not (or no longer) a member. */
  getMember(userId: string): Promise<MemberInfo | null>;
  getChannel(channelId: string): Promise<ChannelInfo | null>;
  /** Newest first, at most `limit`, strictly older than `before` when given. */
  listHistory(channelId: string, opts: { before?: string; limit: number }): Promise<PlatformMessage[]>;
  listActiveThreads(channelId: string): Promise<ChannelInfo[]>;
  listChannels(): Promise<ChannelInfo[]>;
  /** Private text channel visible to the bot and to members who can manage the community. */
  createPrivateChannel(name: string): Promise<string>;
  /** Starts (or returns the existing) thread on a message. Thread id equals the message id on Discord. */
  startThread(channelId: string, messageId: string, name: string): Promise<string>;
  send(req: SendRequest): Promise<SendResult>;
  /** Finds a recent message by this bot carrying `nonce`, used for crash recovery. */
  findRecentByNonce(channelId: string, nonce: string): Promise<SendResult | null>;
  editMessage(channelId: string, messageId: string, req: { content?: string; embeds?: CardView[]; buttons?: CardButton[] }): Promise<void>;
  /** Adds the bot's reaction to a message; reacting twice is a no-op. Only through the outbox (rule 2). */
  react(channelId: string, messageId: string, emoji: string): Promise<void>;
  messageUrl(channelId: string, messageId: string): string;
  /**
   * The bot's name and avatar in this community. A field left out stays as it is; null resets it
   * to the bot's global one. `avatar` is a base64 data URI. Returns the avatar's URL, if any.
   */
  setBotProfile(profile: { nick?: string | null; avatar?: string | null }): Promise<{ avatarUrl: string | null }>;
  /** The community's admins, for platforms that can't list a person's communities (Telegram). */
  listAdmins?(): Promise<MemberInfo[]>;
  /** Downloads an attachment the platform gave as a reference rather than a URL; null when it can't. */
  downloadFile?(ref: string, maxBytes: number): Promise<Uint8Array | null>;
  /** People in the community, for picking team members on platforms without roles (Slack). */
  listMembers?(): Promise<MemberInfo[]>;
  /** Roles a person can be given, for picking team roles (Discord). Leaves out @everyone and bot roles. */
  listRoles?(): Promise<{ id: string; name: string }[]>;
  /** Makes sure the bot can read these channels: Slack joins the public ones it isn't in. */
  prepareChannels?(channelIds: string[]): Promise<void>;
}

/**
 * A platform whose calls name the server, as Discord's REST API does: one client serves every
 * server. `bindGuild` (adapters/platforms.ts) turns it into a CommunityPlatform for one server.
 */
export interface GuildPlatform {
  readonly botUserId: string;
  readonly capabilities: PlatformCapabilities;
  getMessage(guildId: string, channelId: string, messageId: string): Promise<PlatformMessage | null>;
  getMember(guildId: string, userId: string): Promise<MemberInfo | null>;
  getChannel(guildId: string, channelId: string): Promise<ChannelInfo | null>;
  listHistory(guildId: string, channelId: string, opts: { before?: string; limit: number }): Promise<PlatformMessage[]>;
  listActiveThreads(guildId: string, channelId: string): Promise<ChannelInfo[]>;
  listGuildChannels(guildId: string): Promise<ChannelInfo[]>;
  createPrivateChannel(guildId: string, name: string): Promise<string>;
  startThread(guildId: string, channelId: string, messageId: string, name: string): Promise<string>;
  send(guildId: string, req: SendRequest): Promise<SendResult>;
  findRecentByNonce(guildId: string, channelId: string, nonce: string): Promise<SendResult | null>;
  editMessage(guildId: string, channelId: string, messageId: string, req: { content?: string; embeds?: CardView[]; buttons?: CardButton[] }): Promise<void>;
  react(guildId: string, channelId: string, messageId: string, emoji: string): Promise<void>;
  messageUrl(guildId: string, channelId: string, messageId: string): string;
  setBotProfile(guildId: string, profile: { nick?: string | null; avatar?: string | null }): Promise<{ avatarUrl: string | null }>;
  listRoles(guildId: string): Promise<{ id: string; name: string }[]>;
}

/** Which community a call is for: its row id, platform and the platform's id for it. */
export interface CommunityRef {
  id: string;
  platform: string;
  externalId: string;
  name?: string;
  /** Platform details the adapter keeps on the row: Telegram's topic names, Slack's team domain. */
  meta?: unknown;
  /** The community's own token, encrypted (Slack: one bot token per Slack workspace). */
  credentials?: string | null;
}

/** Hands out the bot for each community. Throws for a platform this process doesn't run. */
export interface PlatformRegistry {
  for(community: CommunityRef): CommunityPlatform;
}

// ─── Issue trackers ─────────────────────────────────────────────

/** The trackers a workspace can connect, all through Composio. */
export const TRACKER_PROVIDERS = ['linear', 'github', 'jira', 'gitlab', 'asana', 'clickup'] as const;
export type TrackerProvider = (typeof TRACKER_PROVIDERS)[number];

/** What each tracker is called, and what new issues are filed into there. */
export const TRACKERS: Record<TrackerProvider, { name: string; place: string }> = {
  linear: { name: 'Linear', place: 'team' },
  github: { name: 'GitHub', place: 'repository' },
  jira: { name: 'Jira', place: 'project' },
  gitlab: { name: 'GitLab', place: 'project' },
  asana: { name: 'Asana', place: 'project' },
  clickup: { name: 'ClickUp', place: 'list' },
};

export const isTrackerProvider = (provider: string): provider is TrackerProvider => (TRACKER_PROVIDERS as readonly string[]).includes(provider);

export interface TrackerIssueRef {
  externalId: string;
  identifier: string;
  url: string;
}

/** An open issue in the destination, for spotting a report the team already tracks. */
export interface OpenIssue extends TrackerIssueRef {
  title: string;
  body: string;
}

export interface TrackerIssueState {
  state: 'open' | 'completed' | 'canceled';
  stateName: string;
  labels: string[];
  closedAt: Date | null;
}

export interface TrackerRelease {
  tag: string;
  name: string;
  url: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: Date | null;
  body: string;
}

/** A deployment to a production environment and whether it succeeded. */
export interface Deploy {
  sha: string;
  at: Date;
  environment: string;
  ok: boolean;
}

/** A GitHub pull request linked to an issue, as `owner/repo` and number. */
export interface PullRequestRef {
  repo: string;
  number: number;
}

export interface ClosingRef {
  sha: string;
  prNumber: number | null;
  mergedAt: Date | null;
}

export interface RepoDoc {
  path: string;
  url: string;
  content: string;
}

export interface IssueTracker {
  provider: TrackerProvider;
  createIssue(input: { title: string; body: string; labels?: string[] }): Promise<TrackerIssueRef>;
  addComment(externalId: string, body: string): Promise<void>;
  getIssue(externalId: string): Promise<TrackerIssueState>;
  /** Up to 100 open issues in the destination, most recently updated first. */
  openIssues(): Promise<OpenIssue[]>;
  /** Accepts a URL, identifier (LIN-12, #45, owner/repo#45, PROJ-12) or id. */
  resolveIssueRef(ref: string): Promise<TrackerIssueRef | null>;
  /** Linear Customer Requests; returns false when unsupported. */
  attachCustomerNeed(externalId: string, need: { customerId: string; customerName: string; body: string; url: string }): Promise<boolean>;
  /** GitHub only: the PR or commit that closed the issue. */
  getClosingRef(externalId: string): Promise<ClosingRef | null>;
  /** Linear only: the GitHub pull requests linked to the issue. */
  linkedPullRequests(externalId: string): Promise<PullRequestRef[]>;
  /** GitHub only: a merged pull request's merge commit, else null. `repo` (owner/name) defaults to the connection's. */
  mergeCommit(prNumber: number, repo?: string): Promise<string | null>;
  /** GitHub only: recent deployments to a production environment, newest first; empty when the repo doesn't deploy through GitHub. */
  productionDeploys(repo?: string): Promise<Deploy[]>;
  listReleases(repo?: string): Promise<TrackerRelease[]>;
  /** GitHub only: does the history of `ref` (a tag or commit) contain the commit? */
  tagContains(ref: string, sha: string, repo?: string): Promise<boolean>;
  listDestinations(): Promise<{ id: string; name: string }[]>;
  /** GitHub only: README, docs/** and CHANGELOG.md. */
  listRepoDocs(): Promise<RepoDoc[]>;
}

export interface TrackerConnectionLike {
  id: string;
  workspaceId: string;
  provider: string;
  composioConnectionId: string;
  destination: unknown;
}

export type TrackerFactory = (connection: TrackerConnectionLike) => IssueTracker;

// ─── LLM and embeddings ─────────────────────────────────────────

export interface StructuredRequest<T> {
  route: Route;
  workspaceId: string;
  /** Names the schema; fakes route on it. */
  schemaName: string;
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  /** Files sent after the prompt, for routes that read screenshots and PDFs. */
  files?: { data: Uint8Array; mediaType: string }[];
  /** Which allowance pays for the call: the daily cap or the one-time history import allowance. */
  budget?: 'daily' | 'import';
}

export interface ToolSpec {
  description: string;
  input: z.ZodType<Record<string, unknown>>;
  run: (input: Record<string, unknown>) => Promise<unknown>;
}

/**
 * The model couldn't be reached (rate limit, overload, timeout, a 5xx) after the SDK's own retries.
 * It propagates so the job fails and the queue retries it; when the queue gives up, the job's
 * `exhausted` handler decides what the member sees (jobs/handlers.ts).
 */
export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}

export interface Llm {
  /**
   * null on refusal or schema failure: callers treat that as "stay silent". Throws
   * `LlmUnavailableError` when the provider is unreachable, so the work is retried instead.
   */
  structured<T>(req: StructuredRequest<T>): Promise<T | null>;
  structuredWithTools<T>(req: StructuredRequest<T> & { tools: Record<string, ToolSpec>; maxSteps: number }): Promise<T | null>;
}

export interface Embedder {
  model: string;
  embed(texts: string[], workspaceId?: string): Promise<number[][]>;
}

// ─── Time, jobs, fetch ──────────────────────────────────────────

export interface Clock {
  now(): Date;
}

export interface JobQueue {
  enqueue(name: string, payload: Record<string, unknown>, opts?: { delayMs?: number; jobId?: string }): Promise<void>;
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

// ─── Product analytics ──────────────────────────────────────────

export type AnalyticsValue = string | number | boolean | null | string[];

/** One event, already checked against the catalog in core/analytics.ts. */
export interface AnalyticsRecord {
  event: string;
  /** A dashboard user's id, or `workspace:<id>` for the bot and workers. */
  distinctId: string;
  workspaceId: string | null;
  properties: Record<string, AnalyticsValue>;
  timestamp: Date;
  /** The same for a retried job, so the event isn't counted twice. */
  uuid: string;
}

/**
 * Where product events go (PostHog in production). Nothing here may throw or wait on the network:
 * analytics never changes what the product does.
 */
export interface Analytics {
  capture(record: AnalyticsRecord): void;
  /** Properties of a workspace as a whole, set by the daily rollup. */
  groupProperties(workspaceId: string, properties: Record<string, AnalyticsValue>): void;
  /** Deletes these actors and their events at the destination, when a workspace's data is deleted. */
  forget(distinctIds: string[]): Promise<void>;
  /** Sends what is queued; called once when the process stops. */
  shutdown(): Promise<void>;
}

// ─── Billing ────────────────────────────────────────────────────

/** A subscription as the payment provider describes it, in a webhook or a lookup. */
export interface ProviderSubscription {
  subscriptionId: string;
  customerId: string | null;
  productId: string;
  /** pending, active, on_hold, past_due, paused, cancelled, failed or expired. */
  status: string;
  previousBillingDate: Date | null;
  nextBillingDate: Date | null;
  cancelAtNextBillingDate: boolean;
  metadata: Record<string, string>;
  /**
   * A plan change waiting for a date (a downgrade, or a move to a shorter interval). Null when
   * there's none; undefined when the payload didn't say, so nothing saved is cleared on a guess.
   */
  scheduledChange?: { productId: string; effectiveAt: Date } | null;
}

/** One verified webhook. `subscription` is null for events that don't carry one (payments). */
export interface BillingWebhook {
  id: string;
  type: string;
  timestamp: Date;
  subscription: ProviderSubscription | null;
  /** For payment events: the subscription they belong to. */
  subscriptionId: string | null;
  raw: unknown;
}

/** When a plan change takes effect (core/billing.ts changeTiming). */
export type PlanChangeTiming = 'trial' | 'now' | 'next_billing_date';

/**
 * The payment provider (Dodo Payments in production, a fake in the simulator). It's the merchant of
 * record: it takes the card, charges, and keeps invoices; we keep only ids and status.
 */
export interface BillingProvider {
  /** The provider's product for a plan and interval; null when it isn't configured. */
  productFor(plan: SelfServePlan, interval: Interval): string | null;
  planOf(productId: string): { plan: SelfServePlan; interval: Interval } | null;
  checkout(input: { productId: string; email: string | null; name: string; trialDays: number; returnUrl: string; metadata: Record<string, string> }): Promise<{ sessionId: string; url: string }>;
  getSubscription(subscriptionId: string): Promise<ProviderSubscription>;
  /**
   * Moves a subscription to another product. `trial` keeps the trial and charges nothing now; `now`
   * charges the difference at once; `next_billing_date` schedules it, with nothing charged now.
   */
  changePlan(subscriptionId: string, productId: string, opts: { when: PlanChangeTiming }): Promise<void>;
  /** Drops a plan change waiting for the next billing date (a downgrade); nothing when there's none. */
  cancelScheduledChange(subscriptionId: string): Promise<void>;
  setMetadata(subscriptionId: string, metadata: Record<string, string>): Promise<void>;
  cancel(subscriptionId: string, opts: { immediately: boolean }): Promise<void>;
  portal(customerId: string, returnUrl: string): Promise<{ url: string }>;
  /** The webhook, if its signature is good and its timestamp recent; else null. */
  verifyWebhook(headers: Record<string, string | undefined>, rawBody: string, now: Date): BillingWebhook | null;
}
