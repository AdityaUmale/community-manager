import type { ClosingRef, Deploy, IssueTracker, OpenIssue, PullRequestRef, RepoDoc, TrackerIssueRef, TrackerIssueState, TrackerProvider, TrackerRelease } from '../../ports';
import { execute, find, findArray, request, type ComposioAccount } from './composio';

/**
 * Jira, GitLab, Asana and ClickUp through Composio: trackers the bot files into and reads "done" from.
 * None of them tells the bot about deploys or releases, so a done issue goes to the GitHub
 * connection's check when there is one and otherwise to the "is it live?" card (core/shipping.ts).
 * Tool slugs and argument names are in docs/composio-capabilities.md.
 */
abstract class PlainTracker implements IssueTracker {
  abstract provider: TrackerProvider;
  abstract createIssue(input: { title: string; body: string; labels?: string[] }): Promise<TrackerIssueRef>;
  abstract addComment(externalId: string, body: string): Promise<void>;
  abstract getIssue(externalId: string): Promise<TrackerIssueState>;
  abstract openIssues(): Promise<OpenIssue[]>;
  abstract resolveIssueRef(ref: string): Promise<TrackerIssueRef | null>;
  abstract listDestinations(): Promise<{ id: string; name: string }[]>;

  async attachCustomerNeed(): Promise<boolean> {
    return false;
  }
  async getClosingRef(): Promise<ClosingRef | null> {
    return null;
  }
  async linkedPullRequests(): Promise<PullRequestRef[]> {
    return [];
  }
  async mergeCommit(): Promise<string | null> {
    return null;
  }
  async productionDeploys(): Promise<Deploy[]> {
    return [];
  }
  async listReleases(): Promise<TrackerRelease[]> {
    return [];
  }
  async tagContains(): Promise<boolean> {
    return false;
  }
  async listRepoDocs(): Promise<RepoDoc[]> {
    return [];
  }
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

// ─── Jira ───────────────────────────────────────────────────────

interface JiraFields {
  summary?: string;
  description?: unknown;
  status?: { name?: string; statusCategory?: { key?: string } };
  resolution?: { name?: string } | null;
  resolutiondate?: string | null;
  statuscategorychangedate?: string | null;
  labels?: string[];
}

interface JiraIssueType {
  name: string;
  subtask?: boolean;
  hierarchyLevel?: number;
}

/** The text of a Jira description, which arrives as an Atlassian Document Format tree (or already as text). */
export function adfText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (typeof n.text === 'string') return n.text;
  const inner = (Array.isArray(n.content) ? n.content : []).map(adfText).join('');
  return n.type && ['paragraph', 'heading', 'codeBlock', 'blockquote', 'listItem'].includes(n.type) && !inner.endsWith('\n') ? `${inner}\n` : inner;
}

