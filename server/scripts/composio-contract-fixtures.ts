/**
 * Saves the Composio definitions of every tool the tracker adapters call, for the offline contract
 * test (tests/unit/tracker-contracts.test.ts). Reads schemas only: no account is connected and no
 * tool is executed. Run from server/: `npx tsx scripts/composio-contract-fixtures.ts`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Composio } from '@composio/core';
import { requireEnv } from '../src/config/env';

export const TRACKER_TOOL_SLUGS = [
  'LINEAR_RUN_QUERY_OR_MUTATION',
  'LINEAR_GET_ALL_LINEAR_TEAMS',
  'GITHUB_CREATE_AN_ISSUE',
  'GITHUB_CREATE_AN_ISSUE_COMMENT',
  'GITHUB_LIST_REPOSITORY_ISSUES',
  'GITHUB_GET_AN_ISSUE',
  'GITHUB_LIST_TIMELINE_EVENTS_FOR_AN_ISSUE',
  'GITHUB_GET_A_PULL_REQUEST',
  'GITHUB_LIST_DEPLOYMENTS',
  'GITHUB_LIST_DEPLOYMENT_STATUSES',
  'GITHUB_LIST_RELEASES',
  'GITHUB_COMPARE_TWO_COMMITS',
  'GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER',
  'GITHUB_GET_A_REPOSITORY',
  'GITHUB_GET_REPOSITORY_CONTENT',
  'JIRA_GET_SERVER_INFO',
  'JIRA_GET_PROJECT',
  'JIRA_CREATE_ISSUE',
  'JIRA_ADD_COMMENT',
  'JIRA_SEARCH_ISSUES',
  'JIRA_GET_ISSUE',
  'JIRA_GET_ALL_PROJECTS',
  'GITLAB_CREATE_PROJECT_ISSUE',
  'GITLAB_CREATE_ISSUE_NOTE',
  'GITLAB_LIST_PROJECT_ISSUES',
  'GITLAB_GET_ISSUE',
  'GITLAB_GET_PROJECTS',
  'ASANA_CREATE_A_TASK',
  'ASANA_CREATE_TASK_COMMENT',
  'ASANA_GET_TASKS_FROM_A_PROJECT',
  'ASANA_GET_A_TASK',
  'ASANA_GET_MULTIPLE_WORKSPACES',
  'ASANA_GET_MULTIPLE_PROJECTS',
  'CLICKUP_GET_TASKS',
  'CLICKUP_GET_TASK',
  'CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES',
  'CLICKUP_GET_SPACES',
  'CLICKUP_GET_FOLDERLESS_LISTS',
  'CLICKUP_GET_FOLDERS',
];

const TOOLKITS = ['linear', 'github', 'jira', 'gitlab', 'asana', 'clickup'];

const client = new Composio({ apiKey: requireEnv('COMPOSIO_API_KEY') });
const dir = join(import.meta.dirname, '../tests/fixtures/composio');
mkdirSync(dir, { recursive: true });
const fetchedAt = new Date().toISOString().slice(0, 10);

for (const slug of TRACKER_TOOL_SLUGS) {
  const tool = await client.tools.getRawComposioToolBySlug(slug);
  const { inputParameters, outputParameters, version, isDeprecated } = tool;
  writeFileSync(join(dir, `${slug}.json`), `${JSON.stringify({ slug, fetchedAt, version, isDeprecated, inputParameters, outputParameters }, null, 1)}\n`);
  console.log(slug, version, isDeprecated ? 'DEPRECATED' : '');
}

const toolkits: Record<string, unknown> = {};
for (const slug of TOOLKITS) {
  type Field = { name: string; default?: string };
  const kit = (await client.toolkits.get(slug)) as unknown as {
    slug: string;
    name: string;
    baseUrl?: string;
    composioManagedAuthSchemes?: string[];
    authConfigDetails?: { mode: string; fields?: { authConfigCreation?: { optional?: Field[] }; connectedAccountInitiation?: { required?: Field[] } } }[];
  };
  const oauth = kit.authConfigDetails?.find((d) => d.mode === 'OAUTH2');
  toolkits[slug] = {
    slug: kit.slug,
    name: kit.name,
    // Composio's proxy takes an absolute URL only on this base URL's domain (ClickUp's writes use it).
    baseUrl: kit.baseUrl,
    composioManagedAuthSchemes: kit.composioManagedAuthSchemes,
    // The scopes an OAuth auth config asks for by default ("" when the provider has none).
    oauthScopes: oauth?.fields?.authConfigCreation?.optional?.find((f) => /scope/i.test(f.name))?.default ?? null,
    // What the person is asked on Composio's page before the provider's (Jira's subdomain).
    connectFields: (kit.authConfigDetails ?? []).map((d) => ({ mode: d.mode, required: (d.fields?.connectedAccountInitiation?.required ?? []).map((f) => f.name) })),
  };
}
writeFileSync(join(dir, '_toolkits.json'), `${JSON.stringify({ fetchedAt, toolkits }, null, 1)}\n`);
console.log(JSON.stringify(toolkits, null, 1));
