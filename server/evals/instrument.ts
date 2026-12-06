/**
 * Eval-only instrumentation, installed by run-evals.ts before any suite runs:
 * - cost and tokens per suite, from every recorded model call (each suite resets the eval database,
 *   so its LlmUsage table can't tell a whole run's cost);
 * - every memory referee call (`memory_judge` and `memory_gate`), with the exact prompt and decision,
 *   so a run's referee inputs can be replayed through another model (evals/referee-replay.ts).
 */
import fs from 'node:fs';
import path from 'node:path';

type Tally = Record<string, { calls: number; inputTokens: number; outputTokens: number; usd: number }>;
interface RefereeCall { suite: string; route: string; model: string; schemaName: string; system: string; prompt: string; output: unknown }

const tally: Tally = {};
const refereeCalls: RefereeCall[] = [];
let currentSuite = '';

export async function installInstrumentation(): Promise<void> {
  const { DbUsageRecorder } = await import('../src/adapters/llm/usage');
  const { AnthropicLlm } = await import('../src/adapters/llm/anthropic');
  const { costUsd, modelFor } = await import('../src/config/models');
  const record = DbUsageRecorder.prototype.record;
  DbUsageRecorder.prototype.record = async function (this: InstanceType<typeof DbUsageRecorder>, input: Parameters<typeof record>[0]) {
    const key = `${input.route} · ${input.model}`;
    const t = (tally[key] ??= { calls: 0, inputTokens: 0, outputTokens: 0, usd: 0 });
    t.calls++;
    t.inputTokens += input.inputTokens;
    t.outputTokens += input.outputTokens;
    t.usd += costUsd(input.model, input.inputTokens, input.outputTokens);
    return record.call(this, input);
  };
  const structured = AnthropicLlm.prototype.structured;
  AnthropicLlm.prototype.structured = async function <T>(this: InstanceType<typeof AnthropicLlm>, req: Parameters<typeof structured>[0]) {
    const out = await structured.call(this, req);
    if (req.route === 'memory_judge' || req.route === 'memory_gate') {
      refereeCalls.push({ suite: currentSuite, route: req.route, model: modelFor(req.route, req.budget), schemaName: req.schemaName, system: req.system, prompt: req.prompt, output: out });
    }
    return out as T | null;
  } as typeof structured;
}

/** Starts counting for a suite; returns its usage once it's done. */
export function startSuite(label: string): () => { usd: number; byRoute: Tally } {
  currentSuite = label;
  const before = structuredClone(tally);
  return () => {
    const byRoute: Tally = {};
    for (const [key, t] of Object.entries(tally)) {
      const b = before[key];
      const d = {
        calls: t.calls - (b?.calls ?? 0),
        inputTokens: t.inputTokens - (b?.inputTokens ?? 0),
        outputTokens: t.outputTokens - (b?.outputTokens ?? 0),
        usd: t.usd - (b?.usd ?? 0),
      };
      if (d.calls) byRoute[key] = d;
    }
    return { usd: Object.values(byRoute).reduce((s, t) => s + t.usd, 0), byRoute };
  };
}

export function writeRefereeCalls(dir: string): void {
  // A run without referee calls (no memory suite) leaves the last run's file alone.
  if (!refereeCalls.length) return;
  fs.writeFileSync(path.join(dir, 'referee-calls.jsonl'), refereeCalls.map((c) => JSON.stringify(c)).join('\n'));
}
