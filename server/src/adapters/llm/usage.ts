import { costUsd } from '../../config/models';
import type { Db } from '../../config/db';
import type { Clock } from '../../ports';

interface UsageEntry {
  workspaceId: string;
  route: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface UsageRecorder {
  record(input: UsageEntry): Promise<void>;
}

export function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Records every LLM call per workspace and route; the cost guard reads it back. */
export class DbUsageRecorder implements UsageRecorder {
  constructor(private db: Db, private clock: Clock) {}

  async record(input: UsageEntry): Promise<void> {
    if (!input.workspaceId) return;
    await this.db.llmUsage.create({
      data: { ...input, costUsd: costUsd(input.model, input.inputTokens, input.outputTokens), day: dayKey(this.clock.now()) },
    });
  }
}
