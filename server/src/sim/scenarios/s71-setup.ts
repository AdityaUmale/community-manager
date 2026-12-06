import assert from 'node:assert/strict';
import type { Email } from '../../adapters/email/smtp';
import { env } from '../../config/env';
import { limits } from '../../config/limits';
import { alertSignUp, sendOperatorDigest } from '../../core/operator';
import type { Scenario } from '../types';

const HOUR = 3_600_000;

export const s71: Scenario = {
  id: 'S71',
  title: 'Stalled setup: the bot says it isn’t answering yet, reminds the team in private, and the operator hears about sign-ups',
  async run(sim) {
    const tg = sim.telegram;
    // Connected with no docs: the founder is told at once, in their private chat, what's left.
    const t = await sim.telegramGroup('Stalled TG');
    const said = tg.last(t.founderChat).text;
    assert.match(said, /Connected to Stalled TG/);
    assert.match(said, /not answering anyone yet\. One step is left: add your docs\./);
    assert.ok(said.includes(`/setup/${t.workspaceId}`), 'with the link to the wizard');
    assert.equal((await sim.cards(t, 'setup_notice')).length, 0, 'no reminder while they may still be in the wizard');

    // Still unfinished a while later: one card where only the team reads, nothing in the group.
    await sim.advance(limits.setupNudgeDelayMs + 1_000);
    const cards = await sim.cards(t, 'setup_notice', 'open');
    assert.equal(cards.length, 1, 'one reminder card');
    const sent = await sim.tgCard(t, cards[0]);
    assert.match(sent.text, /Setup isn’t finished/);
    assert.equal(tg.inChat(t.chatId).length, 0, 'nothing is said where members read');
    await sim.tgPress(sim.founderTg, sent, 'Dismiss');
    assert.equal((await sim.cards(t, 'setup_notice', 'open')).length, 0, 'the card can be dismissed');

    // A workspace that finished setup in time is left alone.
    const ready = await sim.telegramGroup('Ready TG');
    await sim.docsSource(ready);
    assert.match(tg.inChat(ready.founderChat).find((m) => m.text.includes('Connected to Ready TG'))?.text ?? '', /not answering anyone yet/, 'docs came after connecting');
    await sim.advance(limits.setupNudgeDelayMs + 1_000);
    assert.equal((await sim.cards(ready, 'setup_notice')).length, 0, 'no reminder once setup is done');

    // A server nobody has opened a dashboard for gets none: the link would lead nowhere.
    const lonely = await sim.guild('Lonely');
    await sim.advance(limits.setupNudgeDelayMs + 1_000);
    assert.equal((await sim.cards(lonely, 'setup_notice')).length, 0);

    // The operator: an email per sign-up, and a daily summary of who is where.
    const emails: Email[] = [];
    const operator = env.OPERATOR_EMAIL;
    sim.ctx.mailer = { send: async (email) => void emails.push(email) };
    env.OPERATOR_EMAIL = 'operator@example.com';
    try {
      const now = sim.clock.now().getTime();
      await sim.db.user.create({ data: { id: 'u-jo', name: 'Jo New', email: 'jo@example.com', createdAt: new Date(now - HOUR) } });
      await sim.db.user.create({ data: { id: 'u-op', name: 'The Operator', email: 'operator@example.com', createdAt: new Date(now - HOUR) } });
      await sim.db.user.update({ where: { id: 'dash-founder' }, data: { createdAt: new Date(now - 30 * HOUR) } });
      await alertSignUp(sim.ctx, 'u-jo', 'google');
      await alertSignUp(sim.ctx, 'u-op', 'google');
      assert.equal(emails.length, 1, "the operator's own account isn't reported");
      assert.equal(emails[0].to, 'operator@example.com');
      assert.match(emails[0].subject, /New Folktender sign-up: Jo New/);
      assert.match(emails[0].text, /jo@example\.com/);

      assert.equal(await sendOperatorDigest(sim.ctx), 2, 'one new account and one stalled');
      const digest = emails[1].text;
      assert.match(emails[1].subject, /1 new sign-up, 1 stalled/);
      assert.match(digest, /Jo New \(jo@example\.com\)\n {2}No workspace yet\./);
      assert.ok(!digest.includes('The Operator'));
      assert.match(digest, /still not set up \(1\):\n\nAditya \(founder@example\.com\)/);
      assert.match(digest, /Stalled TG \(telegram\): still needs docs\./);
      assert.match(digest, /Ready TG \(telegram\): set up\./);

      // A day with nobody new and nobody stalled sends nothing.
      sim.clock.advance(3 * 24 * HOUR);
      assert.equal(await sendOperatorDigest(sim.ctx), 0);
      assert.equal(emails.length, 2);
      // And without an address, nothing is sent at all.
      env.OPERATOR_EMAIL = undefined;
      await alertSignUp(sim.ctx, 'u-jo', 'google');
      assert.equal(emails.length, 2);
    } finally {
      env.OPERATOR_EMAIL = operator;
      sim.ctx.mailer = undefined;
    }
  },
};
