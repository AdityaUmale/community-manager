import type { ClosingRef, Deploy, IssueTracker, OpenIssue, PullRequestRef, RepoDoc, TrackerConnectionLike, TrackerFactory, TrackerIssueRef, TrackerIssueState, TrackerProvider, TrackerRelease } from '../ports';

interface FakeIssue {
  externalId: string;
  number: number;
  identifier: string;
  url: string;
  title: string;
  body: string;
  labels: string[];
  state: 'open' | 'completed' | 'canceled';
  stateName: string;
  closedAt: Date | null;
  closingSha: string | null;
  pullRequests: PullRequestRef[];
  comments: string[];
  customerNeeds: { customerName: string; body: string; url: string }[];
}

/** What each fake provider's destination, identifiers and links look like. */
function shapeOf(provider: TrackerProvider): { destination: { id: string; name: string }; done: string; identifier: (n: number) => string; url: (n: number) => string } {
  if (provider === 'linear') return { destination: { id: 'team-eng', name: 'Engineering' }, done: 'Done', identifier: (n) => `LIN-${n}`, url: (n) => `https://linear.app/acme/issue/LIN-${n}` };
  if (provider === 'github') return { destination: { id: 'acme/hopper', name: 'acme/hopper' }, done: 'closed', identifier: (n) => `#${n}`, url: (n) => `https://github.com/acme/hopper/issues/${n}` };
  return { destination: { id: 'HOP', name: 'Hopper (HOP)' }, done: 'Done', identifier: (n) => `HOP-${n}`, url: (n) => `https://acme.atlassian.net/browse/HOP-${n}` };
}

/**
 * Scriptable Linear, GitHub and Jira (which stands in for the trackers that only file and read "done").
 * One instance per provider; scenarios drive state
 * changes (complete, label, close by PR, publish releases) and the product
 * reads it back through the IssueTracker port.
 */
export class FakeTrackerBackend {
  issues = new Map<string, FakeIssue>();
  /** Linear main-branch commit history, oldest first: index order models ancestry. */
  commits: string[] = [];
  releases: TrackerRelease[] = [];
  repoDocs: RepoDoc[] = [];
  tagShas = new Map<string, string>();
  /** GitHub: merged pull requests by number, and production deploys, newest first. */
  mergedPulls = new Map<number, string>();
  deploys: Deploy[] = [];
  supportsCustomerNeeds = true;
  /** Teams (Linear), repos (GitHub) or projects (Jira) the connected account can see. */
  destinations: { id: string; name: string }[];
  failReads = 0;
  /** When set, the tracker refuses new issues with this error (a Jira project with a required field, a missing permission). */
  rejectCreate: string | null = null;
  calls: string[] = [];
  private n = 0;
  private shape: ReturnType<typeof shapeOf>;

  constructor(public provider: TrackerProvider, private now: () => Date = () => new Date()) {
    this.shape = shapeOf(provider);
    this.destinations = [this.shape.destination];
  }

  commit(sha: string): void {
    this.commits.push(sha);
  }

  complete(externalId: string, opts: { sha?: string; state?: 'completed' | 'canceled' } = {}): void {
    const i = this.issues.get(externalId)!;
    i.state = opts.state ?? 'completed';
    if (i.state === 'canceled') i.stateName = 'Canceled';
    else i.stateName = this.shape.done;
    i.closedAt = this.now();
    if (opts.sha) {
      i.closingSha = opts.sha;
      if (!this.commits.includes(opts.sha)) this.commit(opts.sha);
    }
  }

  reopen(externalId: string): void {
    const i = this.issues.get(externalId)!;
    i.state = 'open';
    i.stateName = 'In Progress';
    i.closedAt = null;
  }

  /** Linear: links a GitHub pull request to the issue, as Linear's GitHub integration does. */
  linkPullRequest(externalId: string, repo: string, number: number): void {
    this.issues.get(externalId)!.pullRequests.push({ repo, number });
  }

  /** GitHub: merges pull request `number` as commit `sha` on the main branch. */
  mergePull(number: number, sha: string): void {
    if (!this.commits.includes(sha)) this.commit(sha);
    this.mergedPulls.set(number, sha);
  }

  /** GitHub: a deploy of `sha` to production (or a failed one). */
  deploy(sha: string, opts: { ok?: boolean; environment?: string } = {}): void {
    if (!this.commits.includes(sha)) this.commit(sha);
    this.deploys.unshift({ sha, at: this.now(), environment: opts.environment ?? 'Production', ok: opts.ok ?? true });
  }

  label(externalId: string, label: string): void {
    this.issues.get(externalId)!.labels.push(label);
  }

