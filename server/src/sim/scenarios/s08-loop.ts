import assert from 'node:assert/strict';
import { outboxTestHooks } from '../../core/outbox';
import type { GuildFixture, Sim } from '../harness';
import type { Scenario } from '../types';
import { BUG_A, BUG_A2 } from './s05-feedback';

const MIN = 60_000;

/** Two threads, three reporters: a forum post with two reporters and a channel message with one. */
async function twoThreadBug(sim: Sim, g: GuildFixture) {
  const [a, b, c] = [sim.user(g, 'u-a', 'ana'), sim.user(g, 'u-b', 'ben'), sim.user(g, 'u-c', 'cy')];
  const post = await sim.sayInForum(g, a, 'DLQ replay', BUG_A);
  await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
  await sim.say(g, b, post.id, BUG_A2);
  const third = await sim.say(g, c, g.feedback, BUG_A2.replace(', bug?', ' — same bug here'));
  const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
  assert.equal(item.reporterCount, 3);
  return { a, b, c, threadA: post.id, msgC: third, item };
}

function shippedPosts(sim: Sim, g: GuildFixture) {
  return sim.publicIn(g).filter((p) => /shipped|released/i.test(p.content));
}

export const s08: Scenario = {
  id: 'S8',
  title: 'Linear Done → one notice per thread → exactly one message each, right mentions',
  live: true,
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed');
    const { a, b, c, threadA, msgC, item } = await twoThreadBug(sim, g);
    await sim.advance(16 * MIN);
    assert.equal(shippedPosts(sim, g).length, 0, 'nothing before Done');
    assert.equal((await sim.cards(g, 'shipped_reply')).length, 0);

    sim.linear.complete(sim.linear.only().externalId);
    await sim.advance(16 * MIN);
    const cards = await sim.cards(g, 'shipped_reply', 'open');
    assert.equal(cards.length, 2, 'one card per thread');
    for (const card of cards) assert.ok((await sim.click(g, card, 'post')).ok);
    await sim.advance(16 * MIN);

    const posts = shippedPosts(sim, g);
    assert.equal(posts.length, 2, 'exactly one message per thread');
    const inA = posts.find((p) => p.channelId === threadA)!;
    const inC = posts.find((p) => p.channelId === g.feedback)!;
    assert.deepEqual([...inA.pinged].sort(), [a, b].sort());
    assert.deepEqual(inC.pinged, [c]);
    assert.equal(inC.replyTo, msgC.id, 'replies to the original report');
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'closed');
  },
};

export const s09: Scenario = {
  id: 'S9',
  title: 'GitHub: notice only after a published release that contains the fix',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'github', 'github_release');
    const a = sim.user(g, 'u-a', 'ana');
    await sim.say(g, a, g.feedback, BUG_A);
    await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    const issue = sim.github.only();
    sim.github.commit('c1');
    sim.github.commit('c2');
    sim.github.release('v2.9.0', 'c2');
    sim.github.complete(issue.externalId, { sha: 'c3' }); // closed by a PR merged as c3
    await sim.advance(16 * MIN);
    assert.equal((await sim.cards(g, 'shipped_reply')).length, 0, 'closed but not released');

    sim.github.release('v2.9.1', 'c4', { draft: true });
    await sim.advance(16 * MIN);
    assert.equal((await sim.cards(g, 'shipped_reply')).length, 0, 'draft release does not count');

    sim.github.release('v2.9.0-hotfix', 'c2');
    await sim.advance(16 * MIN);
    assert.equal((await sim.cards(g, 'shipped_reply')).length, 0, 'release without the merge commit does not count');

    sim.github.publishDraft('v2.9.1');
    await sim.advance(16 * MIN);
    const card = await sim.card(g, 'shipped_reply');
    await sim.click(g, card, 'post');
    const posts = shippedPosts(sim, g);
    assert.equal(posts.length, 1);
    assert.match(posts[0].content, /releases\/tag\/v2\.9\.1/, 'links the containing release');
    assert.match(posts[0].content, /released/i);
    const link = await sim.db.linkedIssue.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(link.releaseTag, 'v2.9.1');
  },
};

