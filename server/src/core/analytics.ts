import { createHash, randomUUID } from 'node:crypto';
import { logger } from '../config/logger';
import type { AnalyticsValue } from '../ports';
import type { Ctx } from './context';

/**
 * Every product event and the properties it may carry (docs/posthog-analytics-plan.md).
 * Properties are ids, counts, enums and durations. Never anything a person wrote: no message,
 * answer, memory or document text, no names, emails, URLs, file names or tokens.
 * `track` drops any property that isn't listed here.
 */
export const EVENTS = {
  // Accounts
  user_signed_up: ['method'],
  /** Where a new account came from, sent once by the browser right after sign-up. */
  signup_attributed: ['utm_source', 'utm_medium', 'utm_campaign', 'referrer_host'],
  user_signed_in: ['method'],
  // Workspace
  workspace_created: ['community_type'],
  workspace_setup_completed: ['community_type'],
  workspace_activated: ['first_value', 'seconds_since_created'],
  // Communities
  community_connected: [],
  community_removed: [],
  // Knowledge
  knowledge_source_added: ['source_kind'],
  knowledge_ingestion_completed: ['source_kind', 'documents', 'duration_ms'],
  knowledge_ingestion_failed: ['source_kind', 'reason'],
  knowledge_source_removed: ['source_kind'],
  history_import_completed: ['messages'],
  // Trackers
  tracker_connected: ['provider'],
  tracker_connection_failed: ['provider', 'reason'],
  tracker_disconnected: ['provider'],
  // Answers
  answer_decided: ['decision', 'citations', 'latency_ms', 'mentioned_bot'],
  answer_delivered: ['latency_ms'],
  answer_delivery_failed: ['status'],
  answer_rated: ['rating'],
  answer_corrected: ['surface'],
  // Approvals
  card_actioned: ['card_kind', 'action', 'surface', 'waited_seconds'],
  escalation_resolved: ['outcome'],
  // Feedback and issues
  feedback_captured: ['kind'],
  issue_created: ['route'],
  feedback_declined: ['surface'],
  feedback_marked_shipped: ['route'],
  // Ship loop
  shipped_notice_delivered: [],
  shipped_notice_failed: ['status'],
  // Memory
  memory_created: ['origin', 'kind'],
  // Team
  team_invite_created: ['role'],
  team_invite_accepted: ['role'],
  team_member_removed: ['role'],
  team_chat_completed: ['outcome'],
  // Settings
  workspace_settings_changed: ['settings'],
  // Reliability
  job_exhausted: ['job'],
  ai_budget_blocked: ['route'],
  // Billing (core/billing.ts)
  checkout_opened: ['plan', 'interval', 'trial'],
  trial_started: ['plan', 'interval'],
  /** The first charge after a trial went through. */
  trial_converted: ['plan', 'interval'],
  /** Cancelled in Dodo's portal: the plan runs to the end of what was paid for (or the trial), then ends. */
  cancel_scheduled: ['plan', 'in_trial'],
  subscription_activated: ['plan', 'interval'],
  plan_changed: ['plan', 'interval', 'from_plan'],
  payment_failed: ['plan'],
  subscription_ended: ['plan', 'status'],
  answer_limit_reached: ['plan', 'percent'],
  // Lifecycle
  workspace_data_deletion_requested: [],
  // The daily rollup: exact counts from the database for the day before.
  workspace_daily_stats: [
    'day',
    'messages',
    'questions',
    'answers_decided',
    'answers_delivered',
    'escalations_opened',
    'escalations_open',
    'issues_created',
    'shipped_notices_delivered',
    'thumbs_up',
    'thumbs_down',
    'corrections',
    'ai_cost_usd',
    'ai_calls',
  ],
} as const satisfies Record<string, readonly string[]>;

export type EventName = keyof typeof EVENTS;
type PropsOf<E extends EventName> = Partial<Record<(typeof EVENTS)[E][number], AnalyticsValue | undefined>>;

/** Bump when an event's meaning changes, so old and new rows can be told apart. */
export const SCHEMA_VERSION = 1;

/** Every allowed value is an id, an enum or a number; a longer string is someone's words and is dropped. */
const MAX_STRING = 64;
const MAX_LIST = 30;

const isShort = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_STRING;

function clean(value: unknown): AnalyticsValue | undefined {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return isShort(value) ? value : undefined;
  if (Array.isArray(value)) return value.length <= MAX_LIST && value.every(isShort) ? value : undefined;
  return undefined;
}

