import { Composio } from '@composio/core';
import { env, requireEnv } from '../../config/env';
import { logger } from '../../config/logger';
import type { ClosingRef, Deploy, IssueTracker, PullRequestRef, OpenIssue, RepoDoc, TrackerConnectionLike, TrackerFactory, TrackerIssueRef, TrackerIssueState, TrackerProvider, TrackerRelease } from '../../ports';
import { AsanaTracker, ClickUpTracker, GitLabTracker, JiraTracker } from './plain';

/**
 * Linear and GitHub through Composio (Jira, GitLab, Asana and ClickUp are in plain.ts), lifted in shape from Graspnote's
 * connectors/composio.ts: Composio holds the OAuth tokens; we store only the
 * connected-account id. Tool slugs and argument names were verified with
 * scripts/composio-capabilities.ts (see docs/composio-capabilities.md).
 */

let client: Composio | null = null;
function composio(): Composio {
  client ??= new Composio({ apiKey: requireEnv('COMPOSIO_API_KEY') });
  return client;
}

export class TrackerAuthError extends Error {}

function isAuthFailure(message: string): boolean {
  return /\b(401|403|unauthori[sz]ed|expired|revoked|invalid[_ ]grant|not connected|connected account)\b/i.test(message);
}

/** The Composio user a workspace's accounts are linked under. Composio requires it on every tool call. */
export function composioUserId(workspaceId: string): string {
  return `ws:${workspaceId}`;
}

/** A connected account and the Composio user it belongs to. */
export interface ComposioAccount {
  userId: string;
  connectedAccountId: string;
}

export async function execute(slug: string, account: ComposioAccount, args: Record<string, unknown>): Promise<unknown> {
  const response = await composio().tools.execute(slug, { ...account, arguments: args, dangerouslySkipVersionCheck: true });
  if (!response.successful) {
    const message = response.error ?? `Composio ${slug} failed`;
    if (isAuthFailure(message)) throw new TrackerAuthError(message);
    throw new Error(message);
  }
  return response.data ?? {};
}

/**
 * A call to the provider's own API with the connected account's token, for what no Composio tool
 * covers (ClickUp's Markdown descriptions and unassigned comments).
 */
export async function request(account: ComposioAccount, method: 'GET' | 'POST', endpoint: string, body?: unknown): Promise<unknown> {
  const response = await composio().tools.proxyExecute({ endpoint, method, body, connectedAccountId: account.connectedAccountId });
  if (response.status >= 400) {
    const message = `${method} ${endpoint} failed with ${response.status}: ${JSON.stringify(response.data ?? '').slice(0, 300)}`;
    if (response.status === 401 || isAuthFailure(message)) throw new TrackerAuthError(message);
    throw new Error(message);
  }
  return response.data ?? {};
}

/** Composio wraps provider payloads differently per tool; find the first object that satisfies `test`. */
export function find<T>(data: unknown, test: (v: Record<string, unknown>) => boolean, depth = 0): T | null {
  if (depth > 6 || data === null || typeof data !== 'object') return null;
  if (!Array.isArray(data) && test(data as Record<string, unknown>)) return data as T;
  for (const v of Array.isArray(data) ? data : Object.values(data)) {
    const hit = find<T>(v, test, depth + 1);
    if (hit) return hit;
  }
  return null;
}

/** The first array whose items satisfy `test`. */
export function findArray<T>(data: unknown, test: (v: Record<string, unknown>) => boolean, depth = 0): T[] {
  if (depth > 6 || data === null || typeof data !== 'object') return [];
  if (Array.isArray(data) && data.length && data.every((x) => x && typeof x === 'object' && test(x as Record<string, unknown>))) return data as T[];
  for (const v of Array.isArray(data) ? data : Object.values(data)) {
    const hit = findArray<T>(v, test, depth + 1);
    if (hit.length) return hit;
  }
  return [];
}

// ─── Linear ─────────────────────────────────────────────────────

export class LinearTracker implements IssueTracker {
  provider = 'linear' as const;
  constructor(private account: ComposioAccount, private teamId: string) {}

