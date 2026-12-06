import assert from 'node:assert/strict';
import { outboxTestHooks } from '../../core/outbox';
import { clearMemberCache } from '../../core/workspace';
import type { Sim } from '../harness';
import type { Scenario } from '../types';

/** Small seeded PRNG so a failing run can be replayed from its seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return {
    next() {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 2 ** 32;
    },
    int(lo: number, hi: number) {
      return lo + Math.floor(this.next() * (hi - lo + 1));
    },
    chance(p: number) {
      return this.next() < p;
    },
  };
}

const RUNS = Number(process.env.LOOP_RUNS ?? 200);
const MIN = 60_000;

/**
 * Phase 6 property test. Each run randomises reporters, threads, departures,
 * opt-outs, deleted originals, the tracker rule, draft/published release order,
 * duplicate watcher runs and crash points, then asserts:
 *  (a) exactly one posted message per (item, thread) once released and approved
 *  (b) zero shipped messages before release
 *  (c) every eligible reporter mentioned exactly once in their thread's message
 *  (d) no opted-out or departed user is ever mentioned
 *  (e) no message is ever sent twice
 */
async function oneRun(sim: Sim, seed: number): Promise<void> {
  const r = rng(seed);
  const g = await sim.guild(`Loop${seed}`, {}, `g-loop-${seed}`);
  let rule: 'github_release' | 'linear_completed' | 'linear_completed_with_label';
  if (r.chance(0.5)) rule = 'github_release';
  else if (r.chance(0.5)) rule = 'linear_completed';
  else rule = 'linear_completed_with_label';
  const provider = rule === 'github_release' ? 'github' : 'linear';
  const backend = provider === 'github' ? sim.github : sim.linear;
  await sim.connect(g, provider, rule, rule === 'linear_completed_with_label' ? 'released' : null);
  const tag = `run${seed}`;
  const text = (extra: string) => `Bug ${tag}: dead letter replay only replays 100 jobs and the rest stay stuck ${extra}`;

  // Threads: forum posts or channel messages; each with 1–3 reporters.
  const nThreads = r.int(1, 3);
  const reporters: { userId: string; threadKey: string }[] = [];
  let first = true;
  let userN = 0;
  for (let t = 0; t < nThreads; t++) {
    const nRep = r.int(1, 3);
    const opener = sim.user(g, `u-${seed}-${userN++}`);
    let threadKey: string;
    if (r.chance(0.5)) {
      const post = await sim.sayInForum(g, opener, `thread ${t}`, text(`t${t} opener`));
      threadKey = post.id;
      for (let k = 1; k < nRep; k++) {
        const u = sim.user(g, `u-${seed}-${userN++}`);
        await sim.say(g, u, post.id, text(`t${t} reply ${k}`));
        reporters.push({ userId: u, threadKey });
      }
    } else {
      const channelId = [g.feedback, g.general, g.help][t % 3];
      const msg = await sim.say(g, opener, channelId, text(`t${t} channel`));
      threadKey = `channel:${channelId}:${msg.id}`;
      // Extra reporters in a channel thread are separate channel messages → separate threads.
    }
    reporters.push({ userId: opener, threadKey });
    if (first) {
      first = false;
      const card = await sim.card(g, 'new_feedback');
      const res = await sim.click(g, card, 'create');
      assert.ok(res.ok, `create failed: ${res.message}`);
    }
  }
  const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
  const reports = await sim.db.feedbackReport.findMany({ where: { feedbackItemId: item.id } });
  const threadKeys = [...new Set(reports.map((x) => x.threadKey))];
  assert.equal(await sim.db.feedbackItem.count({ where: { workspaceId: g.workspaceId } }), 1, 'all reports merged into one item');

  // Departures, opt-outs, deleted originals.
  const excluded = new Set<string>();
  for (const rep of reports) {
    if (r.chance(0.15)) {
      sim.discord.removeMember(g.guildId, rep.authorId);
      excluded.add(rep.authorId);
    } else if (r.chance(0.15)) {
      await sim.command(g, rep.authorId, 'optout');
      excluded.add(rep.authorId);
    }
    if (r.chance(0.15)) sim.discord.deleteMessage(rep.platformMessageId);
  }
  clearMemberCache();

  // Before release: progress the tracker part-way and run the watcher several times.
  const link = await sim.db.linkedIssue.findUniqueOrThrow({ where: { feedbackItemId: item.id } });
  const issue = backend.issues.get(link.externalId)!;
  if (rule === 'github_release') {
    backend.commit(`${tag}-a`);
    backend.release(`${tag}-old`, `${tag}-a`);
    backend.complete(issue.externalId, { sha: `${tag}-fix` });
    if (r.chance(0.5)) backend.release(`${tag}-draft`, `${tag}-later`, { draft: true });
  } else if (rule === 'linear_completed_with_label') {
    backend.complete(issue.externalId);
  }
  for (let i = r.int(1, 3); i > 0; i--) await sim.advance(16 * MIN);
  const shippedBefore = sim.publicIn(g).filter((p) => /shipped|released/i.test(p.content));
  assert.equal(shippedBefore.length, 0, '(b) nothing before release');
  assert.equal((await sim.cards(g, 'shipped_reply')).length, 0, '(b) no notice before release');

  // Release.
  if (rule === 'github_release') {
    if (backend.releases.some((x) => x.tag === `${tag}-draft`)) backend.publishDraft(`${tag}-draft`);
    else backend.release(`${tag}-new`, `${tag}-later`);
  } else if (rule === 'linear_completed_with_label') {
    backend.label(issue.externalId, 'released');
  } else {
    backend.complete(issue.externalId);
  }
  // Duplicate watcher runs in the same tick.
  sim.clock.advance(16 * MIN);
  for (let i = r.int(1, 3); i > 0; i--) await sim.queue.enqueue('ship.check_due', {});
  await sim.drain();

  // Crash points: Discord accepts but the process dies before recording, for some sends.
  const crashBudget = r.int(0, 2);
  let crashes = 0;
  outboxTestHooks.afterPlatformSend = (row) => {
    if (row.purpose === 'shipped' && crashes < crashBudget && r.chance(0.6)) {
      crashes++;
      throw new Error('crash after send');
    }
  };
  try {
    const cards = await sim.cards(g, 'shipped_reply', 'open');
    assert.equal(cards.length, threadKeys.length, 'one card per thread');
    for (const card of cards) {
      await sim.click(g, card, 'post');
      if (r.chance(0.3)) await sim.click(g, card, 'post'); // double click
    }
    await sim.drain();
  } finally {
    outboxTestHooks.afterPlatformSend = undefined;
  }

  const shipped = sim.publicIn(g).filter((p) => /shipped|released/i.test(p.content));
  // (e) no message sent twice
  assert.equal(new Set(shipped.map((p) => p.nonce)).size, shipped.length, '(e) no duplicate sends');
  // (a) exactly one per thread
  assert.equal(shipped.length, threadKeys.length, `(a) one message per thread: ${shipped.length} vs ${threadKeys.length}`);
  const notices = await sim.db.shippedNotice.findMany({ where: { feedbackItemId: item.id } });
  assert.ok(notices.every((n) => n.status === 'posted'), '(a) every notice posted');
  for (const n of notices) {
    const out = await sim.db.outboundMessage.findUniqueOrThrow({ where: { id: n.outboundId! } });
    const msg = shipped.find((p) => p.id === out.platformMessageId);
    assert.ok(msg, '(a) notice maps to a posted message');
    const expected = [...new Set(reports.filter((x) => x.threadKey === n.threadKey).map((x) => x.authorId))].filter((u) => !excluded.has(u)).sort();
    // (c) eligible reporters mentioned exactly once; (d) excluded never
    assert.deepEqual([...msg!.pinged].sort(), expected, '(c) eligible reporters pinged');
    for (const u of expected) assert.equal(msg!.content.split(`<@${u}>`).length - 1, 1, '(c) mentioned exactly once');
    for (const u of excluded) assert.ok(!msg!.content.includes(`<@${u}>`), '(d) excluded user never mentioned');
  }
  assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'closed');
}

export const loopProperty: Scenario = {
  id: 'LOOP',
  title: `Loop property test (${RUNS} randomized runs)`,
  async run(sim) {
    for (let seed = 1; seed <= RUNS; seed++) {
      try {
        await oneRun(sim, seed);
      } catch (err) {
        throw new Error(`seed ${seed}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  },
};
