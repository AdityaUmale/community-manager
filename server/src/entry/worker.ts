import { startWorker } from '../adapters/queue/bullmq';
import { logger } from '../config/logger';
import { productionContext } from './context';

const { ctx, queue } = productionContext('worker');
await queue.scheduleRepeatables();
const worker = startWorker(ctx);
logger.info('worker started');

// Memories saved before memory cards existed are rewritten once, per workspace, oldest first.
const unwritten = await ctx.db.memory.groupBy({ by: ['workspaceId'], where: { status: 'active', writtenAt: null } });
for (const { workspaceId } of unwritten) await queue.enqueue('memory.rewrite_old', { workspaceId }, { jobId: `rewrite-old:${workspaceId}` });
if (unwritten.length) logger.info({ workspaces: unwritten.length }, 'queued memory card rewrite');

// Memories held or disputed before memory checks existed get their cards, in the dashboard inbox only.
const unchecked = await ctx.db.memory.groupBy({ by: ['workspaceId'], where: { status: 'active', OR: [{ disputed: true }, { needsReview: true }] } });
for (const { workspaceId } of unchecked) await queue.enqueue('memory.checks', { workspaceId, quiet: true });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await worker.close();
    await queue.close();
    await ctx.analytics.shutdown();
    await ctx.db.$disconnect();
    process.exit(0);
  });
}
