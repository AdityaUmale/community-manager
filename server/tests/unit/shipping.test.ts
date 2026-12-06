import { describe, expect, it } from 'vitest';
import { closingPullRequest } from '../../src/adapters/trackers/composio';
import { decideShipped } from '../../src/core/shipping';
import { FakeTrackerBackend } from '../../src/fakes/fakeTracker';

async function issueOn(backend: FakeTrackerBackend) {
  const t = backend.tracker();
  const ref = await t.createIssue({ title: 'x', body: 'y' });
  return { t, id: ref.externalId };
}

describe('decideShipped', () => {
  it('linear_completed: Done ships, canceled and open do not', async () => {
    const b = new FakeTrackerBackend('linear');
    const { t, id } = await issueOn(b);
    expect((await decideShipped(t, null, 'linear_completed', null, id, new Date())).shipped).toBe(false);
    b.complete(id, { state: 'canceled' });
    expect((await decideShipped(t, null, 'linear_completed', null, id, new Date())).shipped).toBe(false);
    b.complete(id);
    expect((await decideShipped(t, null, 'linear_completed', null, id, new Date())).shipped).toBe(true);
  });
  it('linear_completed_with_label needs the label', async () => {
    const b = new FakeTrackerBackend('linear');
    const { t, id } = await issueOn(b);
    b.complete(id);
    expect((await decideShipped(t, null, 'linear_completed_with_label', 'Released', id, new Date())).shipped).toBe(false);
    b.label(id, 'released');
    expect((await decideShipped(t, null, 'linear_completed_with_label', 'Released', id, new Date())).shipped).toBe(true);
  });
  it('github_release: only a published release containing the fix', async () => {
    const b = new FakeTrackerBackend('github');
    const { t, id } = await issueOn(b);
    b.commit('base');
    b.release('v1', 'base');
    b.complete(id, { sha: 'fix' });
    expect((await decideShipped(t, t, 'github_release', null, id, new Date())).shipped).toBe(false);
    b.release('v2', 'after', { draft: true });
    expect((await decideShipped(t, t, 'github_release', null, id, new Date())).shipped).toBe(false);
    b.publishDraft('v2');
    const d = await decideShipped(t, t, 'github_release', null, id, new Date());
    expect(d).toMatchObject({ shipped: true, releaseTag: 'v2', via: 'github_release' });
  });
  it('github_release without a closing commit uses the first release after closing', async () => {
    const b = new FakeTrackerBackend('github', () => new Date('2026-10-01T10:00:00Z'));
    const { t, id } = await issueOn(b);
    b.complete(id);
    b.release('v1', 'x', { at: new Date('2026-09-30T00:00:00Z') });
    expect((await decideShipped(t, t, 'github_release', null, id, new Date())).shipped).toBe(false);
    b.release('v2', 'y', { at: new Date('2026-10-02T00:00:00Z') });
    expect((await decideShipped(t, t, 'github_release', null, id, new Date())).releaseTag).toBe('v2');
  });
  it('a reopened issue is not shipped', async () => {
    const b = new FakeTrackerBackend('linear');
    const { t, id } = await issueOn(b);
    b.complete(id);
    b.reopen(id);
    expect((await decideShipped(t, null, 'linear_completed', null, id, new Date())).shipped).toBe(false);
  });

  it('auto: a merged pull request is not live until a production deploy contains it', async () => {
    const linear = new FakeTrackerBackend('linear');
    const github = new FakeTrackerBackend('github');
    const { t, id } = await issueOn(linear);
    const code = github.tracker();
    github.deploy('old');
    linear.linkPullRequest(id, 'acme/hopper', 7);
    github.mergePull(7, 'fix');
    linear.complete(id);
    expect(await decideShipped(t, code, 'auto', null, id, new Date())).toMatchObject({ shipped: false, waitingFor: 'deploy', closingRef: 'fix' });
    github.deploy('fix', { ok: false });
    expect((await decideShipped(t, code, 'auto', null, id, new Date())).shipped).toBe(false);
    github.deploy('fix');
    github.deploy('later');
    expect(await decideShipped(t, code, 'auto', null, id, new Date())).toMatchObject({ shipped: true, via: 'deployed', waitingFor: null });
  });
  it('auto: with no deploys a release counts; with neither, or no pull request, the team is asked', async () => {
    const github = new FakeTrackerBackend('github');
    const { t, id } = await issueOn(github);
    github.commit('base');
    github.complete(id, { sha: 'fix' });
    expect((await decideShipped(t, t, 'auto', null, id, new Date())).waitingFor).toBe('you');
    github.release('v1', 'base');
    expect((await decideShipped(t, t, 'auto', null, id, new Date())).waitingFor).toBe('release');
    github.release('v2', 'after');
    expect(await decideShipped(t, t, 'auto', null, id, new Date())).toMatchObject({ shipped: true, via: 'github_release', releaseTag: 'v2' });

    const linear = new FakeTrackerBackend('linear');
    const other = await issueOn(linear);
    linear.complete(other.id);
    expect((await decideShipped(other.t, github.tracker(), 'auto', null, other.id, new Date())).waitingFor).toBe('you');
    expect((await decideShipped(other.t, null, 'auto', null, other.id, new Date())).waitingFor).toBe('you');
  });
  it('auto: a repo that publishes releases ships through them, not through its website deploys', async () => {
    const github = new FakeTrackerBackend('github');
    const { t, id } = await issueOn(github);
    const now = new Date();
    github.commit('base');
    github.release('v0.1.140', 'base');
    github.release('android-preview', 'base', { prerelease: true });
    github.complete(id, { sha: 'fix' });
    github.deploy('fix'); // the Vercel site deploys every merge
    expect(await decideShipped(t, t, 'auto', null, id, now)).toMatchObject({ shipped: false, waitingFor: 'release' });
    github.release('beta', 'fix', { prerelease: true });
    expect((await decideShipped(t, t, 'auto', null, id, now)).shipped).toBe(false);
    github.release('v0.1.141', 'fix');
    github.release('v0.1.142', 'later');
    expect(await decideShipped(t, t, 'auto', null, id, now)).toMatchObject({ shipped: true, via: 'github_release', releaseTag: 'v0.1.141' });
    github.release('android-v1.5.0', 'base'); // a newer release from another family doesn't hide it
    expect((await decideShipped(t, t, 'auto', null, id, now)).releaseTag).toBe('v0.1.141');
  });
  it('auto: releases older than 60 days leave it to the deploys', async () => {
    const github = new FakeTrackerBackend('github');
    const { t, id } = await issueOn(github);
    const now = new Date('2026-11-06T00:00:00Z');
    github.release('v1.0.0', 'base', { at: new Date('2026-08-01T00:00:00Z') });
    github.complete(id, { sha: 'fix' });
    github.deploy('fix');
    expect(await decideShipped(t, t, 'auto', null, id, now)).toMatchObject({ shipped: true, via: 'deployed' });
  });
});

describe('closingPullRequest', () => {
  const repo = 'acme/driftnote';
  const ref = (number: number, mergedAt: string | null, full = repo) => ({ event: 'cross-referenced', source: { issue: { number, repository: { full_name: full }, pull_request: { merged_at: mergedAt } } } });
  it('finds the merged pull request whose merge closed the issue', () => {
    const closed = { event: 'closed', commit_id: null, created_at: '2026-11-05T17:56:23Z' };
    const events = [ref(4400, '2026-11-01T10:00:00Z'), ref(4523, '2026-11-05T17:56:20Z'), ref(9, '2026-11-05T17:56:21Z', 'someone/fork'), ref(4524, null), closed];
    expect(closingPullRequest(events, closed, repo)).toMatchObject({ number: 4523 });
  });
  it('finds nothing when the issue was closed by hand', () => {
    const closed = { event: 'closed', commit_id: null, created_at: '2026-11-05T17:56:23Z' };
    expect(closingPullRequest([ref(4400, '2026-11-01T10:00:00Z'), closed], closed, repo)).toBeNull();
  });
});
