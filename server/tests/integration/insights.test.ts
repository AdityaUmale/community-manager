import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/api/app';
import { workspaceActivity } from '../../src/core/activity';
import { embedQuestions, workspaceInsights } from '../../src/core/insights';
import { Sim, type GuildFixture } from '../../src/sim/harness';

let sim: Sim;
let g: GuildFixture;
const DAY = 86_400_000;
const as = (id: string) => ({ 'x-test-discord-id': id });
let n = 0;

beforeEach(async () => {
  sim = await Sim.create('offline');
  g = await sim.guild('Hopper', {}, 'g-insights');
  n = 0;
});

/** A member's question `daysAgo` days back, with the bot's decision on it. */
async function question(text: string, daysAgo: number, decision: 'posted' | 'escalated' | 'silent' = 'escalated', author = `u-${n}`) {
  n++;
  const m = await sim.db.communityMessage.create({
    data: {
      workspaceId: g.workspaceId,
      communityId: g.communityId,
      platformMessageId: `q-${n}`,
      channelId: g.help,
      authorId: author,
      authorName: author,
      content: text,
      classification: 'question',
      isQuestion: true,
      postedAt: new Date(sim.clock.now().getTime() - daysAgo * DAY),
    },
  });
  const answer = await sim.db.answer.create({ data: { workspaceId: g.workspaceId, messageId: m.id, decision, createdAt: m.postedAt } });
  return { message: m, answer };
}

async function report(itemId: string, author: string, daysAgo = 1) {
  n++;
  await sim.db.feedbackReport.create({
    data: {
      workspaceId: g.workspaceId,
      communityId: g.communityId,
      feedbackItemId: itemId,
      messageId: `m-${n}`,
      platformMessageId: `r-${n}`,
      authorId: author,
      authorName: author,
      channelId: g.feedback,
      threadKey: `t-${n}`,
      messageUrl: 'https://discord.com/channels/1/2/3',
      quote: 'it breaks',
      createdAt: new Date(sim.clock.now().getTime() - daysAgo * DAY),
    },
  });
}

