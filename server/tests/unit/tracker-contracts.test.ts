/**
 * Contract tests for the tracker adapters, without a real account. Every argument object sent to a
 * Composio tool is checked against that tool's input schema, and every answer the adapters parse is
 * built from the tool's output schema, both fetched from Composio and saved in
 * tests/fixtures/composio/ (refresh with `npx tsx scripts/composio-contract-fixtures.ts`).
 * ClickUp's two writes skip Composio's tools and go to ClickUp's API through Composio's proxy, so they
 * are checked against ClickUp's API reference instead.
 *
 * The Composio client itself is replaced, so the adapters' own `execute` and `request` wrappers run.
 * Linear and GitHub are here as the control: they work on real accounts, so they must pass too.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Schema = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- JSON Schema
type Fixture = { slug: string; fetchedAt: string; version: string; isDeprecated: boolean; inputParameters: Schema; outputParameters: Schema };

const DIR = join(import.meta.dirname, '../fixtures/composio');
const fixtures = new Map<string, Fixture>(
  readdirSync(DIR)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .map((f) => {
      const fx = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Fixture;
      return [fx.slug, fx];
    }),
);
const toolkits = (JSON.parse(readFileSync(join(DIR, '_toolkits.json'), 'utf8')) as { toolkits: Record<string, { baseUrl: string; composioManagedAuthSchemes: string[]; oauthScopes: string | null; connectFields: { mode: string; required: string[] }[] }> }).toolkits;

// ─── A small JSON Schema reader (the keywords Composio's schemas use) ─────────

function deref(s: Schema | undefined, root: Schema): Schema | undefined {
  let out = s;
  for (let i = 0; out?.$ref && i < 20; i++) out = (root.$defs ?? root.definitions)?.[String(out.$ref).split('/').pop()!];
  return out;
}

function typeOf(s: Schema): string | undefined {
  const t = Array.isArray(s.type) ? s.type.find((x: string) => x !== 'null') : s.type;
  return t ?? (s.properties ? 'object' : undefined);
}

const isType: Record<string, (v: unknown) => boolean> = {
  string: (v) => typeof v === 'string',
  integer: (v) => Number.isInteger(v),
  number: (v) => typeof v === 'number',
  boolean: (v) => typeof v === 'boolean',
  null: (v) => v === null,
  array: Array.isArray,
  object: (v) => typeof v === 'object' && v !== null && !Array.isArray(v),
};

/**
 * Problems with `value` under `schema`. Keys a schema doesn't name are problems unless it allows
 * more: an argument Composio doesn't know is dropped or rejected. Optional fields may be null
 * (Composio's schemas leave `null` out of optional types; the providers send it).
 */
function validate(schema: Schema | undefined, value: unknown, root: Schema, path = '$', optional = false): string[] {
  const s = deref(schema, root);
  if (!s || value === undefined) return [];
  if (value === null && optional) return [];
  const options = s.anyOf ?? s.oneOf;
  if (options) {
    const each = (options as Schema[]).map((o) => validate(o, value, root, path, optional));
    return each.some((e) => e.length === 0) ? [] : each.sort((a, b) => a.length - b.length)[0];
  }
  const out: string[] = [];
  for (const part of (s.allOf ?? []) as Schema[]) out.push(...validate(part, value, root, path, optional));
  const types = s.type === undefined ? (s.properties ? ['object'] : null) : [s.type].flat();
  if (types && !types.some((t: string) => isType[t]?.(value))) return [...out, `${path}: expected ${types.join('|')}, got ${JSON.stringify(value)?.slice(0, 60)}`];
  if (s.enum && !s.enum.includes(value)) out.push(`${path}: ${JSON.stringify(value)} is not one of ${JSON.stringify(s.enum).slice(0, 120)}`);
  if (typeof value === 'string' && s.pattern && !new RegExp(s.pattern).test(value)) out.push(`${path}: doesn't match ${s.pattern}`);
  if (Array.isArray(value)) value.forEach((x, i) => out.push(...validate(s.items, x, root, `${path}[${i}]`)));
  if (isType.object(value)) {
    const obj = value as Record<string, unknown>;
    for (const k of (s.required ?? []) as string[]) if (!(k in obj)) out.push(`${path}.${k}: required`);
    for (const [k, x] of Object.entries(obj)) {
      if (s.properties?.[k]) out.push(...validate(s.properties[k], x, root, `${path}.${k}`, !(s.required ?? []).includes(k)));
      else if (typeof s.additionalProperties === 'object') out.push(...validate(s.additionalProperties, x, root, `${path}.${k}`, true));
      else if (s.additionalProperties !== true && s.properties && x !== undefined) out.push(`${path}.${k}: not in the schema`);
    }
  }
  return out;
}

