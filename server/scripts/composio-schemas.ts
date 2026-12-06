import { Composio } from '@composio/core';
import { requireEnv } from '../src/config/env';
const client = new Composio({ apiKey: requireEnv('COMPOSIO_API_KEY') });
const slugs = process.argv.slice(2);
const tools = (await client.tools.getRawComposioTools({ tools: slugs })) as { slug: string; inputParameters?: { properties?: Record<string, { type?: string; description?: string }>; required?: string[] } }[];
for (const t of tools) {
  const props = t.inputParameters?.properties ?? {};
  console.log(`\n${t.slug} required=${JSON.stringify(t.inputParameters?.required ?? [])}`);
  for (const [k, v] of Object.entries(props)) console.log(`  ${k}: ${v.type ?? '?'} — ${(v.description ?? '').slice(0, 90).replace(/\n/g, ' ')}`);
}