  private async gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const data = (await execute('LINEAR_RUN_QUERY_OR_MUTATION', this.account, { query_or_mutation: query, variables })) as Record<string, unknown>;
    return (data.data ?? data) as T;
  }

  async createIssue(input: { title: string; body: string }): Promise<TrackerIssueRef> {
    const res = await this.gql<unknown>(
      `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }`,
      { input: { teamId: this.teamId, title: input.title, description: input.body } },
    );
    const issue = find<{ id: string; identifier: string; url: string }>(res, (v) => typeof v.identifier === 'string' && typeof v.url === 'string');
    if (!issue) throw new Error('Linear returned no issue');
    return { externalId: issue.id, identifier: issue.identifier, url: issue.url };
  }

  async addComment(externalId: string, body: string): Promise<void> {
    await this.gql(`mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`, { input: { issueId: externalId, body } });
  }

  async openIssues(): Promise<OpenIssue[]> {
    const res = await this.gql<unknown>(
      `query($teamId: String!) { team(id: $teamId) { issues(first: 100, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { id identifier url title description } } } }`,
      { teamId: this.teamId },
    );
    return findArray<{ id: string; identifier: string; url: string; title: string; description?: string | null }>(res, (v) => typeof v.identifier === 'string' && typeof v.title === 'string').map((i) => ({ externalId: i.id, identifier: i.identifier, url: i.url, title: i.title, body: i.description ?? '' }));
  }

  async getIssue(externalId: string): Promise<TrackerIssueState> {
    const res = await this.gql<unknown>(
      `query($id: String!) { issue(id: $id) { id state { type name } labels { nodes { name } } completedAt canceledAt } }`,
      { id: externalId },
    );
    const issue = find<{ state: { type: string; name: string }; labels?: { nodes: { name: string }[] }; completedAt?: string | null; canceledAt?: string | null }>(res, (v) => typeof v.state === 'object' && v.state !== null);
    if (!issue) throw new Error('Linear issue not found');
    const { type, name } = issue.state;
    const closedAt = issue.completedAt || issue.canceledAt;
    return {
      state: type === 'completed' || type === 'canceled' ? type : 'open',
      stateName: name,
      labels: issue.labels?.nodes.map((n) => n.name) ?? [],
      closedAt: closedAt ? new Date(closedAt) : null,
    };
  }

  async resolveIssueRef(ref: string): Promise<TrackerIssueRef | null> {
    const id = ref.match(/\b([A-Z][A-Z0-9]{0,9}-\d+)\b/)?.[1] ?? ref.trim();
    try {
      const res = await this.gql<unknown>(`query($id: String!) { issue(id: $id) { id identifier url } }`, { id });
      const issue = find<{ id: string; identifier: string; url: string }>(res, (v) => typeof v.identifier === 'string');
      return issue ? { externalId: issue.id, identifier: issue.identifier, url: issue.url } : null;
    } catch {
      return null;
    }
  }

  /** Linear Customer Requests: one customer need per reporter. Any failure falls back to the reporter list in the body. */
  async attachCustomerNeed(externalId: string, need: { customerId: string; customerName: string; body: string; url: string }): Promise<boolean> {
    try {
      const upsert = await this.gql<unknown>(
        `mutation($input: CustomerUpsertInput!) { customerUpsert(input: $input) { success customer { id } } }`,
        // Keyed by the Discord user id: display names are neither unique nor stable.
        { input: { name: need.customerName, externalId: `discord:${need.customerId}` } },
      );
      const customer = find<{ id: string }>(upsert, (v) => typeof v.id === 'string');
      if (!customer) return false;
      await this.gql(`mutation($input: CustomerNeedCreateInput!) { customerNeedCreate(input: $input) { success } }`, {
        input: { customerId: customer.id, issueId: externalId, body: need.body, attachmentUrl: need.url },
      });
      return true;
    } catch (err) {
      logger.info({ err: String(err) }, 'linear customer needs unavailable; reporters stay in the issue body');
      return false;
    }
  }

  async getClosingRef(): Promise<ClosingRef | null> {
    return null;
  }

  /** Pull requests Linear's GitHub integration attached to the issue. */
  async linkedPullRequests(externalId: string): Promise<PullRequestRef[]> {
    const res = await this.gql<unknown>(`query($id: String!) { issue(id: $id) { attachments { nodes { url } } } }`, { id: externalId });
    const urls = findArray<{ url: string }>(res, (v) => typeof v.url === 'string').map((a) => a.url);
    return pullRequestRefs(urls);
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

  async listDestinations(): Promise<{ id: string; name: string }[]> {
    const data = await execute('LINEAR_GET_ALL_LINEAR_TEAMS', this.account, { first: 100 });
    return findArray<{ id: string; name: string }>(data, (v) => typeof v.id === 'string' && typeof v.name === 'string').map((t) => ({ id: t.id, name: t.name }));
  }

  async listRepoDocs(): Promise<RepoDoc[]> {
    return [];
  }
}

