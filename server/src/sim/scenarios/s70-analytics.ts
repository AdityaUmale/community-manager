import assert from 'node:assert/strict';
import { analyticsRollup } from '../../core/analyticsRollup';
import { EVENTS, workspaceActor } from '../../core/analytics';
import { onReaction } from '../../core/answer';
import { deleteAllWorkspaceData } from '../../core/workspace';
import type { Scenario } from '../types';
import { BUG_A } from './s05-feedback';

const QUESTION = 'What is the default number of retries for a job, and is the backoff exponential?';

export const s70: Scenario = {
  id: 'S70',
  title: 'Product events: the funnel and outcomes are recorded, with nothing a person wrote',
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    await sim.connect(g, 'linear', 'linear_completed');
    const nina = sim.user(g, 'u-nina', 'nina');
    await sim.say(g, nina, g.help, QUESTION);
    await sim.say(g, nina, g.feedback, BUG_A);
    const clicked = await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    assert.ok(clicked.ok, clicked.message);
    const answerPost = await sim.db.outboundMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, purpose: 'answer', status: 'sent' } });
    await onReaction(sim.ctx, g.communityId, answerPost.platformMessageId!, '👍', 1);

    const ws = g.workspaceId;
    const one = (event: string) => {
      const found = sim.analytics.named(event, ws);
      assert.equal(found.length, 1, `one ${event} event, found ${found.length}`);
      return found[0];
    };
    one('workspace_created');
    assert.equal(one('community_connected').properties.platform, 'discord');
    assert.equal(one('knowledge_ingestion_completed').properties.source_kind, 'docs_site');
    assert.deepEqual([one('answer_decided').properties.decision, one('answer_decided').properties.platform], ['posted', 'discord']);
    one('answer_delivered');
    assert.equal(one('answer_rated').properties.rating, 'up');
    assert.deepEqual([one('feedback_captured').properties.kind, one('feedback_captured').properties.platform], ['bug', 'discord']);
    assert.equal(one('issue_created').properties.route, 'approved');
    assert.deepEqual([one('card_actioned').properties.card_kind, one('card_actioned').properties.action, one('card_actioned').properties.surface], ['new_feedback', 'create', 'chat']);

    // Rule: the bot and its workers act as the workspace; no member is ever an actor.
    for (const e of sim.analytics.events) {
      assert.ok(e.event in EVENTS, `${e.event} is in the catalog`);
      assert.equal(e.distinctId, workspaceActor(ws), `${e.event} is sent as the workspace`);
      assert.equal(e.properties.workspace_id, ws);
    }
    // Nothing a person wrote, and no member id or name, leaves the server.
    const sent = JSON.stringify(sim.analytics.events);
    for (const secret of [QUESTION, BUG_A, 'retries', 'dead letter', 'nina', nina]) assert.ok(!sent.includes(secret), `events carry "${secret}"`);

    // The daily rollup reports yesterday's exact counts and the two milestones, once.
    sim.clock.advance(86_400_000);
    await analyticsRollup(sim.ctx);
    await analyticsRollup(sim.ctx);
    const stats = one('workspace_daily_stats').properties;
    // Issue rows take the database's own time, not the simulator's clock, so their count isn't checked here.
    assert.deepEqual([stats.messages, stats.questions, stats.answers_decided, stats.answers_delivered, stats.thumbs_up], [2, 1, 1, 1, 1]);
    assert.equal(one('workspace_setup_completed').properties.community_type, 'software');
    assert.equal(one('workspace_activated').properties.first_value, 'answer');
    assert.deepEqual(sim.analytics.groups.get(ws)?.platforms, ['discord']);
    assert.equal(sim.analytics.groups.get(ws)?.tracker_connected, true);

    // Deleting a workspace's data deletes its events too.
    await deleteAllWorkspaceData(sim.ctx, ws, 'user:u-owner');
    assert.deepEqual(sim.analytics.forgotten, [workspaceActor(ws)]);
    assert.equal(sim.analytics.named('answer_delivered', ws).length, 0);
    assert.equal(sim.analytics.named('workspace_data_deletion_requested').length, 1, 'the request is recorded against the person');
  },
};