export const s10: Scenario = {
  id: 'S10',
  title: 'Crash after Discord accepted the post + duplicate watcher runs → still one message per thread',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed');
    await twoThreadBug(sim, g);
    sim.linear.complete(sim.linear.only().externalId);
    // The watcher runs three times for the same tick.
    sim.clock.advance(16 * MIN);
    for (let i = 0; i < 3; i++) await sim.queue.enqueue('ship.check_due', {});
    const link = await sim.db.linkedIssue.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    await sim.queue.enqueue('ship.check', { linkedIssueId: link.id });
    await sim.drain();
    assert.equal((await sim.db.shippedNotice.count({ where: { workspaceId: g.workspaceId } })), 2);

    let crashes = 0;
    outboxTestHooks.afterPlatformSend = (row) => {
      if (row.purpose === 'shipped' && crashes < 2) {
        crashes++;
        throw new Error('process crashed after Discord accepted the message');
      }
    };
    try {
      for (const card of await sim.cards(g, 'shipped_reply', 'open')) await sim.click(g, card, 'post');
      await sim.drain();
    } finally {
      outboxTestHooks.afterPlatformSend = undefined;
    }
    assert.equal(crashes, 2);
    const posts = shippedPosts(sim, g);
    assert.equal(posts.length, 2, 'exactly one message per thread despite the crashes');
    const nonces = posts.map((p) => p.nonce);
    assert.equal(new Set(nonces).size, nonces.length);
    const notices = await sim.db.shippedNotice.findMany({ where: { workspaceId: g.workspaceId } });
    assert.ok(notices.every((n) => n.status === 'posted'));
  },
};

export const s11: Scenario = {
  id: 'S11',
  title: 'Left member, opt-out, deleted original, locked thread → correct mentions and fallbacks',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed');
    const [a, b, c, d] = [sim.user(g, 'u-a', 'ana'), sim.user(g, 'u-b', 'ben'), sim.user(g, 'u-c', 'cy'), sim.user(g, 'u-d', 'dee')];
    const m1 = await sim.say(g, a, g.feedback, BUG_A);
    await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    const m2 = await sim.say(g, b, g.general, BUG_A2); // b will opt out
    const m3 = await sim.say(g, c, g.help, BUG_A2.replace(', bug?', ' (this is a bug)')); // c will leave
    const post = await sim.sayInForum(g, d, 'replay broken', BUG_A2.replace('bug?', 'bug, help'));
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(item.reporterCount, 4);

    assert.match(await sim.command(g, b, 'optout'), /won't be mentioned/);
    sim.discord.removeMember(g.guildId, c);
    sim.discord.deleteMessage(m1.id); // a's original is gone
    sim.discord.lockThread(post.id); // d's forum thread is locked

    sim.linear.complete(sim.linear.only().externalId);
    await sim.advance(16 * MIN);
    for (const card of await sim.cards(g, 'shipped_reply', 'open')) await sim.click(g, card, 'post');

    const posts = shippedPosts(sim, g);
    assert.equal(posts.length, 4, 'one message per thread');
    const byChannel = (ch: string) => posts.filter((p) => p.channelId === ch);
    const toA = byChannel(g.feedback)[0];
    assert.deepEqual(toA.pinged, [a]);
    assert.equal(toA.replyTo, null, 'deleted original: posted without a reference');
    const toB = byChannel(g.general)[0];
    assert.deepEqual(toB.pinged, [], 'opted-out user not mentioned');
    assert.equal(toB.replyTo, m2.id);
    const toC = byChannel(g.help)[0];
    assert.deepEqual(toC.pinged, [], 'departed user not mentioned');
    assert.ok(!toC.content.includes(`<@${c}>`));
    assert.equal(toC.replyTo, m3.id);
    const toD = byChannel(g.forum)[0];
    assert.ok(toD, 'locked thread: posted in the parent channel');
    assert.deepEqual(toD.pinged, [d]);
    assert.match(toD.content, new RegExp(post.id), 'links the locked thread');
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'closed');
  },
};