describe('insights on the Overview', () => {
  it('groups repeated questions into topics, says which are rising, and lists doc gaps', async () => {
    await question('Is there an Android app for Hopper?', 2);
    await question('Is there an Android app for Hopper yet?', 3);
    await question('Hopper Android app available?', 40); // the period before 30 days
    await question('Does Hopper support SAML SSO login?', 1, 'posted');
    await question('Does Hopper support SAML SSO login with Okta?', 5, 'posted');
    await question('What colour is the logo?', 1);

    const before = await workspaceInsights(sim.ctx, g.workspaceId, '30d');
    expect(before.topicsPending).toBe(6);
    expect(before.topics).toEqual([]);
    // Before grouping, each unanswered question is its own gap.
    expect(before.actions.docGaps).toHaveLength(3);
    expect(await embedQuestions(sim.ctx, g.workspaceId)).toBe(6);

    const month = await workspaceInsights(sim.ctx, g.workspaceId, '30d');
    expect(month.topicsPending).toBe(0);
    // Two each this month; SSO is new, so it rose more and comes first.
    expect(month.topics.map((t) => [t.count, t.previous])).toEqual([
      [2, 0],
      [2, 1],
    ]);
    expect(month.topics[0].example).toMatch(/SAML/);
    expect(month.topics[1].example).toMatch(/Android/);
    // What a topic's share is of: every member question in the period, repeated or not.
    expect(month.totals.questions).toBeGreaterThanOrEqual(4);
    // The bot didn't answer the Android questions or the logo one; it answered SSO.
    expect(month.actions.docGaps.map((t) => [t.count, /Android/.test(t.example)])).toEqual([
      [2, true],
      [1, false],
    ]);
    // A question the team answered isn't a gap any more.
    const logo = await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, content: 'What colour is the logo?' } });
    await sim.db.escalation.create({ data: { workspaceId: g.workspaceId, messageId: logo.id, status: 'answered' } });
    expect((await workspaceInsights(sim.ctx, g.workspaceId, '30d')).actions.docGaps).toHaveLength(1);
    // All time has no period before it.
    expect((await workspaceInsights(sim.ctx, g.workspaceId, 'all')).topics[0]).toMatchObject({ count: 3, previous: null });
  });

  it('lists voted-down answers, the most-reported items, shipped items nobody was told about, and overdue questions', async () => {
    const { answer: bad } = await question('How do I reset my password?', 2, 'posted');
    await sim.db.answer.update({ where: { id: bad.id }, data: { thumbsDown: 2 } });
    const { answer: fixed } = await question('How do I delete my account?', 2, 'posted');
    await sim.db.answer.update({ where: { id: fixed.id }, data: { thumbsDown: 1 } });
    await sim.db.memory.create({ data: { workspaceId: g.workspaceId, kind: 'correction', content: 'Settings → Account → Delete.', answerId: fixed.id } });

    const item = (number: number, kind: 'bug' | 'request', status: 'pending_approval' | 'tracked' | 'shipped', reporterCount = 0) =>
      sim.db.feedbackItem.create({ data: { workspaceId: g.workspaceId, number, kind, title: `Item ${number}`, summary: '', status, reporterCount } });
    const dark = await item(1, 'request', 'tracked');
    const crash = await item(2, 'bug', 'pending_approval');
    const shipped = await item(3, 'request', 'shipped', 2);
    const announced = await item(4, 'bug', 'shipped', 1);
    for (const who of ['a', 'b', 'c']) await report(dark.id, who);
    await report(dark.id, 'a'); // the same person twice counts once
    await report(crash.id, 'd');
    await report(crash.id, 'e', 45); // outside the period
    await sim.db.shippedNotice.create({ data: { workspaceId: g.workspaceId, communityId: g.communityId, feedbackItemId: announced.id, threadKey: 'x', channelId: g.feedback, mentionUserIds: [], draftText: 'It shipped', status: 'posted' } });

    const { message: old } = await question('Is there a CLI for Windows?', 3);
    await sim.db.escalation.create({ data: { workspaceId: g.workspaceId, messageId: old.id, status: 'open', createdAt: new Date(sim.clock.now().getTime() - 3 * DAY) } });
    const { message: fresh } = await question('Is there a CLI for Linux?', 0);
    await sim.db.escalation.create({ data: { workspaceId: g.workspaceId, messageId: fresh.id, status: 'open' } });

    const month = await workspaceInsights(sim.ctx, g.workspaceId, '30d');
    expect(month.actions.downvoted).toEqual([expect.objectContaining({ answerId: bad.id, question: 'How do I reset my password?', thumbsDown: 2 })]);
    expect(month.actions.mostReported.map((i) => [i.number, i.people, i.status])).toEqual([
      [1, 3, 'tracked'],
      [2, 1, 'pending_approval'],
    ]);
    // A row's share is of the people who reported anything in the period, each once per item.
    expect(month.totals.reports).toBe(4);
    expect(month.actions.shippedUntold.map((i) => i.itemId)).toEqual([shipped.id]);
    expect(month.actions.waiting.count).toBe(1);
  });

  it('is served per workspace, for its team, and queues grouping for new questions', async () => {
    const app = createApp({ ctx: sim.ctx });
    await question('Is there an Android app for Hopper?', 1);
    const res = await request(app).get(`/api/w/${g.workspaceId}/insights?period=7d`).set(as(sim.founder)).expect(200);
    expect(res.body).toMatchObject({ period: '7d', topicsPending: 1 });
    await request(app).get(`/api/w/${g.workspaceId}/insights?period=1y`).set(as(sim.founder)).expect(400);
    await request(app).get(`/api/w/${g.workspaceId}/insights`).set(as('u-stranger')).expect(403);
    await sim.drain();
    expect((await request(app).get(`/api/w/${g.workspaceId}/insights?period=7d`).set(as(sim.founder)).expect(200)).body.topicsPending).toBe(0);
  });
});