// ─── GitHub ─────────────────────────────────────────────────────

interface GhIssue {
  number: number;
  html_url: string;
  title?: string;
  body?: string | null;
  pull_request?: unknown;
  state: string;
  state_reason?: string | null;
  closed_at?: string | null;
  labels?: (string | { name: string })[];
}

interface TimelineEvent {
  event?: string;
  commit_id?: string | null;
  created_at?: string;
  source?: { issue?: { number?: number; repository_url?: string; repository?: { full_name?: string }; pull_request?: { merged_at?: string | null } } };
}

/** How long before an issue closed the pull request that closed it may have merged. */
const CLOSED_BY_MERGE_WITHIN_MS = 5 * 60_000;

/** The merged pull request in `repo` whose merge closed the issue: referenced from the timeline, merged up to 5 minutes before it closed. */
export function closingPullRequest(events: TimelineEvent[], closed: TimelineEvent, repo: string): { number: number; mergedAt: Date } | null {
  if (!closed.created_at) return null;
  const closedAt = new Date(closed.created_at).getTime();
  let best: { number: number; mergedAt: Date } | null = null;
  for (const e of events) {
    const src = e.source?.issue;
    if (e.event !== 'cross-referenced' || !src?.number || !src.pull_request?.merged_at) continue;
    const srcRepo = src.repository?.full_name ?? src.repository_url?.split('/repos/')[1];
    if (srcRepo?.toLowerCase() !== repo.toLowerCase()) continue;
    const mergedAt = new Date(src.pull_request.merged_at);
    const gap = closedAt - mergedAt.getTime();
    // Allow 10 seconds the other way: the two timestamps come from different GitHub events.
    if (gap < -10_000 || gap > CLOSED_BY_MERGE_WITHIN_MS) continue;
    if (!best || mergedAt > best.mergedAt) best = { number: src.number, mergedAt };
  }
  return best;
}

interface GhRepo {
  full_name: string;
  fork?: boolean;
  has_issues?: boolean;
  archived?: boolean;
  parent?: GhRepo;
}

/**
 * Repos new issues can go to: the account's repos with issues turned on, plus the main
 * repo each fork came from, listed first. Anyone can open issues on a public repo and the
 * shipped check only reads it, so a contributor can file into the main repo without being
 * a collaborator there.
 */
export function issueDestinations(repos: GhRepo[], parents: GhRepo[]): { id: string; name: string }[] {
  const usable = [...parents, ...repos].filter((r) => r.has_issues !== false && !r.archived);
  return [...new Set(usable.map((r) => r.full_name))].map((name) => ({ id: name, name }));
}

export class GitHubTracker implements IssueTracker {
  provider = 'github' as const;
  private owner: string;
  private repo: string;

  constructor(private account: ComposioAccount, repoFullName: string) {
    [this.owner, this.repo] = repoFullName.split('/');
  }

  /** Calls a tool on this repo, or on `repo` (owner/name) when given. */
  private run(slug: string, args: Record<string, unknown> = {}, repo?: string) {
    const [owner, name] = repo ? repo.split('/') : [this.owner, this.repo];
    return execute(slug, this.account, { owner, repo: name, ...args });
  }

  private ref(issue: GhIssue): TrackerIssueRef {
    return { externalId: String(issue.number), identifier: `#${issue.number}`, url: issue.html_url };
  }

  async createIssue(input: { title: string; body: string; labels?: string[] }): Promise<TrackerIssueRef> {
    const data = await this.run('GITHUB_CREATE_AN_ISSUE', { title: input.title, body: input.body });
    const issue = find<GhIssue>(data, (v) => typeof v.number === 'number' && typeof v.html_url === 'string');
    if (!issue) throw new Error('GitHub returned no issue');
    return this.ref(issue);
  }