/** A stable event id from the row the event describes, so a retried job sends the same one. */
function eventId(event: string, key: string): string {
  const h = createHash('sha256').update(`${event}:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const workspaceActor = (workspaceId: string): string => `workspace:${workspaceId}`;

export interface TrackInput<E extends EventName> {
  workspaceId?: string | null;
  /** The dashboard user who did it. Left out for the bot and workers, which act as the workspace. */
  userId?: string | null;
  communityId?: string | null;
  platform?: string | null;
  /** The row this event describes (an answer id, an outbox id). Makes a retry send the same event. */
  key?: string;
  /** When it happened, for an event reported later (the daily rollup). Defaults to now. */
  at?: Date;
  props?: PropsOf<E>;
}

/**
 * Records a product event. It never throws and never waits: a failure here must not change what
 * the product does. Events need a user or a workspace; one with neither is dropped.
 */
export function track<E extends EventName>(ctx: Ctx, event: E, input: TrackInput<E> = {}): void {
  try {
    const workspaceId = input.workspaceId ?? null;
    const distinctId = input.userId ?? (workspaceId ? workspaceActor(workspaceId) : null);
    if (!distinctId) return;
    const allowed: readonly string[] = EVENTS[event];
    const properties: Record<string, AnalyticsValue> = {};
    for (const [name, raw] of Object.entries(input.props ?? {})) {
      if (raw === undefined) continue;
      const value = allowed.includes(name) ? clean(raw) : undefined;
      if (value === undefined) {
        logger.warn({ event, property: name }, 'analytics property dropped');
        continue;
      }
      properties[name] = value;
    }
    properties.schema_version = SCHEMA_VERSION;
    properties.actor_type = input.userId ? 'user' : 'system';
    if (workspaceId) properties.workspace_id = workspaceId;
    if (input.communityId) properties.community_id = input.communityId;
    if (input.platform) properties.platform = input.platform;
    ctx.analytics.capture({
      event,
      distinctId,
      workspaceId,
      properties,
      timestamp: input.at ?? ctx.clock.now(),
      uuid: input.key ? eventId(event, input.key) : randomUUID(),
    });
  } catch (err) {
    logger.warn({ err, event }, 'analytics capture failed');
  }
}

/** `user:<id>` is a dashboard user (core/team.ts `dashboardActor`); anything else is a chat user or the system. */
export const dashboardUser = (actor: string): string | null => (actor.startsWith('user:') ? actor.slice('user:'.length) : null);

/** Where an action came from: the dashboard, a button or command in the chat, or the bot on its own. */
export function surfaceOf(actor: string): 'dashboard' | 'chat' | 'automatic' {
  if (dashboardUser(actor)) return 'dashboard';
  return actor === 'system' || actor === 'grant' ? 'automatic' : 'chat';
}

/**
 * Team actions are already written to the audit log (core/workspace.ts `audit`); the ones worth
 * measuring become product events here, so dashboard and chat actions are both covered in one place.
 */
export function trackAudit(ctx: Ctx, workspaceId: string, actor: string, action: string, refId?: string, data: Record<string, unknown> = {}): void {
  const who = { workspaceId, userId: dashboardUser(actor) };
  const surface = surfaceOf(actor);
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  switch (action) {
    case 'community.attached':
      return track(ctx, 'community_connected', { ...who, communityId: refId, platform: text(data.platform), key: refId });
    case 'member.invited':
      return track(ctx, 'team_invite_created', { ...who, key: refId, props: { role: text(data.role) } });
    case 'member.joined':
      return track(ctx, 'team_invite_accepted', { ...who, key: refId, props: { role: text(data.role) } });
    case 'member.removed':
      return track(ctx, 'team_member_removed', who);
    case 'escalation.answered':
      return track(ctx, 'escalation_resolved', { ...who, key: refId, props: { outcome: 'answered' } });
    case 'escalation.saved':
      return track(ctx, 'escalation_resolved', { ...who, key: refId, props: { outcome: 'saved' } });
    case 'answer.corrected':
      return track(ctx, 'answer_corrected', { ...who, props: { surface } });
    case 'item.shipped':
      return track(ctx, 'feedback_marked_shipped', { ...who, key: refId, props: { route: text(data.via) } });
    case 'item.declined':
      return track(ctx, 'feedback_declined', { ...who, key: refId, props: { surface } });
    case 'issue.created':
      return track(ctx, 'issue_created', { ...who, key: refId, props: { route: surface === 'automatic' ? 'automatic' : 'approved' } });
    case 'issue.linked':
      return track(ctx, 'issue_created', { ...who, key: refId, props: { route: 'linked_existing' } });
    case 'memory.remember':
      return track(ctx, 'memory_created', { ...who, props: { origin: surface, kind: 'team_fact' } });
    case 'connection.disconnected':
      return track(ctx, 'tracker_disconnected', { ...who, props: { provider: text(data.provider) } });
    case 'source.deleted':
      return track(ctx, 'knowledge_source_removed', { ...who, props: { source_kind: text(data.kind) } });
    case 'settings.updated':
      return track(ctx, 'workspace_settings_changed', { ...who, props: { settings: Object.keys(data) } });
    default:
  }
}
