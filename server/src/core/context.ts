import type { Db } from '../config/db';
import type { Mailer } from '../adapters/email/smtp';
import type { Analytics, BillingProvider, Clock, Embedder, Fetcher, JobQueue, Llm, PlatformRegistry, TrackerFactory } from '../ports';

/** Everything core logic needs, injected. Production and simulator wire different adapters. */
export interface Ctx {
  db: Db;
  /** The bot in each community; see core/community.ts. */
  platforms: PlatformRegistry;
  trackers: TrackerFactory;
  llm: Llm;
  embedder: Embedder;
  clock: Clock;
  queue: JobQueue;
  fetch: Fetcher;
  /** Product events; see core/analytics.ts. */
  analytics: Analytics;
  /** Paid plans (core/billing.ts). Absent when billing is off: every workspace is live with no limits. */
  billing?: BillingProvider;
  /** Email for the worker (the trial reminder). Absent when SMTP isn't set. */
  mailer?: Mailer;
}