  async addComment(externalId: string, body: string): Promise<void> {
    await this.run('GITHUB_CREATE_AN_ISSUE_COMMENT', { issue_number: Number(externalId), body });
  }

  async openIssues(): Promise<OpenIssue[]> {
    const data = await this.run('GITHUB_LIST_REPOSITORY_ISSUES', { state: 'open', sort: 'updated', per_page: 100 });
    return findArray<GhIssue>(data, (v) => typeof v.number === 'number' && typeof v.html_url === 'string')
      .filter((i) => !i.pull_request)
      .map((i) => ({ ...this.ref(i), title: i.title ?? '', body: i.body ?? '' }));
  }

  async getIssue(externalId: string): Promise<TrackerIssueState> {
    const data = await this.run('GITHUB_GET_AN_ISSUE', { issue_number: Number(externalId) });
    const issue = find<GhIssue>(data, (v) => typeof v.number === 'number' && typeof v.state === 'string');
    if (!issue) throw new Error('GitHub issue not found');
    const labels = (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
    const closedAt = issue.closed_at ? new Date(issue.closed_at) : null;
    if (issue.state !== 'closed') return { state: 'open', stateName: 'open', labels, closedAt };
    const reason = issue.state_reason;
    return { state: reason === 'not_planned' ? 'canceled' : 'completed', stateName: reason ? `closed (${reason})` : 'closed', labels, closedAt };
  }

  async resolveIssueRef(ref: string): Promise<TrackerIssueRef | null> {
    // A URL names its own repo; one for another repo must not resolve to the same number here.
    const url = ref.match(/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)/i);
    if (url && `${url[1]}/${url[2]}`.toLowerCase() !== `${this.owner}/${this.repo}`.toLowerCase()) return null;
    const n = url?.[3] ?? ref.match(/#(\d+)\s*$/)?.[1] ?? ref.match(/^\s*(\d+)\s*$/)?.[1];
    if (!n) return null;
    try {
      const data = await this.run('GITHUB_GET_AN_ISSUE', { issue_number: Number(n) });
      const issue = find<GhIssue>(data, (v) => typeof v.number === 'number' && typeof v.html_url === 'string');
      return issue ? this.ref(issue) : null;
    } catch {
      return null;
    }
  }

  async attachCustomerNeed(): Promise<boolean> {
    return false;
  }

  /** The commit that closed the issue: the latest `closed` timeline event's commit, else the merge commit of the pull request that closed it. */
  async getClosingRef(externalId: string): Promise<ClosingRef | null> {
    const data = await this.run('GITHUB_LIST_TIMELINE_EVENTS_FOR_AN_ISSUE', { issue_number: Number(externalId), per_page: 100 });
    const events = findArray<TimelineEvent>(data, (v) => typeof v.event === 'string');
    const closedEvents = events.filter((e) => e.event === 'closed');
    const byCommit = closedEvents.filter((e) => e.commit_id).at(-1);
    if (byCommit?.commit_id) return { sha: byCommit.commit_id, prNumber: null, mergedAt: byCommit.created_at ? new Date(byCommit.created_at) : null };
    const closed = closedEvents.at(-1);
    if (!closed) return null;
    // A pull request that closes an issue often leaves no commit on the closed event (seen with PRs from forks).
    // Its merge closes the issue within seconds, so take the merged PR in this repo that references it just before.
    const pr = closingPullRequest(events, closed, `${this.owner}/${this.repo}`);
    const sha = pr ? await this.mergeCommit(pr.number) : null;
    return pr && sha ? { sha, prNumber: pr.number, mergedAt: pr.mergedAt } : null;
  }

  async linkedPullRequests(): Promise<PullRequestRef[]> {
    return [];
  }

  async mergeCommit(prNumber: number, repo?: string): Promise<string | null> {
    const data = await this.run('GITHUB_GET_A_PULL_REQUEST', { pull_number: prNumber }, repo);
    const pr = find<{ number: number; merged?: boolean; merged_at?: string | null; merge_commit_sha?: string | null }>(data, (v) => typeof v.number === 'number' && 'merge_commit_sha' in v);
    return pr && (pr.merged || pr.merged_at) ? (pr.merge_commit_sha ?? null) : null;
  }

  /**
   * Deployments to a production environment (Vercel, Netlify, Render and GitHub Actions environments
   * report them), newest first, with whether each succeeded. Only the five newest are checked.
   */
  async productionDeploys(repo?: string): Promise<Deploy[]> {
    const data = await this.run('GITHUB_LIST_DEPLOYMENTS', { per_page: 30 }, repo);
    const all = findArray<{ id: number; sha: string; environment: string; production_environment?: boolean; created_at: string }>(data, (v) => typeof v.sha === 'string' && typeof v.environment === 'string');
    const production = all.filter((d) => d.production_environment || /\bprod(uction)?\b/i.test(d.environment)).slice(0, 5);
    const out: Deploy[] = [];
    for (const d of production) {
      const statuses = await this.run('GITHUB_LIST_DEPLOYMENT_STATUSES', { deployment_id: d.id, per_page: 1 }, repo);
      const latest = findArray<{ state: string; created_at: string }>(statuses, (v) => typeof v.state === 'string')[0];
      out.push({ sha: d.sha, environment: d.environment, ok: latest?.state === 'success', at: new Date(latest?.created_at ?? d.created_at) });
    }
    return out;
  }

  async listReleases(repo?: string): Promise<TrackerRelease[]> {
    const data = await this.run('GITHUB_LIST_RELEASES', { per_page: 50 }, repo);
    return findArray<{ tag_name: string; name?: string | null; html_url: string; draft: boolean; prerelease: boolean; published_at?: string | null; body?: string | null }>(data, (v) => typeof v.tag_name === 'string').map((r) => ({
      tag: r.tag_name,
      name: r.name || r.tag_name,
      url: r.html_url,
      draft: r.draft,
      prerelease: r.prerelease,
      publishedAt: r.published_at ? new Date(r.published_at) : null,
      body: r.body ?? '',
    }));
  }

  /** compare/{sha}...{ref}: `ahead` or `identical` means the ref's history contains the commit. */
  async tagContains(ref: string, sha: string, repo?: string): Promise<boolean> {
    try {
      const data = await this.run('GITHUB_COMPARE_TWO_COMMITS', { basehead: `${sha}...${ref}`, per_page: 1 }, repo);
      const cmp = find<{ status: string }>(data, (v) => typeof v.status === 'string' && ['ahead', 'behind', 'identical', 'diverged'].includes(v.status as string));
      return cmp?.status === 'ahead' || cmp?.status === 'identical';
    } catch {
      return false;
    }
  }

  async listDestinations(): Promise<{ id: string; name: string }[]> {
    const data = await execute('GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER', this.account, { per_page: 100, sort: 'updated' });
    const repos = findArray<GhRepo>(data, (v) => typeof v.full_name === 'string');
    // The list doesn't say where a fork came from; ask for the 10 most recently updated forks.
    const parents = await Promise.all(
      repos
        .filter((r) => r.fork)
        .slice(0, 10)
        .map(async (f) => {
          const [owner, repo] = f.full_name.split('/');
          const info = await execute('GITHUB_GET_A_REPOSITORY', this.account, { owner, repo }).catch(() => null);
          return find<GhRepo>(info, (v) => v.full_name === f.full_name)?.parent;
        }),
    );
    return issueDestinations(repos, parents.filter((p): p is GhRepo => Boolean(p)));
  }

  private async contents(path: string): Promise<unknown> {
    return this.run('GITHUB_GET_REPOSITORY_CONTENT', { path });
  }

  private async fileText(path: string): Promise<{ text: string; url: string } | null> {
    const data = await this.contents(path);
    const file = find<{ content?: string; encoding?: string; html_url?: string }>(data, (v) => typeof v.content === 'string');
    if (!file?.content) return null;
    const text = file.encoding === 'base64' ? Buffer.from(file.content, 'base64').toString('utf8') : file.content;
    return { text, url: file.html_url ?? `https://github.com/${this.owner}/${this.repo}/blob/HEAD/${path}` };
  }

  /** README, CHANGELOG.md and docs/**.md(x), at most 200 files. */
  async listRepoDocs(): Promise<RepoDoc[]> {
    const docs: RepoDoc[] = [];
    const root = findArray<{ path: string; type: string; name: string }>(await this.contents(''), (v) => typeof v.path === 'string' && typeof v.type === 'string');
    const wanted = root.filter((e) => e.type === 'file' && /^(readme|changelog)(\.mdx?)?$/i.test(e.name)).map((e) => e.path);
    const queue = root.filter((e) => e.type === 'dir' && /^docs?$/i.test(e.name)).map((e) => e.path);
    while (queue.length && wanted.length < 200) {
      const dir = queue.shift()!;
      const entries = findArray<{ path: string; type: string }>(await this.contents(dir), (v) => typeof v.path === 'string' && typeof v.type === 'string');
      for (const e of entries) {
        if (e.type === 'dir') queue.push(e.path);
        else if (/\.mdx?$/i.test(e.path)) wanted.push(e.path);
      }
    }
    for (const path of wanted.slice(0, 200)) {
      const file = await this.fileText(path).catch(() => null);
      if (file) docs.push({ path, url: file.url, content: file.text });
    }
    return docs;
  }
}

/** GitHub pull request links among a Linear issue's attachments. */
export function pullRequestRefs(urls: string[]): PullRequestRef[] {
  const refs = urls.flatMap((url) => {
    const m = url.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i);
    return m ? [{ repo: m[1], number: Number(m[2]) }] : [];
  });
  return refs.filter((r, i) => refs.findIndex((x) => x.repo === r.repo && x.number === r.number) === i);
}