/** A finished state that means "not doing this", by its name. */
const NOT_DONE = /won['’]?t|declin|duplicate|reproduce|not a bug|invalid|cancel|reject|abandon|obsolete/i;

/** Done in Jira covers "Won't do" and "Duplicate" too; those count as canceled, so nobody is told a fix is live. */
export function jiraState(fields: Pick<JiraFields, 'status' | 'resolution'>): TrackerIssueState['state'] {
  if (fields.status?.statusCategory?.key !== 'done') return 'open';
  return NOT_DONE.test(`${fields.resolution?.name ?? ''} ${fields.status?.name ?? ''}`) ? 'canceled' : 'completed';
}

/** The issue type a report is filed as: Bug for a bug when the project has it, else the plainest ordinary type. */
export function jiraIssueType(types: JiraIssueType[], kind: 'bug' | 'request'): string {
  const ordinary = types.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const wanted = kind === 'bug' ? ['bug', 'task', 'story'] : ['feature', 'new feature', 'improvement', 'task', 'story'];
  for (const name of wanted) {
    const hit = ordinary.find((t) => t.name.toLowerCase() === name);
    if (hit) return hit.name;
  }
  return ordinary[0]?.name ?? 'Task';
}

/** Each connected account's site address. A tracker object lives for one call, so the address is kept here. */
const jiraSites = new Map<string, string>();

/** Jira writes offsets as +0000, which not every date parser takes. */
const jiraDate = (s?: string | null) => (s ? new Date(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : null);

/**
 * The issue key in a pasted link or text. In a link it's read from where Jira puts it (/browse/HOP-12,
 * ?selectedIssue=HOP-12), never from the host: "acme-2.atlassian.net" looks like a key too.
 */
export function jiraKey(ref: string): string | null {
  const KEY = '[A-Za-z][A-Za-z0-9_]*-\\d+';
  const inLink = ref.match(new RegExp(`(?:/browse/|/issues/|[?&]selectedIssue=)(${KEY})\\b`));
  const found = inLink ?? (/^\s*https?:/i.test(ref) ? null : ref.match(new RegExp(`\\b(${KEY})\\b`)));
  return found ? found[1].toUpperCase() : null;
}

export class JiraTracker extends PlainTracker {
  provider = 'jira' as const;

  constructor(private account: ComposioAccount, private projectKey: string) {
    super();
  }

  /** The site's web address (https://acme.atlassian.net): issue links aren't in the API's answers. */
  private async siteUrl(): Promise<string> {
    const known = jiraSites.get(this.account.connectedAccountId);
    if (known) return known;
    const info = find<{ baseUrl: string }>(await execute('JIRA_GET_SERVER_INFO', this.account, {}), (v) => typeof v.baseUrl === 'string');
    if (!info) throw new Error('Jira returned no site address');
    const site = info.baseUrl.replace(/\/+$/, '');
    jiraSites.set(this.account.connectedAccountId, site);
    return site;
  }

  private ref(site: string, issue: { id: string; key: string }): TrackerIssueRef {
    return { externalId: issue.id, identifier: issue.key, url: `${site}/browse/${issue.key}` };
  }

  async createIssue(input: { title: string; body: string; labels?: string[] }): Promise<TrackerIssueRef> {
    // Both reads come first, so nothing is filed when the link to it couldn't be built.
    const site = await this.siteUrl();
    const project = await execute('JIRA_GET_PROJECT', this.account, { project_id_or_key: this.projectKey, expand: 'issueTypes' });
    const types = findArray<JiraIssueType>(project, (v) => typeof v.name === 'string' && 'subtask' in v);
    const data = await execute('JIRA_CREATE_ISSUE', this.account, {
      project_key: this.projectKey,
      summary: oneLine(input.title).slice(0, 250),
      issue_type: jiraIssueType(types, input.labels?.includes('bug') ? 'bug' : 'request'),
      description: input.body,
    });
    const issue = find<{ id: string; key: string }>(data, (v) => typeof v.key === 'string' && typeof v.id === 'string');
    if (!issue) throw new Error('Jira returned no issue');
    return this.ref(site, issue);
  }

  async addComment(externalId: string, body: string): Promise<void> {
    await execute('JIRA_ADD_COMMENT', this.account, { issue_id_or_key: externalId, comment: body });
  }

  /**
   * Composio's search answers with flattened issues (`summary`, and `description` as Markdown) instead of
   * Jira's `fields`. It requires status, project, type and dates on each issue, so those are asked for too.
   */
  async openIssues(): Promise<OpenIssue[]> {
    const site = await this.siteUrl();
    const data = await execute('JIRA_SEARCH_ISSUES', this.account, {
      jql: `project = "${this.projectKey.replace(/"/g, '')}" AND statusCategory != Done ORDER BY updated DESC`,
      fields: ['summary', 'description', 'status', 'project', 'issuetype', 'created', 'updated'],
      max_results: 100,
    });
    type Found = { id: string; key: string; summary?: string; description?: unknown; fields?: JiraFields };
    return findArray<Found>(data, (v) => typeof v.key === 'string' && typeof v.id === 'string').map((i) => ({
      ...this.ref(site, i),
      title: i.summary ?? i.fields?.summary ?? '',
      body: adfText(i.description ?? i.fields?.description).trim(),
    }));
  }

  async getIssue(externalId: string): Promise<TrackerIssueState> {
    const data = await execute('JIRA_GET_ISSUE', this.account, { issue_id_or_key: externalId, fields: ['status', 'resolution', 'resolutiondate', 'statuscategorychangedate', 'labels'] });
    const fields = find<JiraFields>(data, (v) => typeof v.status === 'object' && v.status !== null);
    if (!fields) throw new Error('Jira issue not found');
    const state = jiraState(fields);
    return {
      state,
      stateName: fields.status?.name ?? state,
      labels: fields.labels ?? [],
      closedAt: state === 'open' ? null : (jiraDate(fields.resolutiondate) ?? jiraDate(fields.statuscategorychangedate)),
    };
  }

  async resolveIssueRef(ref: string): Promise<TrackerIssueRef | null> {
    const key = jiraKey(ref);
    if (!key) return null;
    try {
      const data = await execute('JIRA_GET_ISSUE', this.account, { issue_id_or_key: key, fields: ['summary'] });
      const issue = find<{ id: string; key: string }>(data, (v) => typeof v.key === 'string' && typeof v.id === 'string');
      return issue ? this.ref(await this.siteUrl(), issue) : null;
    } catch {
      return null;
    }
  }

  async listDestinations(): Promise<{ id: string; name: string }[]> {
    const data = await execute('JIRA_GET_ALL_PROJECTS', this.account, { maxResults: 100, orderBy: 'name' });
    return findArray<{ key: string; name: string }>(data, (v) => typeof v.key === 'string' && typeof v.name === 'string').map((p) => ({ id: p.key, name: `${p.name} (${p.key})` }));
  }
}

// ─── GitLab ─────────────────────────────────────────────────────

interface GlIssue {
  iid: number;
  project_id?: number;
  web_url: string;
  title?: string;
  description?: string | null;
  state: string;
  closed_at?: string | null;
  labels?: (string | { name: string })[];
  moved_to_id?: number | null;
  _links?: { closed_as_duplicate_of?: string | null };
}

/** Closed is done, except an issue moved to another project or closed as a duplicate: nothing shipped there. */
export function gitLabState(issue: Pick<GlIssue, 'state' | 'moved_to_id' | '_links'>): TrackerIssueState['state'] {
  if (issue.state !== 'closed') return 'open';
  return issue.moved_to_id || issue._links?.closed_as_duplicate_of ? 'canceled' : 'completed';
}

/**
 * GitLab.com issues. An issue is remembered as `<project id>#<iid>`, so it's still found after
 * the team points new issues at another project.
 */
export class GitLabTracker extends PlainTracker {
  provider = 'gitlab' as const;

  constructor(private account: ComposioAccount, private projectId: string, private projectPath = '') {
    super();
  }

  private ref(issue: GlIssue): TrackerIssueRef {
    return { externalId: `${issue.project_id ?? this.projectId}#${issue.iid}`, identifier: `#${issue.iid}`, url: issue.web_url };
  }

  private parts(externalId: string): { id: string; issue_iid: number } {
    const [project, iid] = externalId.split('#');
    return { id: project, issue_iid: Number(iid) };
  }

  async createIssue(input: { title: string; body: string }): Promise<TrackerIssueRef> {
    const data = await execute('GITLAB_CREATE_PROJECT_ISSUE', this.account, { id: this.projectId, title: oneLine(input.title), description: input.body });
    const issue = find<GlIssue>(data, (v) => typeof v.iid === 'number' && typeof v.web_url === 'string');
    if (!issue) throw new Error('GitLab returned no issue');
    return this.ref(issue);
  }

  async addComment(externalId: string, body: string): Promise<void> {
    await execute('GITLAB_CREATE_ISSUE_NOTE', this.account, { ...this.parts(externalId), body });
  }

  async openIssues(): Promise<OpenIssue[]> {
    const data = await execute('GITLAB_LIST_PROJECT_ISSUES', this.account, { id: this.projectId, state: 'opened', order_by: 'updated_at', per_page: 100 });
    return findArray<GlIssue>(data, (v) => typeof v.iid === 'number' && typeof v.web_url === 'string').map((i) => ({ ...this.ref(i), title: i.title ?? '', body: i.description ?? '' }));
  }

  async getIssue(externalId: string): Promise<TrackerIssueState> {
    const data = await execute('GITLAB_GET_ISSUE', this.account, this.parts(externalId));
    const issue = find<GlIssue>(data, (v) => typeof v.iid === 'number' && typeof v.state === 'string');
    if (!issue) throw new Error('GitLab issue not found');
    const state = gitLabState(issue);
    let stateName = issue.state;
    if (state === 'canceled') stateName = issue.moved_to_id ? 'closed (moved)' : 'closed (duplicate)';
    return {
      state,
      stateName,
      labels: (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)),
      closedAt: state !== 'open' && issue.closed_at ? new Date(issue.closed_at) : null,
    };
  }

  async resolveIssueRef(ref: string): Promise<TrackerIssueRef | null> {
    // A URL names its own project; one for another project must not resolve to the same number here.
    const url = ref.match(/gitlab\.com\/(.+?)\/-\/(?:issues|work_items)\/(\d+)/i);
    if (url && this.projectPath && url[1].toLowerCase() !== this.projectPath.toLowerCase()) return null;
    const n = url?.[2] ?? ref.match(/#(\d+)\s*$/)?.[1] ?? ref.match(/^\s*(\d+)\s*$/)?.[1];
    if (!n) return null;
    try {
      const data = await execute('GITLAB_GET_ISSUE', this.account, { id: this.projectId, issue_iid: Number(n) });
      const issue = find<GlIssue>(data, (v) => typeof v.iid === 'number' && typeof v.web_url === 'string');
      return issue ? this.ref(issue) : null;
    } catch {
      return null;
    }
  }

  async listDestinations(): Promise<{ id: string; name: string }[]> {
    const data = await execute('GITLAB_GET_PROJECTS', this.account, { membership: true, with_issues_enabled: true, archived: false, order_by: 'last_activity_at', per_page: 100, simple: true });
    return findArray<{ id: number; path_with_namespace: string }>(data, (v) => typeof v.id === 'number' && typeof v.path_with_namespace === 'string').map((p) => ({ id: String(p.id), name: p.path_with_namespace }));
  }
}

// ─── Asana ──────────────────────────────────────────────────────

interface AsanaTask {
  gid: string;
  name?: string;
  notes?: string | null;
  permalink_url?: string;
  completed?: boolean;
  completed_at?: string | null;
  tags?: { name?: string }[];
}

/** Asana shows task notes and comments as plain text: links become "label (url)" and the Markdown marks go. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/^```\n?/gm, '')
    .replace(/^---$/gm, '')
    .replace(/^_(.+)_$/gm, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Asana tasks have no short number, so cards call one "Asana task" and link to it. */
const ASANA_IDENTIFIER = 'Asana task';

export class AsanaTracker extends PlainTracker {
  provider = 'asana' as const;

  constructor(private account: ComposioAccount, private projectGid: string) {
    super();
  }

  private ref(task: AsanaTask): TrackerIssueRef {
    return { externalId: task.gid, identifier: ASANA_IDENTIFIER, url: task.permalink_url ?? `https://app.asana.com/0/${this.projectGid || 0}/${task.gid}` };
  }

  async createIssue(input: { title: string; body: string }): Promise<TrackerIssueRef> {
    const data = await execute('ASANA_CREATE_A_TASK', this.account, { data: { name: oneLine(input.title), notes: plainText(input.body), projects: [this.projectGid] }, opt_fields: ['permalink_url'] });
    const task = find<AsanaTask>(data, (v) => typeof v.gid === 'string' && (v.resource_type === 'task' || typeof v.permalink_url === 'string'));
    if (!task) throw new Error('Asana returned no task');
    return this.ref(task);
  }

  async addComment(externalId: string, body: string): Promise<void> {
    await execute('ASANA_CREATE_TASK_COMMENT', this.account, { task_id: externalId, text: plainText(body) });
  }

  async openIssues(): Promise<OpenIssue[]> {
    const data = await execute('ASANA_GET_TASKS_FROM_A_PROJECT', this.account, { project_gid: this.projectGid, completed_since: 'now', limit: 100, opt_fields: ['name', 'notes', 'permalink_url'] });
    return findArray<AsanaTask>(data, (v) => typeof v.gid === 'string' && typeof v.name === 'string').map((t) => ({ ...this.ref(t), title: t.name ?? '', body: t.notes ?? '' }));
  }

  async getIssue(externalId: string): Promise<TrackerIssueState> {
    const data = await execute('ASANA_GET_A_TASK', this.account, { task_gid: externalId, opt_fields: ['completed', 'completed_at', 'tags.name'] });
    const task = find<AsanaTask>(data, (v) => typeof v.completed === 'boolean');
    if (!task) throw new Error('Asana task not found');
    return {
      state: task.completed ? 'completed' : 'open',
      stateName: task.completed ? 'Completed' : 'Incomplete',
      labels: (task.tags ?? []).flatMap((t) => (t.name ? [t.name] : [])),
      closedAt: task.completed && task.completed_at ? new Date(task.completed_at) : null,
    };
  }

  async resolveIssueRef(ref: string): Promise<TrackerIssueRef | null> {
    // New links end in /task/<id>; older ones in /<project>/<task> with an optional /f.
    const gid = ref.match(/\/task\/(\d+)/)?.[1] ?? ref.match(/app\.asana\.com\/[^?#]*?\/(\d{6,})(?:\/f)?\/?(?:[?#].*)?$/)?.[1] ?? ref.match(/^\s*(\d{6,})\s*$/)?.[1];
    if (!gid) return null;
    try {
      const data = await execute('ASANA_GET_A_TASK', this.account, { task_gid: gid, opt_fields: ['name', 'permalink_url'] });
      const task = find<AsanaTask>(data, (v) => v.gid === gid);
      return task ? this.ref(task) : null;
    } catch {
      return null;
    }
  }

  /** Projects in up to five workspaces; with several workspaces each project carries its workspace's name. */
  async listDestinations(): Promise<{ id: string; name: string }[]> {
    const named = (v: Record<string, unknown>) => typeof v.gid === 'string' && typeof v.name === 'string';
    const workspaces = findArray<{ gid: string; name: string }>(await execute('ASANA_GET_MULTIPLE_WORKSPACES', this.account, { limit: 100 }), named).slice(0, 5);
    const out: { id: string; name: string }[] = [];
    for (const ws of workspaces) {
      const projects = findArray<{ gid: string; name: string }>(await execute('ASANA_GET_MULTIPLE_PROJECTS', this.account, { workspace: ws.gid, archived: false, limit: 100 }), named);
      out.push(...projects.map((p) => ({ id: p.gid, name: workspaces.length > 1 ? `${ws.name} / ${p.name}` : p.name })));
    }
    return out;
  }
}

// ─── ClickUp ────────────────────────────────────────────────────

interface ClickUpTask {
  id: string;
  custom_id?: string | null;
  name?: string;
  url?: string;
  text_content?: string | null;
  description?: string | null;
  status?: { status?: string; type?: string };
  date_done?: string | null;
  date_closed?: string | null;
  tags?: { name?: string }[];
}

const CLICKUP_API = 'https://api.clickup.com/api/v2';

/** A list's statuses are the team's own; their type says which are finished ("done" and "closed"). */
export function clickUpState(status: ClickUpTask['status']): TrackerIssueState['state'] {
  if (status?.type !== 'done' && status?.type !== 'closed') return 'open';
  return NOT_DONE.test(status.status ?? '') ? 'canceled' : 'completed';
}

/** ClickUp writes times as milliseconds in a string. */
const clickUpDate = (ms?: string | null) => (ms && Number.isFinite(Number(ms)) ? new Date(Number(ms)) : null);

const isTask = (v: Record<string, unknown>) => typeof v.id === 'string' && typeof v.name === 'string' && typeof v.status === 'object' && v.status !== null;

/**
 * ClickUp tasks in one list. Writes go to ClickUp's own API: Composio's create tool has no
 * Markdown description, and its comment tool assigns every comment to a user.
 */
export class ClickUpTracker extends PlainTracker {
  provider = 'clickup' as const;

  constructor(private account: ComposioAccount, private listId: string) {
    super();
  }

  private ref(task: ClickUpTask): TrackerIssueRef {
    return { externalId: task.id, identifier: task.custom_id || `#${task.id}`, url: task.url ?? `https://app.clickup.com/t/${task.id}` };
  }

  /**
   * ClickUp's reference names the Markdown field `markdown_content` and says it wins over `description`, but
   * its examples use `markdown_description`; the plain-text `description` keeps the report readable either way.
   */
  async createIssue(input: { title: string; body: string }): Promise<TrackerIssueRef> {
    const data = await request(this.account, 'POST', `${CLICKUP_API}/list/${encodeURIComponent(this.listId)}/task`, { name: oneLine(input.title), markdown_content: input.body, description: plainText(input.body) });
    const task = find<ClickUpTask>(data, (v) => typeof v.id === 'string' && typeof v.name === 'string');
    if (!task) throw new Error('ClickUp returned no task');
    return this.ref(task);
  }

  async addComment(externalId: string, body: string): Promise<void> {
    await request(this.account, 'POST', `${CLICKUP_API}/task/${encodeURIComponent(externalId)}/comment`, { comment_text: plainText(body), notify_all: false });
  }

  /** The list's first 100 unfinished tasks, most recently updated first. */
  async openIssues(): Promise<OpenIssue[]> {
    const data = await execute('CLICKUP_GET_TASKS', this.account, { list_id: this.listId, order_by: 'updated', page: 0 });
    return findArray<ClickUpTask>(data, isTask)
      .filter((t) => clickUpState(t.status) === 'open')
      .map((t) => ({ ...this.ref(t), title: t.name ?? '', body: t.text_content ?? t.description ?? '' }));
  }

  async getIssue(externalId: string): Promise<TrackerIssueState> {
    const task = find<ClickUpTask>(await execute('CLICKUP_GET_TASK', this.account, { task_id: externalId }), isTask);
    if (!task) throw new Error('ClickUp task not found');
    const state = clickUpState(task.status);
    return {
      state,
      stateName: task.status?.status ?? state,
      labels: (task.tags ?? []).flatMap((t) => (t.name ? [t.name] : [])),
      closedAt: state === 'open' ? null : (clickUpDate(task.date_done) ?? clickUpDate(task.date_closed)),
    };
  }

  /** A task link (app.clickup.com/t/86c0abc12), its id with or without the "#", or a custom id (DEV-12), which is tried in each workspace. */
  async resolveIssueRef(ref: string): Promise<TrackerIssueRef | null> {
    const custom = ref.match(/clickup\.com\/t\/\d+\/([A-Za-z][A-Za-z0-9]*-\d+)/)?.[1] ?? ref.match(/^\s*([A-Za-z][A-Za-z0-9]*-\d+)\s*$/)?.[1];
    // A plain id always has a digit in it, so an ordinary word isn't looked up.
    const id = ref.match(/clickup\.com\/t\/([a-z0-9]+)(?:[/?#]|$)/i)?.[1] ?? ref.match(/^\s*#?((?=[a-z]*\d)[a-z0-9]{5,12})\s*$/i)?.[1];
    try {
      if (custom) {
        const workspaces = findArray<{ id: string }>(await execute('CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES', this.account, {}), (v) => typeof v.id === 'string' && typeof v.name === 'string').slice(0, 3);
        for (const ws of workspaces) {
          const data = await execute('CLICKUP_GET_TASK', this.account, { task_id: custom.toUpperCase(), custom_task_ids: true, team_id: Number(ws.id) }).catch(() => null);
          const task = find<ClickUpTask>(data, isTask);
          if (task) return this.ref(task);
        }
        return null;
      }
      if (!id) return null;
      const task = find<ClickUpTask>(await execute('CLICKUP_GET_TASK', this.account, { task_id: id }), isTask);
      return task ? this.ref(task) : null;
    } catch {
      return null;
    }
  }

  /**
   * Every list, named by where it sits ("Space / Folder / List"), from up to 3 workspaces and
   * 15 spaces each. With several workspaces each name starts with its workspace.
   */
  async listDestinations(): Promise<{ id: string; name: string }[]> {
    type Named = { id: string; name: string };
    const named = (v: Record<string, unknown>) => typeof v.id === 'string' && typeof v.name === 'string';
    const workspaces = findArray<Named>(await execute('CLICKUP_GET_AUTHORIZED_TEAMS_WORKSPACES', this.account, {}), named).slice(0, 3);
    const out: Named[] = [];
    for (const ws of workspaces) {
      const spaces = findArray<Named>(await execute('CLICKUP_GET_SPACES', this.account, { team_id: ws.id, archived: false }), named).slice(0, 15);
      const perSpace = await Promise.all(
        spaces.map(async (space) => {
          const [loose, folders] = await Promise.all([
            execute('CLICKUP_GET_FOLDERLESS_LISTS', this.account, { space_id: space.id, archived: false }),
            execute('CLICKUP_GET_FOLDERS', this.account, { space_id: space.id, archived: false }),
          ]);
          const prefix = workspaces.length > 1 ? `${ws.name} / ${space.name}` : space.name;
          return [
            ...findArray<Named>(loose, named).map((l) => ({ id: l.id, name: `${prefix} / ${l.name}` })),
            ...findArray<Named & { lists?: Named[] }>(folders, (v) => named(v) && Array.isArray(v.lists)).flatMap((f) => (f.lists ?? []).map((l) => ({ id: l.id, name: `${prefix} / ${f.name} / ${l.name}` }))),
          ];
        }),
      );
      out.push(...perSpace.flat());
    }
    return out;
  }
}
