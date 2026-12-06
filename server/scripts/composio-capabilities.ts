/**
 * Phase 0 capability check: lists Composio's Linear and GitHub tools and
 * prints which of the actions this product needs exist as tool slugs.
 *   npx tsx scripts/composio-capabilities.ts
 */
import { Composio } from '@composio/core';
import { requireEnv } from '../src/config/env';

const client = new Composio({ apiKey: requireEnv('COMPOSIO_API_KEY') });

const NEEDS: Record<string, { label: string; match: RegExp }[]> = {
  linear: [
    { label: 'Create issue', match: /^LINEAR_CREATE_LINEAR_ISSUE$/ },
    { label: 'Get issue (state, labels)', match: /^LINEAR_GET_LINEAR_ISSUE$/ },
    { label: 'List teams', match: /^LINEAR_(LIST|GET_ALL)_LINEAR_TEAMS$/ },
    { label: 'Add comment', match: /^LINEAR_CREATE_LINEAR_COMMENT$/ },
    { label: 'GraphQL passthrough (customerNeedCreate)', match: /^LINEAR_RUN_QUERY_OR_MUTATION$/ },
  ],
  github: [
    { label: 'Create issue', match: /^GITHUB_CREATE_AN_ISSUE$/ },
    { label: 'Get issue', match: /^GITHUB_GET_AN_ISSUE$/ },
    { label: 'Issue timeline / events', match: /^GITHUB_LIST_TIMELINE_EVENTS_FOR_AN_ISSUE$|^GITHUB_LIST_ISSUE_EVENTS$/ },
    { label: 'List releases', match: /^GITHUB_LIST_RELEASES$/ },
    { label: 'Compare commits', match: /^GITHUB_COMPARE_TWO_COMMITS$/ },
    { label: 'Get repo contents', match: /^GITHUB_GET_REPOSITORY_CONTENT$/ },
    { label: 'Add issue comment', match: /^GITHUB_CREATE_AN_ISSUE_COMMENT$/ },
  ],
};

for (const toolkit of Object.keys(NEEDS)) {
  const tools = (await client.tools.getRawComposioTools({ toolkits: [toolkit], limit: 1000 })) as { slug: string }[];
  const slugs = tools.map((t) => t.slug);
  console.log(`\n## ${toolkit} (${slugs.length} tools)`);
  for (const need of NEEDS[toolkit]) {
    const hit = slugs.find((s) => need.match.test(s));
    console.log(`${hit ? '✅' : '❌'} ${need.label}${hit ? ` — ${hit}` : ''}`);
  }
  const related = slugs.filter((s) => /CUSTOMER|RELEASE|COMPARE|TIMELINE|GRAPHQL|QUERY/.test(s));
  console.log(`related: ${related.join(', ')}`);
}
