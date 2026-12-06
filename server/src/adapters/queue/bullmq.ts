import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { track } from '../../core/analytics';
import type { Ctx } from '../../core/context';
import { exhausted, handlers, repeatables } from '../../jobs/handlers';
import type { JobQueue } from '../../ports';

const QUEUE = 'cm';

export function redisConnection(url = env.REDIS_URL): ConnectionOptions {
  const u = new URL(url);
  return { host: u.hostname, port: Number(u.port || 6379), password: u.password || undefined, maxRetriesPerRequest: null };
}

/** Production queue: one BullMQ queue, job name = handler name, 5 attempts with exponential backoff. */
export class BullJobQueue implements JobQueue {
  readonly queue: Queue;

  constructor(connection: ConnectionOptions = redisConnection()) {
    this.queue = new Queue(QUEUE, { connection, defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 2_000 }, removeOnComplete: 1_000, removeOnFail: 5_000 } });
  }

  async enqueue(name: string, payload: Record<string, unknown>, opts: { delayMs?: number; jobId?: string } = {}): Promise<void> {
    await this.queue.add(name, payload, { delay: opts.delayMs, jobId: opts.jobId?.replace(/:/g, '_') });
  }

  async scheduleRepeatables(): Promise<void> {
    for (const r of repeatables) await this.queue.upsertJobScheduler(r.name, { every: r.everyMs }, { name: r.name, data: {} });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export function startWorker(ctx: Ctx, connection: ConnectionOptions = redisConnection(), concurrency = 8): Worker {
  const worker = new Worker(
    QUEUE,
    async (job) => {
      const handler = handlers[job.name];
      if (!handler) throw new Error(`no handler for job ${job.name}`);
      return handler(ctx, job.data as Record<string, unknown>);
    },
    { connection, concurrency },
  );
  worker.on('failed', (job, err) => {
    logger.warn({ job: job?.name, id: job?.id, attempts: job?.attemptsMade, err: err.message }, 'job failed');
    // The last attempt failed: let the job's fallback decide what the member sees.
    const gaveUp = job && job.attemptsMade >= (job.opts.attempts ?? 1);
    const workspaceId = (job?.data as { workspaceId?: unknown } | undefined)?.workspaceId;
    if (gaveUp && typeof workspaceId === 'string') track(ctx, 'job_exhausted', { workspaceId, props: { job: job.name } });
    const fallback = gaveUp ? exhausted[job.name] : undefined;
    fallback?.(ctx, job!.data as Record<string, unknown>).catch((e: unknown) => logger.error({ job: job?.name, id: job?.id, err: String(e) }, 'job fallback failed'));
  });
  return worker;
}
