import OpenAI from 'openai';
import { env, requireEnv } from '../../config/env';
import type { Embedder } from '../../ports';

const BATCH = 96;

/** OpenAI text-embedding-3-small, 1,536 dimensions. */
export class OpenAiEmbedder implements Embedder {
  model = env.EMBEDDING_MODEL;
  // The SDK waits 10 minutes per attempt by default; a stuck request would hold a job that long.
  private client = new OpenAI({ apiKey: requireEnv('OPENAI_API_KEY'), timeout: 60_000, maxRetries: 2 });

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH).map((t) => t.slice(0, 24_000) || ' ');
      const res = await this.client.embeddings.create({ model: this.model, input: batch });
      for (const item of res.data.sort((a, b) => a.index - b.index)) out.push(item.embedding);
    }
    return out;
  }
}