export const s12: Scenario = {
  id: 'S12',
  title: 'Five approved shipped replies unlock auto-post; the sixth posts without a card',
  async run(sim) {
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'linear_completed');
    const reports = [
      'webhook signature verification fails for emoji payloads',
      'cron schedule editor broken when timezone empty',
      'CLI login loops forever on windows terminals, error 401',
      'python SDK import crashes on 3.13 interpreters',
      'metrics export to prometheus returns 500',
      'rate limiter counter wrong after daylight saving switch',
    ];
    const u = sim.user(g, 'u-a', 'ana');
    for (const text of reports) {
      await sim.say(g, u, g.feedback, text);
      await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    }
    const issues = [...sim.linear.issues.values()];
    assert.equal(issues.length, 6);
    for (let i = 0; i < 5; i++) {
      sim.linear.complete(issues[i].externalId);
      await sim.advance(16 * MIN);
      const card = await sim.card(g, 'shipped_reply');
      assert.ok((await sim.click(g, card, 'post')).ok);
    }
    const lastShipped = (await sim.cards(g, 'shipped_reply')).at(-1)!;
    const msg = sim.discord.cardMessages(g.guildId).find((m) => m.buttons.some((b) => b.customId === `${lastShipped.id}:auto_post`));
    assert.ok(msg, 'after 5 approvals the card offers auto-post');
    assert.ok((await sim.click(g, lastShipped, 'auto_post')).ok);

    const before = shippedPosts(sim, g).length;
    sim.linear.complete(issues[5].externalId);
    await sim.advance(16 * MIN);
    assert.equal((await sim.cards(g, 'shipped_reply')).length, 5, 'no card for the sixth');
    assert.equal(shippedPosts(sim, g).length, before + 1, 'sixth posted automatically');
    assert.ok((await sim.cards(g, 'info')).some((c) => c.refId.startsWith('auto_posted:')), 'info card posted');
  },
};

export const s29: Scenario = {
  id: 'S29',
  title: 'Rule auto: merged is not live; a production deploy is, and without GitHub the team is asked "is it live?" with one tap',
  async run(sim) {
    // Linear with GitHub: the linked pull request's merge commit must reach a successful production deploy.
    const g = await sim.guild();
    await sim.connect(g, 'linear', 'auto');
    await sim.db.trackerConnection.create({ data: { workspaceId: g.workspaceId, provider: 'github', composioConnectionId: 'fake-github', destination: { repo: 'acme/hopper' }, shippedRule: 'auto', isDefault: false } });
    const { item } = await twoThreadBug(sim, g);
    const issue = sim.linear.only().externalId;
    sim.github.deploy('v0');
    sim.linear.linkPullRequest(issue, 'acme/hopper', 7);
    sim.github.mergePull(7, 'fix');
    sim.linear.complete(issue);
    await sim.advance(16 * MIN);
    assert.equal((await sim.cards(g, 'shipped_reply')).length, 0, 'merged is not live');
    assert.equal((await sim.db.linkedIssue.findUniqueOrThrow({ where: { feedbackItemId: item.id } })).waitingFor, 'deploy');
    assert.equal((await sim.cards(g, 'live_check')).length, 0, 'GitHub can tell, so nobody is asked');
    sim.github.deploy('fix');
    await sim.advance(16 * MIN);
    assert.equal((await sim.cards(g, 'shipped_reply', 'open')).length, 2, 'live after the deploy: one reply card per thread');
    assert.equal((await sim.db.linkedIssue.findUniqueOrThrow({ where: { feedbackItemId: item.id } })).shippedVia, 'deployed');

    // Linear alone: nothing to see on GitHub, so the team is asked; "not yet" waits a day.
    const h = await sim.guild('Other', {}, 'g-other');
    await sim.connect(h, 'linear', 'auto');
    const u = sim.user(h, 'u-o', 'olive');
    await sim.say(h, u, h.feedback, 'Bug: exporting a report crashes the app every time');
    await sim.click(h, await sim.card(h, 'new_feedback'), 'create');
    const other = await sim.db.linkedIssue.findFirstOrThrow({ where: { workspaceId: h.workspaceId } });
    sim.linear.complete(other.externalId);
    await sim.advance(16 * MIN);
    const ask = await sim.card(h, 'live_check');
    assert.match(JSON.stringify(ask), /Is it live yet/);
    await sim.advance(16 * MIN);
    assert.equal((await sim.cards(h, 'live_check')).length, 1, 'one question at a time');
    assert.ok((await sim.click(h, ask, 'later')).ok);
    await sim.advance(60 * MIN);
    assert.equal((await sim.cards(h, 'live_check', 'open')).length, 0, 'not asked again the same day');
    await sim.advance(24 * 60 * MIN);
    const again = await sim.card(h, 'live_check');
    assert.notEqual(again.id, ask.id, 'asked again the next day');
    assert.ok((await sim.click(h, again, 'live')).ok);
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: other.feedbackItemId } })).status, 'shipped');
    assert.equal((await sim.cards(h, 'shipped_reply', 'open')).length, 1, 'the reply to the reporter is ready');
  },
};

