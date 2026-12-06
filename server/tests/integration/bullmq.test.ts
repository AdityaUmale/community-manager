import { afterAll, describe, expect, it } from 'vitest';
import { BullJobQueue, startWorker } from '../../src/adapters/queue/bullmq';
import { queueOutbound } from '../../src/core/outbox';
import { Sim } from '../../src/sim/harness';

describe('BullMQ adapter with real Redis', () => {
  const queue = new BullJobQueue();
  afterAll(async () => {
    await queue.queue.obliterate({ force: true });
    await queue.close();
  });
  it('runs a queued outbox send through the worker', async () => {
    const sim = await Sim.create('offline');
    const g = await sim.guild();
    await queue.queue.obliterate({ force: true });
    const ctx = { ...sim.ctx, queue };
    const worker = startWorker(ctx, undefined, 1);
    try {
      await queueOutbound(ctx, { workspaceId: g.workspaceId, communityId: g.communityId, key: 'bull-test', purpose: 'test', channelId: g.general, content: 'hello from bullmq' });
      for (let i = 0; i < 50 && !sim.discord.sent.length; i++) await new Promise((r) => setTimeout(r, 100));
      expect(sim.discord.sent.map((s) => s.content)).toEqual(['hello from bullmq']);
      const row = await sim.db.outboundMessage.findUniqueOrThrow({ where: { idempotencyKey: 'bull-test' } });
      for (let i = 0; i < 20 && row.status !== 'sent'; i++) await new Promise((r) => setTimeout(r, 100));
      expect((await sim.db.outboundMessage.findUniqueOrThrow({ where: { idempotencyKey: 'bull-test' } })).status).toBe('sent');
    } finally {
      await worker.close();
    }
  });
});