  /** Publishes (or drafts) a release whose tag points at `sha`. */
  release(tag: string, sha: string, opts: { draft?: boolean; prerelease?: boolean; at?: Date; notes?: string } = {}): void {
    if (!this.commits.includes(sha)) this.commit(sha);
    this.releases.push({ tag, name: tag, url: `https://github.com/acme/hopper/releases/tag/${tag}`, draft: Boolean(opts.draft), prerelease: Boolean(opts.prerelease), publishedAt: opts.draft ? null : (opts.at ?? this.now()), body: opts.notes ?? `Release ${tag}` });
    this.tagShas.set(tag, sha);
  }

  publishDraft(tag: string): void {
    const r = this.releases.find((x) => x.tag === tag);
    if (r) {
      r.draft = false;
      r.publishedAt = this.now();
    }
  }

  /** An issue the team filed in the tracker themselves, not through the bot. */
  async fileDirectly(title: string, body = ''): Promise<FakeIssue> {
    const ref = await this.tracker().createIssue({ title, body });
    this.calls.pop();
    return this.issues.get(ref.externalId)!;
  }

  only(): FakeIssue {
    const all = [...this.issues.values()];
    if (all.length !== 1) throw new Error(`expected exactly one issue, found ${all.length}`);
    return all[0];
  }

  tracker(): IssueTracker {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the returned object literal needs the backend, not itself
    const self = this;
    const read = () => {
      if (self.failReads > 0) {
        self.failReads--;
        throw new Error('tracker unavailable');
      }
    };
    return {
      provider: self.provider,
      async createIssue(input): Promise<TrackerIssueRef> {
        self.calls.push('createIssue');
        if (self.rejectCreate) throw new Error(self.rejectCreate);
        const number = ++self.n;
        const externalId = `${self.provider}-issue-${number}`;
        const identifier = self.shape.identifier(number);
        const url = self.shape.url(number);
        self.issues.set(externalId, { externalId, number, identifier, url, title: input.title, body: input.body, labels: input.labels ?? [], state: 'open', stateName: 'Todo', closedAt: null, closingSha: null, pullRequests: [], comments: [], customerNeeds: [] });
        return { externalId, identifier, url };
      },
      async addComment(externalId, body) {
        self.calls.push('addComment');
        self.issues.get(externalId)?.comments.push(body);
      },
      async openIssues(): Promise<OpenIssue[]> {
        read();
        return [...self.issues.values()].filter((i) => i.state === 'open').reverse().map((i) => ({ externalId: i.externalId, identifier: i.identifier, url: i.url, title: i.title, body: i.body }));
      },
      async getIssue(externalId): Promise<TrackerIssueState> {
        read();
        const i = self.issues.get(externalId);
        if (!i) throw new Error('not found');
        return { state: i.state, stateName: i.stateName, labels: [...i.labels], closedAt: i.closedAt };
      },
      async resolveIssueRef(ref) {
        const m = ref.match(/(\d+)\s*$/);
        const found = [...self.issues.values()].find((i) => i.url === ref || i.identifier === ref || (m && i.number === Number(m[1])));
        return found ? { externalId: found.externalId, identifier: found.identifier, url: found.url } : null;
      },
      async attachCustomerNeed(externalId, need) {
        if (!self.supportsCustomerNeeds || self.provider !== 'linear') return false;
        self.issues.get(externalId)?.customerNeeds.push(need);
        return true;
      },
      async getClosingRef(externalId): Promise<ClosingRef | null> {
        read();
        const i = self.issues.get(externalId);
        return i?.closingSha ? { sha: i.closingSha, prNumber: null, mergedAt: i.closedAt } : null;
      },
      async listReleases() {
        read();
        return self.releases.map((r) => ({ ...r }));
      },
      async linkedPullRequests(externalId) {
        read();
        return [...(self.issues.get(externalId)?.pullRequests ?? [])];
      },
      async mergeCommit(prNumber) {
        read();
        return self.mergedPulls.get(prNumber) ?? null;
      },
      async productionDeploys() {
        read();
        return self.deploys.map((d) => ({ ...d }));
      },
      async tagContains(ref, sha) {
        const tagSha = self.tagShas.get(ref) ?? (self.commits.includes(ref) ? ref : undefined);
        if (!tagSha) return false;
        const a = self.commits.indexOf(sha);
        const b = self.commits.indexOf(tagSha);
        return a >= 0 && b >= 0 && a <= b;
      },
      async listDestinations() {
        return self.destinations;
      },
      async listRepoDocs() {
        return self.repoDocs;
      },
    };
  }
}

/** Routes each connection to its provider's fake backend. */
export function fakeTrackerFactory(backends: { linear: FakeTrackerBackend; github: FakeTrackerBackend; jira: FakeTrackerBackend }): TrackerFactory {
  return (conn: TrackerConnectionLike) => {
    if (conn.provider === 'linear') return backends.linear.tracker();
    if (conn.provider === 'github') return backends.github.tracker();
    return backends.jira.tracker();
  };
}