export const s36: Scenario = {
  id: 'S36',
  title: 'Jira: a report is filed into the account\'s only project, and a done issue asks "is it live?"',
  async run(sim) {
    const g = await sim.guild();
    const conn = await sim.connect(g, 'jira', 'auto');
    // Connected, no project chosen yet: the only one is used and kept, with its name for the dashboard.
    await sim.db.trackerConnection.update({ where: { id: conn.id }, data: { destination: {} } });
    const u = sim.user(g, 'u-j', 'june');
    await sim.say(g, u, g.feedback, 'Bug: exporting a report crashes the app every time');
    await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    const link = await sim.db.linkedIssue.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(link.identifier, 'HOP-1');
    assert.equal(sim.jira.only().externalId, link.externalId);
    assert.deepEqual((await sim.db.trackerConnection.findUniqueOrThrow({ where: { id: conn.id } })).destination, { id: 'HOP', name: 'Hopper (HOP)' });

    // Jira says done, not live: with no GitHub connection the team is asked.
    sim.jira.complete(link.externalId);
    await sim.advance(16 * MIN);
    assert.equal((await sim.cards(g, 'shipped_reply')).length, 0, 'done is not live');
    assert.ok((await sim.click(g, await sim.card(g, 'live_check'), 'live')).ok);
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: link.feedbackItemId } })).status, 'shipped');
    assert.equal((await sim.cards(g, 'shipped_reply', 'open')).length, 1, 'the reply to the reporter is ready');

    // A project with a required field refuses new issues: automatic filing leaves the report in the
    // Inbox as a card, and the card's button shows Jira's error until the project accepts it.
    await sim.db.trackerConnection.update({ where: { id: conn.id }, data: { alwaysCreate: true } });
    sim.jira.rejectCreate = 'Jira API error (400): {"errorMessages":[],"errors":{"customfield_10011":"Epic Name is required."}}';
    await sim.say(g, sim.user(g, 'u-k', 'kai'), g.feedback, 'Bug: the calendar view shows every meeting one hour late after the daylight saving change');
    assert.equal(sim.jira.issues.size, 1, 'nothing filed');
    const refused = await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    assert.equal(refused.ok, false);
    assert.match(refused.message, /Epic Name is required/);
    sim.jira.rejectCreate = null;
    assert.ok((await sim.click(g, await sim.card(g, 'new_feedback'), 'create')).ok, 'filed once the project accepts it');
    assert.equal(sim.jira.issues.size, 2);
  },
};