export const composioTrackerFactory: TrackerFactory = (conn: TrackerConnectionLike) => {
  const dest = (conn.destination ?? {}) as { teamId?: string; repo?: string; id?: string; name?: string };
  const account = { userId: composioUserId(conn.workspaceId), connectedAccountId: conn.composioConnectionId };
  if (conn.provider === 'github') return new GitHubTracker(account, dest.repo ?? '');
  if (conn.provider === 'jira') return new JiraTracker(account, dest.id ?? '');
  if (conn.provider === 'gitlab') return new GitLabTracker(account, dest.id ?? '', dest.name);
  if (conn.provider === 'asana') return new AsanaTracker(account, dest.id ?? '');
  if (conn.provider === 'clickup') return new ClickUpTracker(account, dest.id ?? '');
  return new LinearTracker(account, dest.teamId ?? '');
};

// ─── Connect flow ───────────────────────────────────────────────

const authConfigIds = new Map<TrackerProvider, string>();

/**
 * The auth config a provider connects through, as in Graspnote: an env override
 * wins; otherwise the project's first Composio-managed config for the toolkit is
 * reused, and one is created if there is none. Resolved once per process.
 */
async function authConfigFor(provider: TrackerProvider): Promise<string> {
  if (provider === 'linear' && env.COMPOSIO_LINEAR_AUTH_CONFIG_ID) return env.COMPOSIO_LINEAR_AUTH_CONFIG_ID;
  if (provider === 'github' && env.COMPOSIO_GITHUB_AUTH_CONFIG_ID) return env.COMPOSIO_GITHUB_AUTH_CONFIG_ID;
  const cached = authConfigIds.get(provider);
  if (cached) return cached;
  const existing = await composio().authConfigs.list({ toolkit: provider, isComposioManaged: true });
  let id = existing.items.find((item) => item.status !== 'DISABLED' && item.isComposioManaged)?.id;
  if (!id) {
    id = (await composio().authConfigs.create(provider, { type: 'use_composio_managed_auth', name: `cm ${provider}` })).id;
    logger.info({ provider, authConfigId: id }, 'Composio auth config created');
  }
  authConfigIds.set(provider, id);
  return id;
}

/** Starts Composio's hosted OAuth; the connected-account id is minted up front (as in Graspnote). */
export async function startConnect(workspaceId: string, provider: TrackerProvider, returnUrl: string): Promise<{ redirectUrl: string; connectionId: string }> {
  const request = await composio().connectedAccounts.link(composioUserId(workspaceId), await authConfigFor(provider), { callbackUrl: returnUrl });
  if (!request.redirectUrl) throw new Error('Composio returned no redirect URL');
  return { redirectUrl: request.redirectUrl, connectionId: request.id };
}

export async function connectionStatus(connectionId: string): Promise<'active' | 'pending' | 'failed'> {
  try {
    const account = await composio().connectedAccounts.get(connectionId);
    const status = String(account.status ?? '').toUpperCase();
    if (status === 'ACTIVE') return 'active';
    if (status === 'INITIATED' || status === 'INITIALIZING') return 'pending';
    return 'failed';
  } catch {
    return 'failed';
  }
}