/** A value for `schema` with `given` merged in: required fields the test doesn't care about get plain defaults. */
function fill(schema: Schema | undefined, given: unknown, root: Schema): unknown {
  const s = deref(schema, root);
  if (!s) return given;
  const options = (s.anyOf ?? s.oneOf) as Schema[] | undefined;
  if (options) {
    if (given === null) return null;
    const want = Array.isArray(given) ? 'array' : given === undefined ? undefined : typeof given === 'object' ? 'object' : typeof given === 'number' ? 'number' : typeof given;
    const pick = options.find((o) => {
      const t = typeOf(deref(o, root) ?? {});
      return want === undefined ? t !== 'null' : t === want || (want === 'number' && t === 'integer');
    });
    return fill(pick ?? options[0], given, root);
  }
  const type = typeOf(s);
  if (type === 'object') {
    if (given === null) return null;
    const g = (given ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of (s.required ?? []) as string[]) if (g[k] === undefined) out[k] = fill(s.properties?.[k], undefined, root);
    for (const [k, v] of Object.entries(g)) if (v !== undefined) out[k] = s.properties?.[k] ? fill(s.properties[k], v, root) : v;
    return out;
  }
  if (type === 'array') return Array.isArray(given) ? given.map((x) => fill(s.items, x, root)) : (given ?? []);
  if (given !== undefined) return given;
  if (s.enum) return s.enum[0];
  if (s.default !== undefined) return s.default;
  return ({ string: 'sample', integer: 1, number: 1, boolean: false } as Record<string, unknown>)[type ?? ''] ?? null;
}

// ─── The fake Composio client ────────────────────────────────────────────────

type Given = unknown | ((args: Record<string, unknown>) => unknown);
let answers: Record<string, Given> = {};
let failures: Record<string, string> = {};
let proxied: Record<string, { status: number; data: unknown }> = {};
const calls: { slug: string; args: Record<string, unknown> }[] = [];
const problems: string[] = [];

/** Composio's answer to `slug`: `given` inside the tool's output envelope, checked against its schema. */
function respond(slug: string, args: Record<string, unknown>): { data: unknown; successful: boolean; error?: string } {
  const fx = fixtures.get(slug)!;
  if (slug in failures) return { data: {}, successful: false, error: failures[slug] };
  if (!(slug in answers)) throw new Error(`the test gave no answer for ${slug}`);
  const given = typeof answers[slug] === 'function' ? (answers[slug] as (a: Record<string, unknown>) => unknown)(args) : answers[slug];
  const out = fx.outputParameters;
  const response = { data: fill(out.properties?.data, given, out), successful: true };
  problems.push(...validate(out, response, out).map((p) => `${slug} sample answer ${p}`));
  return response;
}

const fake = vi.hoisted(() => ({
  execute: null as unknown as (slug: string, opts: Record<string, unknown>) => Promise<unknown>,
  proxyExecute: null as unknown as (p: Record<string, unknown>) => Promise<unknown>,
}));

vi.mock('@composio/core', () => ({
  Composio: class {
    tools = { execute: (slug: string, opts: Record<string, unknown>) => fake.execute(slug, opts), proxyExecute: (p: Record<string, unknown>) => fake.proxyExecute(p) };
  },
}));

fake.execute = async (slug, opts) => {
  const args = (opts.arguments ?? {}) as Record<string, unknown>;
  calls.push({ slug, args });
  const fx = fixtures.get(slug);
  if (!fx) {
    problems.push(`${slug}: no fixture (add it to scripts/composio-contract-fixtures.ts)`);
    throw new Error(`no fixture for ${slug}`);
  }
  if (!opts.userId || !opts.connectedAccountId) problems.push(`${slug}: called without the Composio user and connected account`);
  problems.push(...validate(fx.inputParameters, args, fx.inputParameters).map((p) => `${slug} arguments ${p}`));
  return respond(slug, args);
};

/**
 * ClickUp's API reference (developer.clickup.com, read on 2026-11-27): Create Task requires `name`;
 * Create Task Comment requires `comment_text` and `notify_all` (`assignee` is optional).
 */
const CLICKUP_WRITES: Record<string, { required: string[]; allowed: string[] }> = {
  'POST /list/{list_id}/task': {
    required: ['name'],
    allowed: ['name', 'description', 'markdown_content', 'assignees', 'archived', 'group_assignees', 'tags', 'status', 'priority', 'due_date', 'due_date_time', 'time_estimate', 'start_date', 'start_date_time', 'points', 'notify_all', 'parent', 'links_to', 'check_required_custom_fields', 'custom_fields', 'custom_item_id'],
  },
  'POST /task/{task_id}/comment': { required: ['comment_text', 'notify_all'], allowed: ['comment_text', 'assignee', 'group_assignee', 'notify_all'] },
};