describe('activity chart on the Overview', () => {
  async function item(number: number, kind: 'bug' | 'request') {
    return sim.db.feedbackItem.create({ data: { workspaceId: g.workspaceId, number, kind, title: `Item ${number}`, summary: '', status: 'tracked' } });
  }

  it('counts questions by how they ended and reports by kind, per day, with the period before', async () => {
    await question('How do I export to CSV?', 1, 'posted');
    const byTeam = await question('Is SSO on the Team plan?', 2);
    await sim.db.escalation.create({ data: { workspaceId: g.workspaceId, messageId: byTeam.message.id, status: 'answered' } });
    const taught = await question('Where is the API key?', 1);
    await sim.db.memory.create({ data: { workspaceId: g.workspaceId, kind: 'correction', content: 'Settings → API.', answerId: taught.answer.id } });
    await question('Does it run on Windows?', 3, 'silent');
    // A "thanks" isn't a question, as on the Answers page.
    const thanks = await question('thanks!', 1, 'silent');
    await sim.db.answer.update({ where: { id: thanks.answer.id }, data: { reason: 'acknowledgement' } });
    await question('Is there a Ruby SDK?', 10);
    const [bug, idea] = [await item(1, 'bug'), await item(2, 'request')];
    await report(bug.id, 'u-a', 1);
    await report(idea.id, 'u-b', 2);
    await report(bug.id, 'u-c', 9);

    const week = await workspaceActivity(sim.ctx, g.workspaceId, '7d', 'UTC');
    expect(week).toMatchObject({ bucket: 'day', tz: 'UTC' });
    expect(week.points).toHaveLength(7);
    expect(week.points.at(-1)!.start).toBe(sim.clock.now().toISOString().slice(0, 10));
    expect(week.totals).toEqual({ bot: 1, team: 2, unanswered: 1, problems: 1, requests: 1 });
    expect(week.previous).toEqual({ bot: 0, team: 0, unanswered: 1, problems: 1, requests: 0 });
    // The days add up to the totals.
    const sum = (k: 'bot' | 'team' | 'unanswered' | 'problems' | 'requests') => week.points.reduce((n, p) => n + p[k], 0);
    expect([sum('bot'), sum('team'), sum('unanswered'), sum('problems'), sum('requests')]).toEqual([1, 2, 1, 1, 1]);

    // 90 days go by week; all time picks its bucket from the span and has no period before.
    const quarter = await workspaceActivity(sim.ctx, g.workspaceId, '90d', 'UTC');
    expect(quarter.bucket).toBe('week');
    expect(quarter.points.length).toBeGreaterThanOrEqual(13);
    expect(new Date(`${quarter.points[0].start}T00:00:00Z`).getUTCDay()).toBe(1);
    // A week the period only partly covers says how many of its days count.
    expect(quarter.points.reduce((n, p) => n + p.days, 0)).toBe(90);
    expect(week.points.every((p) => p.days === 1)).toBe(true);
    const all = await workspaceActivity(sim.ctx, g.workspaceId, 'all', 'UTC');
    expect(all).toMatchObject({ bucket: 'day', previous: null, first: all.points[0].start });
    expect(all.points).toHaveLength(11);
    expect(all.totals).toEqual({ bot: 1, team: 2, unanswered: 2, problems: 2, requests: 1 });
  });

  it('is empty for a new workspace, falls back to UTC for an unknown timezone, and is served to the team only', async () => {
    const app = createApp({ ctx: sim.ctx });
    const res = await request(app).get(`/api/w/${g.workspaceId}/activity?period=all&tz=Mars/Olympus_Mons`).set(as(sim.founder)).expect(200);
    expect(res.body).toMatchObject({ period: 'all', bucket: 'day', tz: 'UTC', totals: { bot: 0, team: 0, unanswered: 0, problems: 0, requests: 0 } });
    expect(res.body.points).toHaveLength(1);
    expect((await request(app).get(`/api/w/${g.workspaceId}/activity?tz=Asia/Kolkata`).set(as(sim.founder)).expect(200)).body).toMatchObject({ period: '30d', tz: 'Asia/Kolkata' });
    await request(app).get(`/api/w/${g.workspaceId}/activity?period=1y`).set(as(sim.founder)).expect(400);
    await request(app).get(`/api/w/${g.workspaceId}/activity`).set(as('u-stranger')).expect(403);
  });
});
