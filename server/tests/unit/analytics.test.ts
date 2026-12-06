import { describe, expect, it } from 'vitest';
import { EVENTS, track, workspaceActor, type EventName } from '../../src/core/analytics';
import type { Ctx } from '../../src/core/context';
import { FakeAnalytics } from '../../src/fakes/fakeAnalytics';
import { FakeClock } from '../../src/fakes/clock';

const setup = () => {
  const analytics = new FakeAnalytics();
  const clock = new FakeClock();
  return { analytics, clock, ctx: { analytics, clock } as unknown as Ctx };
};

describe('product events', () => {
  it('sends only the properties the catalog lists', () => {
    const { ctx, analytics } = setup();
    track(ctx, 'answer_decided', { workspaceId: 'w1', props: { decision: 'posted', citations: 2, text: 'what a member wrote' } as never });
    const [e] = analytics.events;
    expect(e.properties.decision).toBe('posted');
    expect(e.properties.citations).toBe(2);
    expect(e.properties).not.toHaveProperty('text');
  });

  it('drops a value long enough to be someone’s words, and anything that is not a plain value', () => {
    const { ctx, analytics } = setup();
    track(ctx, 'tracker_connection_failed', { workspaceId: 'w1', props: { provider: 'linear', reason: 'x'.repeat(65) } });
    track(ctx, 'workspace_settings_changed', { workspaceId: 'w1', userId: 'u1', props: { settings: [{ nested: 'object' }] as never } });
    expect(analytics.events[0].properties).not.toHaveProperty('reason');
    expect(analytics.events[1].properties).not.toHaveProperty('settings');
  });

  it('acts as the workspace for the bot and as the person for a dashboard user', () => {
    const { ctx, analytics } = setup();
    track(ctx, 'answer_delivered', { workspaceId: 'w1' });
    track(ctx, 'card_actioned', { workspaceId: 'w1', userId: 'u1', props: { action: 'post' } });
    expect(analytics.events[0]).toMatchObject({ distinctId: workspaceActor('w1'), properties: { actor_type: 'system', workspace_id: 'w1' } });
    expect(analytics.events[1]).toMatchObject({ distinctId: 'u1', properties: { actor_type: 'user', workspace_id: 'w1' } });
  });

  it('takes its time from the clock', () => {
    const { ctx, analytics, clock } = setup();
    clock.set('2026-11-20T10:00:00Z');
    track(ctx, 'community_connected', { workspaceId: 'w1', platform: 'discord' });
    expect(analytics.events[0].timestamp.toISOString()).toBe('2026-11-20T10:00:00.000Z');
  });

  it('sends the same id for the same row, so a retried job is counted once', () => {
    const { ctx, analytics } = setup();
    track(ctx, 'answer_delivered', { workspaceId: 'w1', key: 'out-1' });
    track(ctx, 'answer_delivered', { workspaceId: 'w1', key: 'out-1' });
    track(ctx, 'answer_delivered', { workspaceId: 'w1', key: 'out-2' });
    expect(analytics.events).toHaveLength(2);
    expect(analytics.events[0].uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('drops an event with neither a person nor a workspace', () => {
    const { ctx, analytics } = setup();
    track(ctx, 'job_exhausted', { props: { job: 'answer.run' } });
    expect(analytics.events).toHaveLength(0);
  });

  it('never throws when the destination does', () => {
    const { ctx } = setup();
    ctx.analytics.capture = () => {
      throw new Error('down');
    };
    expect(() => track(ctx, 'community_connected', { workspaceId: 'w1' })).not.toThrow();
  });

  it('has no property name that could hold content', () => {
    const banned = /text|content|body|message$|name|email|url|title|summary|token|secret|prompt|question$|answer$/i;
    for (const event of Object.keys(EVENTS) as EventName[]) for (const prop of EVENTS[event]) expect(prop, event).not.toMatch(banned);
  });
});