fake.proxyExecute = async (p) => {
  const endpoint = String(p.endpoint);
  const base = toolkits.clickup.baseUrl;
  // Composio takes an absolute URL only on the connected account's base URL.
  if (!endpoint.startsWith(`${base}/`)) problems.push(`proxy: ${endpoint} is not under ClickUp's base URL ${base}`);
  const route = `${String(p.method)} ${endpoint.slice(base.length).replace(/^\/list\/[^/]+\/task$/, '/list/{list_id}/task').replace(/^\/task\/[^/]+\/comment$/, '/task/{task_id}/comment')}`;
  const contract = CLICKUP_WRITES[route];
  const body = (p.body ?? {}) as Record<string, unknown>;
  if (!contract) problems.push(`proxy: no contract for ${route}`);
  else {
    for (const k of contract.required) if (body[k] === undefined) problems.push(`proxy ${route}: ${k} is required`);
    for (const k of Object.keys(body)) if (!contract.allowed.includes(k)) problems.push(`proxy ${route}: ${k} is not a body field`);
  }
  if (!p.connectedAccountId) problems.push('proxy: called without the connected account');
  calls.push({ slug: `${String(p.method)} ${endpoint.slice(base.length)}`, args: body });
  const key = `${String(p.method)} ${endpoint.slice(base.length)}`;
  if (!(key in proxied)) throw new Error(`the test gave no answer for ${key}`);
  return { ...proxied[key], headers: {} };
};

process.env.COMPOSIO_API_KEY ||= 'contract-test';
const { GitHubTracker, LinearTracker, TrackerAuthError } = await import('../../src/adapters/trackers/composio');
const { AsanaTracker, ClickUpTracker, GitLabTracker, JiraTracker } = await import('../../src/adapters/trackers/plain');

let n = 0;
/** A fresh connected account per test, so the Jira site address isn't remembered from another test. */
const account = () => ({ userId: 'ws:1', connectedAccountId: `ca_${++n}` });
const argsOf = (slug: string) => calls.find((c) => c.slug === slug)?.args;

beforeEach(() => {
  answers = {};
  failures = {};
  proxied = {};
  calls.length = 0;
  problems.length = 0;
});

afterEach(() => {
  expect(problems).toEqual([]);
});

// ─── The fixtures themselves ─────────────────────────────────────────────────

describe('the saved Composio definitions', () => {
  const source = ['composio.ts', 'plain.ts'].map((f) => readFileSync(join(import.meta.dirname, '../../src/adapters/trackers', f), 'utf8')).join('\n');
  const used = [...new Set([...source.matchAll(/'((?:LINEAR|GITHUB|JIRA|GITLAB|ASANA|CLICKUP)_[A-Z_]+)'/g)].map((m) => m[1]))];

  it('cover every tool the adapters call', () => {
    expect(used.length).toBeGreaterThan(30);
    expect(used.filter((slug) => !fixtures.has(slug))).toEqual([]);
  });

  it('flag a tool Composio deprecates', () => {
    // Linear's team list still works on real accounts; Composio points to LINEAR_LIST_LINEAR_TEAMS instead.
    expect([...fixtures.values()].filter((f) => f.isDeprecated).map((f) => f.slug)).toEqual(['LINEAR_GET_ALL_LINEAR_TEAMS']);
  });

  it('show each tracker signs in with Composio-managed OAuth, and Jira asks for the site first', () => {
    for (const kit of ['linear', 'github', 'jira', 'gitlab', 'asana', 'clickup']) expect(toolkits[kit].composioManagedAuthSchemes).toContain('OAUTH2');
    const oauthFields = (kit: string) => toolkits[kit].connectFields.find((f) => f.mode === 'OAUTH2')?.required;
    expect(oauthFields('jira')).toEqual(['subdomain']);
    for (const kit of ['gitlab', 'asana', 'clickup']) expect(oauthFields(kit)).toEqual([]);
    // Writing issues needs these; ClickUp and Asana grant everything the person can do.
    expect(toolkits.jira.oauthScopes).toContain('write:jira-work');
    expect(toolkits.gitlab.oauthScopes?.split(',')).toContain('api');
    expect(toolkits.clickup.baseUrl).toBe('https://api.clickup.com/api/v2');
  });
});

// ─── Control: Linear and GitHub, proven on real accounts ─────────────────────

