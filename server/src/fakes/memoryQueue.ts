import type { Ctx } from '../core/context';
import { exhausted, handlers } from '../jobs/handlers';
import type { Clock, JobQueue } from '../ports';

interface QueuedJob {
  name: string;
  payload: Record<string, unknown>;
  runAt: number;
  attempts: number;
  jobId?: string;
}

/**
 * Deterministic in-process queue for tests and the simulator. Same handler map,
 * retry count and last-attempt fallbacks as BullMQ; `drain()` runs everything due until the queue is empty.
 */
export class MemoryJobQueue implements JobQueue {
  jobs: QueuedJob[] = [];
  seenIds = new Set<string>();
  failures: { name: string; error: string }[] = [];
  ran: string[] = [];
  ctx!: Ctx;
  /** Jobs whose names match are dropped instead of queued (used to model a dead worker). */
  paused = new Set<string>();

  constructor(private clock: Clock, private maxAttempts = 5) {}

  async enqueue(name: string, payload: Record<string, unknown>, opts: { delayMs?: number; jobId?: string } = {}): Promise<void> {
    if (opts.jobId) {
      if (this.seenIds.has(opts.jobId)) return;
      this.seenIds.add(opts.jobId);
    }
    this.jobs.push({ name, payload, runAt: this.clock.now().getTime() + (opts.delayMs ?? 0), attempts: 0, jobId: opts.jobId });
  }

  /** Runs due jobs until none remain. Returns how many ran. */
  async drain(maxJobs = 5_000): Promise<number> {
    let count = 0;
    for (;;) {
      const now = this.clock.now().getTime();
      const idx = this.jobs.findIndex((j) => j.runAt <= now && !this.paused.has(j.name));
      if (idx < 0) break;
      const [job] = this.jobs.splice(idx, 1);
      count++;
      if (count > maxJobs) throw new Error('queue did not settle');
      try {
        this.ran.push(job.name);
        await handlers[job.name](this.ctx, job.payload);
      } catch (err) {
        job.attempts++;
        this.failures.push({ name: job.name, error: err instanceof Error ? err.message : String(err) });
        if (job.attempts < this.maxAttempts) this.jobs.push({ ...job, runAt: now });
        else await exhausted[job.name]?.(this.ctx, job.payload);
      }
    }
    return count;
  }
}
