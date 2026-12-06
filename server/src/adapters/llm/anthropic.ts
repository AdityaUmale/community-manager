import { createAnthropic } from '@ai-sdk/anthropic';
import { APICallError, generateText, Output, RetryError, stepCountIs, tool, type LanguageModelUsage, type ToolSet } from 'ai';
import { requireEnv } from '../../config/env';
import { logger } from '../../config/logger';
import { effortFor, modelFor, type Effort } from '../../config/models';
import { LlmUnavailableError, type Llm, type StructuredRequest, type ToolSpec } from '../../ports';
import type { UsageRecorder } from './usage';

/**
 * Claude through the Vercel AI SDK.
 *
 * Claude 5.x always thinks and thinking counts against the output limit, so
 * every call gets headroom on top of the answer budget, more for routes that
 * think harder. Sampling parameters are left out: the 5.x models reject them.
 */
export const THINKING_HEADROOM_TOKENS: Record<Effort, number> = { low: 2_000, medium: 6_000, high: 12_000 };

/** A failure worth retrying later: rate limits, overload, timeouts, 5xx and dropped connections. */
export function isTransient(err: unknown): boolean {
  if (RetryError.isInstance(err)) return err.reason !== 'errorNotRetryable' || isTransient(err.lastError);
  if (APICallError.isInstance(err)) return err.isRetryable;
  const e = err as { name?: string; message?: string } | null;
  return e?.name === 'AbortError' || e?.name === 'TimeoutError' || /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|socket hang up|overloaded/i.test(e?.message ?? '');
}

export class AnthropicLlm implements Llm {
  private provider = createAnthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });

  constructor(private usage: UsageRecorder) {}

  async structured<T>(req: StructuredRequest<T>): Promise<T | null> {
    return this.run(req, undefined, 1);
  }

  async structuredWithTools<T>(req: StructuredRequest<T> & { tools: Record<string, ToolSpec>; maxSteps: number }): Promise<T | null> {
    const tools: ToolSet = {};
    for (const [name, spec] of Object.entries(req.tools)) {
      tools[name] = tool({ description: spec.description, inputSchema: spec.input, execute: async (input) => spec.run(input as Record<string, unknown>) });
    }
    return this.run(req, tools, req.maxSteps + 1);
  }

  private async run<T>(req: StructuredRequest<T>, tools: ToolSet | undefined, steps: number): Promise<T | null> {
    const modelId = modelFor(req.route, req.budget);
    const effort = effortFor(req.route, req.budget);
    try {
      const result = await generateText({
        model: this.provider(modelId),
        system: req.system,
        ...(req.files?.length
          ? { messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: req.prompt }, ...req.files.map((f) => ({ type: 'file' as const, data: f.data, mediaType: f.mediaType }))] }] }
          : { prompt: req.prompt }),
        // The last allowed step has no tools, so a model that kept searching still writes its answer.
        ...(tools ? { tools, stopWhen: stepCountIs(steps), prepareStep: ({ stepNumber }: { stepNumber: number }) => (stepNumber >= steps - 1 ? { activeTools: [] } : undefined) } : {}),
        output: Output.object({ schema: req.schema }),
        maxOutputTokens: (req.maxOutputTokens ?? 800) + THINKING_HEADROOM_TOKENS[effort],
        providerOptions: { anthropic: { effort } },
        maxRetries: 2,
      });
      await this.record(req, modelId, result.totalUsage);
      if (result.finishReason === 'content-filter') return null;
      return (result.output as T) ?? null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isTransient(err)) {
        logger.warn({ route: req.route, schema: req.schemaName, err: message }, 'llm unavailable');
        throw new LlmUnavailableError(`${req.route}: ${message}`);
      }
      logger.warn({ route: req.route, schema: req.schemaName, err: message }, 'llm call failed');
      return null;
    }
  }

  private async record(req: StructuredRequest<unknown>, model: string, usage: LanguageModelUsage): Promise<void> {
    await this.usage
      .record({ workspaceId: req.workspaceId, route: req.budget === 'import' ? `import.${req.route}` : req.route, model, inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 })
      .catch(() => undefined);
  }
}
