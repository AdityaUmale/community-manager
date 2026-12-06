import { PostHog } from 'posthog-node';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import type { Analytics, AnalyticsRecord, AnalyticsValue } from '../../ports';

/** Which process sent the event. */
export type AnalyticsSource = 'api' | 'bot' | 'worker';

/** The bot and worker may still hold a few seconds of queued events for a workspace being deleted; the deletion waits for them to arrive. */
const FORGET_DELAY_MS = 30_000;

/** How long a stopping process waits for queued events to send. */
const SHUTDOWN_MS = 5000;

/** Used when no key is set: dev, tests, evals. */
export const noAnalytics: Analytics = {
  capture: () => {},
  groupProperties: () => {},
  forget: async () => {},
  shutdown: async () => {},
};

/**
 * Sends events to PostHog in batches. The SDK queues in memory and retries; an event lost in a
 * crash is covered by the daily rollup, which reports exact counts from the database.
 */
export class PostHogAnalytics implements Analytics {
  private client: PostHog;
  private internal: Set<string>;

  constructor(
    key: string,
    private source: AnalyticsSource,
  ) {
    this.client = new PostHog(key, { host: env.POSTHOG_HOST, flushAt: 20, flushInterval: 10_000 });
    this.client.on('error', (err) => logger.warn({ err }, 'analytics send failed'));
    this.internal = new Set(env.ANALYTICS_INTERNAL_WORKSPACES.split(',').map((id) => id.trim()).filter(Boolean));
  }

  capture(record: AnalyticsRecord): void {
    try {
      this.client.capture({
        distinctId: record.distinctId,
        event: record.event,
        timestamp: record.timestamp,
        uuid: record.uuid,
        groups: record.workspaceId ? { workspace: record.workspaceId } : undefined,
        properties: {
          ...record.properties,
          source: this.source,
          app_version: process.env.APP_VERSION ?? 'dev',
          is_internal: record.workspaceId ? this.internal.has(record.workspaceId) : false,
        },
      });
    } catch (err) {
      logger.warn({ err, event: record.event }, 'analytics capture failed');
    }
  }

  groupProperties(workspaceId: string, properties: Record<string, AnalyticsValue>): void {
    try {
      this.client.groupIdentify({ groupType: 'workspace', groupKey: workspaceId, properties: { ...properties, is_internal: this.internal.has(workspaceId) } });
    } catch (err) {
      logger.warn({ err }, 'analytics group update failed');
    }
  }

  /**
   * PostHog's bulk delete of persons with their events. It needs a personal API key with
   * `person:write` and the project id; without them the deletion is logged for doing by hand.
   */
  async forget(distinctIds: string[]): Promise<void> {
    if (!distinctIds.length) return;
    if (!env.POSTHOG_PERSONAL_API_KEY || !env.POSTHOG_PROJECT_ID) {
      logger.warn({ distinctIds }, 'analytics data not deleted: POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID are not set');
      return;
    }
    try {
      // Queued events for these actors go first, here and in the other processes, so they don't arrive after the deletion.
      await new Promise((resolve) => setTimeout(resolve, FORGET_DELAY_MS));
      await this.client.flush();
      const res = await fetch(`${env.POSTHOG_APP_HOST}/api/projects/${env.POSTHOG_PROJECT_ID}/persons/bulk_delete/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.POSTHOG_PERSONAL_API_KEY}` },
        body: JSON.stringify({ distinct_ids: distinctIds, delete_events: true }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) logger.warn({ status: res.status, distinctIds }, 'analytics deletion refused');
    } catch (err) {
      logger.warn({ err, distinctIds }, 'analytics deletion failed');
    }
  }

  async shutdown(): Promise<void> {
    await this.client.shutdown(SHUTDOWN_MS).catch((err: unknown) => logger.warn({ err }, 'analytics flush failed'));
  }
}

export function productionAnalytics(source: AnalyticsSource): Analytics {
  return env.POSTHOG_KEY ? new PostHogAnalytics(env.POSTHOG_KEY, source) : noAnalytics;
}