describe('Linear (control)', () => {
  it('sends valid arguments and reads every answer', async () => {
    answers.LINEAR_RUN_QUERY_OR_MUTATION = (args: Record<string, unknown>) => {
      const q = String(args.query_or_mutation);
      if (q.includes('issueCreate')) return { data: { issueCreate: { success: true, issue: { id: 'iss-1', identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7' } } } };
      if (q.includes('commentCreate')) return { data: { commentCreate: { success: true } } };
      if (q.includes('team(')) return { data: { team: { issues: { nodes: [{ id: 'iss-2', identifier: 'ENG-8', url: 'https://linear.app/acme/issue/ENG-8', title: 'Export crashes', description: null }] } } } };
      if (q.includes('attachments')) return { data: { issue: { attachments: { nodes: [{ url: 'https://github.com/acme/hopper/pull/3' }, { url: 'https://example.com' }] } } } };
      if (q.includes('state {')) return { data: { issue: { id: 'iss-1', state: { type: 'completed', name: 'Done' }, labels: { nodes: [{ name: 'shipped' }] }, completedAt: '2026-11-10T09:30:00.000Z', canceledAt: null } } };
      if (q.includes('customerUpsert')) return { data: { customerUpsert: { success: true, customer: { id: 'cus-1' } } } };
      if (q.includes('customerNeedCreate')) return { data: { customerNeedCreate: { success: true } } };
      return { data: { issue: { id: 'iss-1', identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7' } } };
    };
    answers.LINEAR_GET_ALL_LINEAR_TEAMS = { items: [{ id: 'team-1', key: 'ENG', name: 'Engineering' }], page_info: { hasNextPage: false } };
    const linear = new LinearTracker(account(), 'team-1');
    expect(await linear.createIssue({ title: 'Export crashes', body: 'b' })).toEqual({ externalId: 'iss-1', identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7' });
    await linear.addComment('iss-1', 'more');
    expect(await linear.openIssues()).toEqual([{ externalId: 'iss-2', identifier: 'ENG-8', url: 'https://linear.app/acme/issue/ENG-8', title: 'Export crashes', body: '' }]);
    expect(await linear.getIssue('iss-1')).toEqual({ state: 'completed', stateName: 'Done', labels: ['shipped'], closedAt: new Date('2026-11-10T09:30:00Z') });
    expect(await linear.resolveIssueRef('https://linear.app/acme/issue/ENG-7/export')).toMatchObject({ identifier: 'ENG-7' });
    expect(await linear.attachCustomerNeed('iss-1', { customerId: '42', customerName: 'june', body: 'b', url: 'https://discord.com/x' })).toBe(true);
    expect(await linear.linkedPullRequests('iss-1')).toEqual([{ repo: 'acme/hopper', number: 3 }]);
    expect(await linear.listDestinations()).toEqual([{ id: 'team-1', name: 'Engineering' }]);
  });
});

describe('GitHub (control)', () => {
  const issue = { number: 7, html_url: 'https://github.com/acme/hopper/issues/7', title: 'Export crashes', body: 'On big reports', state: 'open', labels: [] };

  it('sends valid arguments and reads every answer', async () => {
    answers = {
      GITHUB_CREATE_AN_ISSUE: issue,
      GITHUB_CREATE_AN_ISSUE_COMMENT: { body: 'more' },
      GITHUB_LIST_REPOSITORY_ISSUES: { issues: [issue, { ...issue, number: 8, html_url: 'https://github.com/acme/hopper/pull/8', pull_request: { url: 'u', html_url: 'https://github.com/acme/hopper/pull/8', diff_url: 'd', patch_url: 'p' } }] },
      GITHUB_GET_AN_ISSUE: { ...issue, state: 'closed', state_reason: 'not_planned', closed_at: '2026-11-10T09:30:00Z', labels: [{ id: 1, url: 'u', name: 'bug', default: false, node_id: 'n' }] },
      GITHUB_LIST_TIMELINE_EVENTS_FOR_AN_ISSUE: { events: [{ event: 'referenced' }, { event: 'closed', commit_id: 'abc123', created_at: '2026-11-10T09:30:00Z' }] },
      GITHUB_GET_A_PULL_REQUEST: { number: 3, merged: true, merged_at: '2026-11-10T09:29:00Z', merge_commit_sha: 'def456' },
      GITHUB_LIST_DEPLOYMENTS: { deployments: [{ id: 11, sha: 'def456', environment: 'Production', production_environment: true, created_at: '2026-11-10T10:00:00Z' }, { id: 12, sha: 'aaa', environment: 'preview', created_at: '2026-11-10T10:00:00Z' }] },
      GITHUB_LIST_DEPLOYMENT_STATUSES: { deployment_statuses: [{ state: 'success', created_at: '2026-11-10T10:05:00Z' }] },
      GITHUB_LIST_RELEASES: { releases: [{ tag_name: 'v1.2.0', name: '', html_url: 'https://github.com/acme/hopper/releases/tag/v1.2.0', draft: false, prerelease: false, published_at: '2026-11-11T00:00:00Z', body: 'notes' }] },
      GITHUB_COMPARE_TWO_COMMITS: { status: 'ahead' },
      GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER: { repositories: [{ full_name: 'june/hopper', fork: true, has_issues: false, archived: false }, { full_name: 'june/site', fork: false, has_issues: true, archived: false }] },
      GITHUB_GET_A_REPOSITORY: { full_name: 'june/hopper', parent: { full_name: 'acme/hopper', has_issues: true, archived: false } },
      GITHUB_GET_REPOSITORY_CONTENT: (args: Record<string, unknown>) =>
        args.path === ''
          ? { content: [{ path: 'README.md', name: 'README.md', type: 'file' }, { path: 'src', name: 'src', type: 'dir' }] }
          : { content: { path: 'README.md', name: 'README.md', type: 'file', content: Buffer.from('# Hopper').toString('base64'), encoding: 'base64', html_url: 'https://github.com/acme/hopper/blob/main/README.md' } },
    };
    const gh = new GitHubTracker(account(), 'acme/hopper');
    expect(await gh.createIssue({ title: 'Export crashes', body: 'b' })).toEqual({ externalId: '7', identifier: '#7', url: issue.html_url });
    await gh.addComment('7', 'more');
    expect((await gh.openIssues()).map((i) => i.identifier)).toEqual(['#7']);
    expect(await gh.getIssue('7')).toEqual({ state: 'canceled', stateName: 'closed (not_planned)', labels: ['bug'], closedAt: new Date('2026-11-10T09:30:00Z') });
    expect(await gh.getClosingRef('7')).toMatchObject({ sha: 'abc123' });
    expect(await gh.mergeCommit(3)).toBe('def456');
    expect(await gh.productionDeploys()).toEqual([{ sha: 'def456', environment: 'Production', ok: true, at: new Date('2026-11-10T10:05:00Z') }]);
    expect(await gh.listReleases()).toMatchObject([{ tag: 'v1.2.0', name: 'v1.2.0', draft: false }]);
    expect(await gh.tagContains('v1.2.0', 'abc123')).toBe(true);
    expect(await gh.listDestinations()).toEqual([{ id: 'acme/hopper', name: 'acme/hopper' }, { id: 'june/site', name: 'june/site' }]);
    expect(await gh.listRepoDocs()).toEqual([{ path: 'README.md', url: 'https://github.com/acme/hopper/blob/main/README.md', content: '# Hopper' }]);
  });
});

// ─── Jira ────────────────────────────────────────────────────────────────────

describe('Jira', () => {
  const site = { baseUrl: 'https://acme.atlassian.net', serverTitle: 'Jira', deploymentType: 'Cloud' };
  const project = {
    id: '10000',
    key: 'HOP',
    name: 'Hopper',
    self: 'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/project/10000',
    projectTypeKey: 'software',
    // Fields the schema doesn't name arrive here, issueTypes among them (with expand=issueTypes).
    additional_properties: {
      issueTypes: [
        { id: '10001', name: 'Epic', subtask: false, hierarchyLevel: 1 },
        { id: '10002', name: 'Task', subtask: false, hierarchyLevel: 0 },
        { id: '10003', name: 'Bug', subtask: false, hierarchyLevel: 0 },
        { id: '10004', name: 'Subtask', subtask: true, hierarchyLevel: -1 },
      ],
    },
  };

  it('files a bug as Bug into the project, linked to the site', async () => {
    answers = {
      JIRA_GET_SERVER_INFO: site,
      JIRA_GET_PROJECT: project,
      JIRA_CREATE_ISSUE: { id: '10042', key: 'HOP-7', self: 'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/issue/10042', browser_url: 'https://acme.atlassian.net/browse/HOP-7' },
      JIRA_ADD_COMMENT: { id: '1', created: '2026-11-10T09:30:00.000+0000', issue_key: 'HOP-7', browser_url: 'u', comment_text: 'more', author_display_name: 'Folktender' },
    };
    const jira = new JiraTracker(account(), 'HOP');
    expect(await jira.createIssue({ title: 'Export\ncrashes', body: '**What happened**\nIt crashes', labels: ['bug'] })).toEqual({ externalId: '10042', identifier: 'HOP-7', url: 'https://acme.atlassian.net/browse/HOP-7' });
    expect(argsOf('JIRA_GET_PROJECT')).toEqual({ project_id_or_key: 'HOP', expand: 'issueTypes' });
    expect(argsOf('JIRA_CREATE_ISSUE')).toEqual({ project_key: 'HOP', summary: 'Export crashes', issue_type: 'Bug', description: '**What happened**\nIt crashes' });
    await jira.addComment('10042', 'more');
    expect(argsOf('JIRA_ADD_COMMENT')).toEqual({ issue_id_or_key: '10042', comment: 'more' });
  });

  it('reads open issues from the flattened search answer', async () => {
    const found = (key: string, summary: string, description?: string) => ({
      id: key.replace('HOP-', '100'),
      key,
      summary,
      description,
      status: { id: '1', name: 'To Do' },
      project: { id: '10000', key: 'HOP', name: 'Hopper' },
      issue_type: { id: '10003', name: 'Bug' },
      created: '2026-11-01T09:00:00.000+0000',
      updated: '2026-11-02T09:00:00.000+0000',
      browser_url: `https://acme.atlassian.net/browse/${key}`,
    });
    answers = {
      JIRA_GET_SERVER_INFO: site,
      JIRA_SEARCH_ISSUES: { total: 2, issues: [found('HOP-9', 'Export crashes', 'On **big** reports'), found('HOP-10', 'Dark mode')], jql_used: 'project = "HOP"', max_results: 100, search_method: 'jql' },
    };
    expect(await new JiraTracker(account(), 'HOP').openIssues()).toEqual([
      { externalId: '1009', identifier: 'HOP-9', url: 'https://acme.atlassian.net/browse/HOP-9', title: 'Export crashes', body: 'On **big** reports' },
      { externalId: '10010', identifier: 'HOP-10', url: 'https://acme.atlassian.net/browse/HOP-10', title: 'Dark mode', body: '' },
    ]);
    expect(argsOf('JIRA_SEARCH_ISSUES')).toMatchObject({ jql: 'project = "HOP" AND statusCategory != Done ORDER BY updated DESC', max_results: 100 });
  });

  it('reads done from the status category, and "won\'t do" as canceled', async () => {
    const issue = (status: object, resolution: object | null) => ({ id: '10042', key: 'HOP-7', fields: { summary: 's', status, resolution, resolutiondate: resolution ? '2026-11-10T09:30:00.000+0000' : null, labels: ['shipped'] } });
    const done = { id: '10001', name: 'Done', statusCategory: { id: 3, key: 'done', name: 'Done', colorName: 'green' } };
    const jira = new JiraTracker(account(), 'HOP');
    answers = { JIRA_GET_ISSUE: issue(done, { id: '10000', name: 'Done' }) };
    expect(await jira.getIssue('10042')).toEqual({ state: 'completed', stateName: 'Done', labels: ['shipped'], closedAt: new Date('2026-11-10T09:30:00Z') });
    expect(argsOf('JIRA_GET_ISSUE')).toEqual({ issue_id_or_key: '10042', fields: ['status', 'resolution', 'resolutiondate', 'statuscategorychangedate', 'labels'] });
    answers = { JIRA_GET_ISSUE: issue(done, { id: '10001', name: "Won't Do" }) };
    expect((await jira.getIssue('10042')).state).toBe('canceled');
    answers = { JIRA_GET_ISSUE: issue({ id: '3', name: 'In Progress', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } }, null) };
    expect(await jira.getIssue('10042')).toMatchObject({ state: 'open', closedAt: null });
  });

  it('resolves a pasted link and lists projects', async () => {
    answers = {
      JIRA_GET_SERVER_INFO: site,
      JIRA_GET_ISSUE: { id: '10042', key: 'HOP-7', fields: { summary: 'Export crashes' } },
      JIRA_GET_ALL_PROJECTS: { data: { values: [{ id: '10000', key: 'HOP', name: 'Hopper', self: 's', projectTypeKey: 'software' }], total: 1, isLast: true, startAt: 0, maxResults: 100 } },
    };
    const jira = new JiraTracker(account(), 'HOP');
    expect(await jira.resolveIssueRef('https://acme.atlassian.net/browse/HOP-7')).toEqual({ externalId: '10042', identifier: 'HOP-7', url: 'https://acme.atlassian.net/browse/HOP-7' });
    expect(await jira.listDestinations()).toEqual([{ id: 'HOP', name: 'Hopper (HOP)' }]);
  });

  it('passes a required custom field or permission error on, so the report waits in the Inbox', async () => {
    answers = { JIRA_GET_SERVER_INFO: site, JIRA_GET_PROJECT: project };
    // Jira's 400 for a project with a required field, as Jira's REST reference shows it.
    failures.JIRA_CREATE_ISSUE = 'Jira API error (400): {"errorMessages":[],"errors":{"customfield_10011":"Epic Name is required."}}';
    const err = await new JiraTracker(account(), 'HOP').createIssue({ title: 't', body: 'b' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(TrackerAuthError);
    expect(String(err)).toMatch(/Epic Name is required/);
    failures.JIRA_CREATE_ISSUE = 'Jira API error (403): {"errorMessages":["You do not have permission to create issues in this project."],"errors":{}}';
    await expect(new JiraTracker(account(), 'HOP').createIssue({ title: 't', body: 'b' })).rejects.toThrow(/permission to create issues/);
  });
});

// ─── GitLab ──────────────────────────────────────────────────────────────────

describe('GitLab', () => {
  const issue = { id: 900, iid: 12, project_id: 55, web_url: 'https://gitlab.com/acme/hopper/-/issues/12', title: 'Export crashes', description: 'On big reports', state: 'opened', labels: ['bug'] };

  it('files, comments, lists and resolves', async () => {
    answers = {
      GITLAB_CREATE_PROJECT_ISSUE: { ...issue, type: 'ISSUE' },
      GITLAB_CREATE_ISSUE_NOTE: { body: 'more', project_id: 55, noteable_iid: 12, noteable_type: 'Issue' },
      GITLAB_LIST_PROJECT_ISSUES: { issues: [issue], page: 1, per_page: 100 },
      GITLAB_GET_ISSUE: issue,
      GITLAB_GET_PROJECTS: [{ id: 55, name: 'hopper', path_with_namespace: 'acme/hopper', web_url: 'https://gitlab.com/acme/hopper' }],
    };
    const gitlab = new GitLabTracker(account(), '55', 'acme/hopper');
    expect(await gitlab.createIssue({ title: 'Export\ncrashes', body: 'b' })).toEqual({ externalId: '55#12', identifier: '#12', url: issue.web_url });
    expect(argsOf('GITLAB_CREATE_PROJECT_ISSUE')).toEqual({ id: '55', title: 'Export crashes', description: 'b' });
    await gitlab.addComment('55#12', 'more');
    expect(argsOf('GITLAB_CREATE_ISSUE_NOTE')).toEqual({ id: '55', issue_iid: 12, body: 'more' });
    expect(await gitlab.openIssues()).toEqual([{ externalId: '55#12', identifier: '#12', url: issue.web_url, title: 'Export crashes', body: 'On big reports' }]);
    expect(argsOf('GITLAB_LIST_PROJECT_ISSUES')).toEqual({ id: '55', state: 'opened', order_by: 'updated_at', per_page: 100 });
    expect(await gitlab.resolveIssueRef('https://gitlab.com/acme/hopper/-/issues/12')).toMatchObject({ externalId: '55#12' });
    expect(await gitlab.listDestinations()).toEqual([{ id: '55', name: 'acme/hopper' }]);
  });

  it('reads closed as done, and moved or duplicate as canceled', async () => {
    const gitlab = new GitLabTracker(account(), '55', 'acme/hopper');
    answers = { GITLAB_GET_ISSUE: { ...issue, state: 'closed', closed_at: '2026-11-10T09:30:00.000Z' } };
    expect(await gitlab.getIssue('55#12')).toEqual({ state: 'completed', stateName: 'closed', labels: ['bug'], closedAt: new Date('2026-11-10T09:30:00Z') });
    answers = { GITLAB_GET_ISSUE: { ...issue, state: 'closed', closed_at: '2026-11-10T09:30:00.000Z', moved_to_id: 901 } };
    expect(await gitlab.getIssue('55#12')).toMatchObject({ state: 'canceled', stateName: 'closed (moved)' });
    answers = { GITLAB_GET_ISSUE: { ...issue, state: 'closed', closed_at: '2026-11-10T09:30:00.000Z', _links: { self: 's', notes: 'n', project: 'p', award_emoji: 'a', closed_as_duplicate_of: 'https://gitlab.com/api/v4/projects/55/issues/3' } } };
    expect(await gitlab.getIssue('55#12')).toMatchObject({ state: 'canceled', stateName: 'closed (duplicate)' });
    answers = { GITLAB_GET_ISSUE: issue };
    expect(await gitlab.getIssue('55#12')).toMatchObject({ state: 'open', closedAt: null });
  });
});

// ─── Asana ───────────────────────────────────────────────────────────────────

describe('Asana', () => {
  const gid = '1209000000000001';

  it('files into the project and reads completed', async () => {
    answers = {
      ASANA_CREATE_A_TASK: { data: { data: { gid, resource_type: 'task', name: 'Export crashes', permalink_url: `https://app.asana.com/1/1/project/2/task/${gid}` } } },
      ASANA_CREATE_TASK_COMMENT: { gid: '5', text: 'more', created_at: '2026-11-10T09:30:00.000Z', resource_type: 'story' },
      ASANA_GET_A_TASK: { data: { data: { gid, completed: true, completed_at: '2026-11-10T09:30:00.000Z', tags: [{ gid: '7', name: 'shipped' }] } } },
    };
    const asana = new AsanaTracker(account(), '2');
    expect(await asana.createIssue({ title: 'Export crashes', body: '**What happened**' })).toEqual({ externalId: gid, identifier: 'Asana task', url: `https://app.asana.com/1/1/project/2/task/${gid}` });
    expect(argsOf('ASANA_CREATE_A_TASK')).toEqual({ data: { name: 'Export crashes', notes: 'What happened', projects: ['2'] }, opt_fields: ['permalink_url'] });
    await asana.addComment(gid, '**+1**');
    expect(argsOf('ASANA_CREATE_TASK_COMMENT')).toEqual({ task_id: gid, text: '+1' });
    expect(await asana.getIssue(gid)).toEqual({ state: 'completed', stateName: 'Completed', labels: ['shipped'], closedAt: new Date('2026-11-10T09:30:00Z') });
  });

  it('lists open tasks with only the fields the schema promises, and links to them anyway', async () => {
    // Composio's schema for this tool names only gid, name and type: the link and notes asked for may not come back.
    answers = { ASANA_GET_TASKS_FROM_A_PROJECT: { data: [{ gid, name: 'Export crashes', resource_type: 'task' }] } };
    expect(await new AsanaTracker(account(), '2').openIssues()).toEqual([{ externalId: gid, identifier: 'Asana task', url: `https://app.asana.com/0/2/${gid}`, title: 'Export crashes', body: '' }]);
    expect(argsOf('ASANA_GET_TASKS_FROM_A_PROJECT')).toEqual({ project_gid: '2', completed_since: 'now', limit: 100, opt_fields: ['name', 'notes', 'permalink_url'] });
  });

  it('resolves a link and lists projects by workspace', async () => {
    answers = {
      ASANA_GET_A_TASK: { data: { data: { gid, name: 'Export crashes', permalink_url: `https://app.asana.com/1/1/project/2/task/${gid}` } } },
      ASANA_GET_MULTIPLE_WORKSPACES: { data: [{ gid: '1', name: 'Acme', resource_type: 'workspace' }] },
      ASANA_GET_MULTIPLE_PROJECTS: { data: [{ gid: '2', name: 'Bugs', resource_type: 'project' }] },
    };
    const asana = new AsanaTracker(account(), '2');
    expect(await asana.resolveIssueRef(`https://app.asana.com/0/2/${gid}/f`)).toMatchObject({ externalId: gid });
    expect(await asana.listDestinations()).toEqual([{ id: '2', name: 'Bugs' }]);
  });
});

// ─── ClickUp ─────────────────────────────────────────────────────────────────

describe('ClickUp', () => {
  const getTask = fixtures.get('CLICKUP_GET_TASK')!.outputParameters;
  /** A task as ClickUp's API returns it; Composio's model of the same object checks its shape. */
  const task = (given: Record<string, unknown>) => {
    const t = fill(getTask.properties.data, given, getTask);
    problems.push(...validate(getTask.properties.data, t, getTask).map((p) => `ClickUp task sample ${p}`));
    return t;
  };
  const open = { id: '86c0abc12', custom_id: null, name: 'Export crashes', text_content: 'On big reports', url: 'https://app.clickup.com/t/86c0abc12', status: { id: 'p1', status: 'to do', type: 'open', color: '#d3d3d3', orderindex: 0 }, date_created: '1794303000000', date_updated: '1794303000000', archived: false };

  it('files with Markdown and a plain-text description, and comments without assigning anyone', async () => {
    proxied = { 'POST /list/901/task': { status: 200, data: task(open) }, 'POST /task/86c0abc12/comment': { status: 200, data: { id: '458', hist_id: '26508', date: 1568036964079 } } };
    const clickup = new ClickUpTracker(account(), '901');
    expect(await clickup.createIssue({ title: 'Export crashes', body: '**What happened**\n[Discord](https://discord.com/x)' })).toEqual({ externalId: '86c0abc12', identifier: '#86c0abc12', url: open.url });
    expect(argsOf('POST /list/901/task')).toEqual({ name: 'Export crashes', markdown_content: '**What happened**\n[Discord](https://discord.com/x)', description: 'What happened\nDiscord (https://discord.com/x)' });
    await clickup.addComment('86c0abc12', 'more');
    expect(argsOf('POST /task/86c0abc12/comment')).toEqual({ comment_text: 'more', notify_all: false });
  });

  it('reads done and closed status types, unfinished tasks, links and lists', async () => {
    const done = { ...open, id: '86c0abc13', custom_id: 'DEV-4', status: { id: 'p3', status: 'shipped', type: 'done' }, date_done: '1794303000000' };
    answers = {
      CLICKUP_GET_TASK: (args: Record<string, unknown>) => (args.custom_task_ids ? done : args.task_id === done.id ? done : { ...open, status: { id: 'p4', status: 'cancelled', type: 'closed' }, date_closed: '1794303000000' }),
      CLICKUP_GET_TASKS: { tasks: [{ ...open, status: { status: 'to do', type: 'open', color: '#d3d3d3' }, list: { id: '901' }, space: { id: '10' }, creator: { id: '1', username: 'june' }, team_id: '1' }, { ...done, status: { status: 'shipped', type: 'done', color: '#6bc950' }, list: { id: '901' }, space: { id: '10' }, creator: { id: '1', username: 'june' }, team_id: '1' }], last_page: true },
      CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES: { teams: [{ id: '1', name: 'Acme', color: '#000', members: [{ user: { id: '1', username: 'june' } }] }] },
      CLICKUP_GET_SPACES: { spaces: [{ id: '10', name: 'Product', private: false, archived: false, multiple_assignees: true }] },
      CLICKUP_GET_FOLDERLESS_LISTS: { lists: [{ id: '901', name: 'Bugs', archived: false, orderindex: 0 }] },
      CLICKUP_GET_FOLDERS: { folders: [{ id: '50', name: 'Roadmap', lists: [{ id: '902', name: 'Requests' }], hidden: false, archived: false, task_count: '3' }] },
    };
    const clickup = new ClickUpTracker(account(), '901');
    expect(await clickup.getIssue(done.id)).toEqual({ state: 'completed', stateName: 'shipped', labels: [], closedAt: new Date(1794303000000) });
    expect(await clickup.getIssue(open.id)).toMatchObject({ state: 'canceled', stateName: 'cancelled' });
    expect(await clickup.openIssues()).toEqual([{ externalId: open.id, identifier: '#86c0abc12', url: open.url, title: 'Export crashes', body: 'On big reports' }]);
    expect(argsOf('CLICKUP_GET_TASKS')).toEqual({ list_id: '901', order_by: 'updated', page: 0 });
    expect(await clickup.resolveIssueRef('DEV-4')).toMatchObject({ externalId: done.id, identifier: 'DEV-4' });
    expect(calls.findLast((c) => c.slug === 'CLICKUP_GET_TASK')?.args).toEqual({ task_id: 'DEV-4', custom_task_ids: true, team_id: 1 });
    expect(await clickup.listDestinations()).toEqual([{ id: '901', name: 'Product / Bugs' }, { id: '902', name: 'Product / Roadmap / Requests' }]);
  });

  it("passes ClickUp's errors on, and a rejected token as a sign-in problem", async () => {
    const clickup = new ClickUpTracker(account(), '901');
    proxied = { 'POST /list/901/task': { status: 400, data: { err: 'Task name invalid', ECODE: 'INPUT_005' } } };
    await expect(clickup.createIssue({ title: 'x', body: 'b' })).rejects.toThrow(/400.*INPUT_005/);
    proxied = { 'POST /list/901/task': { status: 401, data: { err: 'Oauth token not found', ECODE: 'OAUTH_019' } } };
    await expect(clickup.createIssue({ title: 'x', body: 'b' })).rejects.toBeInstanceOf(TrackerAuthError);
  });
});
