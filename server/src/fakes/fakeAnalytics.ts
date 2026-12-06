import type { Analytics, AnalyticsRecord, AnalyticsValue } from '../ports';

/** Keeps what would have been sent, so scenarios and tests can assert on it. Nothing leaves the process. */
export class FakeAnalytics implements Analytics {
  readonly events: AnalyticsRecord[] = [];
  readonly groups = new Map<string, Record<string, AnalyticsValue>>();

  capture(record: AnalyticsRecord): void {
    // The same id twice is one event, as it is once PostHog has deduplicated it.
    if (!this.events.some((e) => e.uuid === record.uuid)) this.events.push(record);
  }

  groupProperties(workspaceId: string, properties: Record<string, AnalyticsValue>): void {
    this.groups.set(workspaceId, { ...this.groups.get(workspaceId), ...properties });
  }

  readonly forgotten: string[] = [];

  async forget(distinctIds: string[]): Promise<void> {
    this.forgotten.push(...distinctIds);
    for (let i = this.events.length - 1; i >= 0; i--) if (distinctIds.includes(this.events[i].distinctId)) this.events.splice(i, 1);
  }

  async shutdown(): Promise<void> {}

  named(event: string, workspaceId?: string): AnalyticsRecord[] {
    return this.events.filter((e) => e.event === event && (workspaceId === undefined || e.workspaceId === workspaceId));
  }
}
