import assert from 'node:assert/strict';
import { addTextSource } from '../../core/ingest';
import { relearnMemories, REVIEW_DUE_REASON, updateMemoryContent } from '../../core/memory';
import { retrieve } from '../../core/retrieval';
import type { Scenario } from '../types';

const DAY = 86_400_000;

export const s33: Scenario = {
  id: 'S33',
  title: 'Short team replies are learned (a bare store link answers later questions), thanks and emoji are not; the writer retries once for what it left out, then holds',
  async run(sim) {
    assert.ok(sim.fakeLlm, 'offline only: it scripts the writer');
    const g = await sim.guild();
    const ws = g.workspaceId;
    const stored = (platformMessageId: string) => sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: ws, platformMessageId } });

    // Nobody can answer it yet, so it goes to the team.
    const q = await sim.say(g, sim.user(g, 'u-ana', 'ana'), g.help, 'Is there an iPhone app?');
    const asked = await stored(q.id);
    assert.equal((await sim.db.answer.findUniqueOrThrow({ where: { messageId: asked.id } })).decision, 'escalated');

    // The founder replies in chat with only the link: learned, with the question as context.
    await sim.say(g, sim.founder, g.help, 'https://apps.apple.com/app/hopper/id6400000001', { replyTo: q.id });
    const learned = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: ws, kind: 'verified_answer' } });
    assert.match(learned.content, /apps\.apple\.com\/app\/hopper\/id6400000001/);
    assert.match(learned.rawQuestion ?? '', /iPhone/, 'the question it answered is kept as context');
    assert.equal(learned.needsReview, false);
    const esc = await sim.db.escalation.findUniqueOrThrow({ where: { messageId: asked.id } });
    assert.equal(esc.status, 'answered');
    assert.equal(esc.memoryId, learned.id);

    // The next member gets the answer from it.
    const q2 = await sim.say(g, sim.user(g, 'u-ben', 'ben'), g.help, 'how do I get the iphone app?');
    const answer = await sim.db.answer.findUniqueOrThrow({ where: { messageId: (await stored(q2.id)).id } });
    assert.equal(answer.decision, 'posted');
    assert.ok((answer.citations as { id: string }[]).some((c) => c.id === `m:${learned.id}`), 'cites the learned link');

    // An emoji teaches nothing, and the question stays open for the team.
    const q3 = await sim.say(g, sim.user(g, 'u-cy', 'cy'), g.help, 'Is there a Linux version?');
    const before = await sim.db.memory.count({ where: { workspaceId: ws } });
    await sim.say(g, sim.founder, g.help, '👍', { replyTo: q3.id });
    assert.equal(await sim.db.memory.count({ where: { workspaceId: ws } }), before, 'nothing learned from an emoji');
    assert.equal((await sim.db.escalation.findUniqueOrThrow({ where: { messageId: (await stored(q3.id)).id } })).status, 'open');

    // A writer that drops "up to" and "per file" gets one retry naming them, and the card keeps them.
    const writes: string[] = [];
    sim.fakeLlm.override('memory_write', (req) => {
      writes.push(req.prompt);
      const retry = req.prompt.includes('LEFT OUT');
      const exportsFact = req.prompt.includes('500 rows');
      let statement = 'The Free plan includes 3 boards.';
      if (exportsFact) statement = retry ? 'Exports can have up to 500 rows per file.' : 'Exports can have 500 rows.';
      return {
        durability: 'durable',
        facts: [{ entity: exportsFact ? 'exports' : 'free_plan', attribute: exportsFact ? 'row_limit' : 'board_limit', scope: '', question: exportsFact ? 'How many rows can an export have?' : 'How many boards does the Free plan include?', statement, keywords: [], validFrom: null, validUntil: null, expectedAt: null, volatile: false }],
      };
    });
    assert.match(await sim.command(g, sim.founder, 'remember', { fact: 'Exports can have up to 500 rows per file.' }), /Saved/);
    assert.equal(writes.length, 2, 'one retry');
    assert.match(writes[1], /"up to"/);
    assert.match(writes[1], /"per file"/);
    const exportsCard = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: ws, entity: 'exports' } });
    assert.equal(exportsCard.content, 'Exports can have up to 500 rows per file.');
    assert.equal(exportsCard.needsReview, false);

    // Missing it again holds the cards for the team, saying what was lost.
    await sim.say(g, sim.founder, g.general, 'The Free plan now includes 3 boards per workspace.');
    assert.equal(writes.length, 4, 'a first try and one retry');
    const held = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: ws, needsReview: true } });
    assert.match(held.changeReason ?? '', /left out what the team wrote: "per workspace"/);
    assert.match(JSON.stringify((await sim.card(g, 'memory_review')).view), /without losing details/);
    sim.fakeLlm.overrides.delete('memory_write');
  },
};

export const s34: Scenario = {
  id: 'S34',
  title: 'Plans are not facts: an ETA is a current card marked PLANNED and never replaces what is true now; a doc section is overridden only while its card is current',
  async run(sim) {
    assert.ok(sim.fakeLlm, 'offline only: it reads the answer prompt');
    const g = await sim.guild();
    const ws = g.workspaceId;

    // What is true now, then a plan about the same thing.
    assert.match(await sim.command(g, sim.founder, 'remember', { fact: 'Dark mode is not available in Hopper yet.' }), /Saved/);
    sim.clock.advance(60_000);
    assert.match(await sim.command(g, sim.founder, 'remember', { fact: 'Dark mode lands on 2026-12-01 for every plan.' }), /Saved/);
    const [current, plan] = await sim.db.memory.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: 'asc' } });
    assert.equal(current.status, 'active', 'a plan never replaces what is true now');
    assert.equal(current.reviewBy, null, 'a stable fact has no review date');
    assert.equal(plan.status, 'active');
    assert.equal(plan.expectedAt?.toISOString().slice(0, 10), '2026-12-01');
    assert.equal(plan.validFrom, null, 'an ETA is not a start date');
    assert.equal(plan.reviewBy?.toISOString().slice(0, 10), '2026-12-15', 'checked again two weeks after its date');

    // It is searched now, not hidden until its date, and the model is told it is a plan.
    assert.ok((await retrieve(sim.ctx, ws, 'is dark mode available?', 10)).evidence.some((e) => e.id === `m:${plan.id}`));
    await sim.say(g, sim.user(g, 'u-dee', 'dee'), g.help, 'When is dark mode coming?');
    const prompt = sim.fakeLlm.calls.filter((c) => c.schemaName === 'answer').at(-1)?.prompt ?? '';
    assert.match(prompt, /PLANNED for 2026-12-01: not released yet/);

    // A doc section counts as overridden only while the card overriding it is current.
    await addTextSource(sim.ctx, ws, '# Themes\n\n## Light theme\n\nHopper ships with a light theme only. There is no dark theme option in settings.');
    await sim.drain();
    const chunk = await sim.db.chunk.findFirstOrThrow({ where: { workspaceId: ws } });
    await sim.db.chunk.update({ where: { id: chunk.id }, data: { overriddenByMemoryId: current.id } });
    const overriddenAt = async () => {
      const e = (await retrieve(sim.ctx, ws, 'light theme dark theme option settings', 10)).evidence.find((x) => x.id === `d:${chunk.id}`);
      assert.ok(e, 'the section is found');
      return e.overriddenAt ?? null;
    };
    assert.ok(await overriddenAt(), 'overridden while the card is current');
    await sim.db.memory.update({ where: { id: current.id }, data: { validUntil: new Date(sim.clock.now().getTime() - 1) } });
    assert.equal(await overriddenAt(), null, 'not after the card ended');
    await sim.db.memory.update({ where: { id: current.id }, data: { validUntil: null, validFrom: new Date(sim.clock.now().getTime() + DAY) } });
    assert.equal(await overriddenAt(), null, 'nor before it starts');
  },
};

export const s35: Scenario = {
  id: 'S35',
  title: 'Review dates: a volatile card is held after its date and asks "Is this still true?" in the inbox; Still true brings it back; edits keep their history; a relearn dry run saves nothing',
  async run(sim) {
    const g = await sim.guild();
    const ws = g.workspaceId;
    const searchIds = async (q: string) => (await retrieve(sim.ctx, ws, q, 10)).evidence.map((e) => e.id);
    const sweep = async () => {
      await sim.queue.enqueue('memory.review_due', {});
      await sim.drain();
    };

    await sim.command(g, sim.founder, 'remember', { fact: 'CSV exports are temporarily limited to 100 rows until the next update.' });
    await sim.command(g, sim.founder, 'remember', { fact: 'The API base URL is https://api.hopper.dev for every plan.' });
    const volatile = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: ws, content: { contains: 'temporarily' } } });
    const stable = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: ws, content: { contains: 'api.hopper.dev' } } });
    assert.equal(volatile.reviewBy?.getTime(), (volatile.sourceAt as Date).getTime() + 30 * DAY, 'checked 30 days after it was said');
    assert.equal(stable.reviewBy, null);

    // Nothing happens before the date.
    sim.clock.advance(29 * DAY);
    await sweep();
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: volatile.id } })).needsReview, false);

    // After it, the card is held, the bot stops using it, and the inbox asks the team.
    sim.clock.advance(2 * DAY);
    await sweep();
    const held = await sim.db.memory.findUniqueOrThrow({ where: { id: volatile.id } });
    assert.equal(held.needsReview, true);
    assert.equal(held.changeReason, REVIEW_DUE_REASON);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: stable.id } })).needsReview, false, 'stable facts never expire');
    assert.ok(!(await searchIds('csv exports rows limit')).includes(`m:${volatile.id}`), 'not searched while on hold');
    const check = await sim.card(g, 'memory_review');
    assert.equal(check.refId, volatile.id);
    assert.match(JSON.stringify(check.view), /Is this still true\?/);
    assert.match(JSON.stringify(check.buttons), /"confirm"/);
    assert.equal(await sim.db.outboundMessage.findUnique({ where: { idempotencyKey: `card:${check.id}` } }), null, 'inbox only');

    // "Still true": used again, and checked again in 30 days.
    const res = await sim.click(g, check, 'confirm');
    assert.ok(res.ok, res.message);
    const kept = await sim.db.memory.findUniqueOrThrow({ where: { id: volatile.id } });
    assert.equal(kept.needsReview, false);
    assert.equal(kept.changeReason, null);
    assert.equal(kept.reviewBy?.getTime(), sim.clock.now().getTime() + 30 * DAY);
    assert.ok((await searchIds('csv exports rows limit')).includes(`m:${volatile.id}`), 'searched again');
    assert.equal((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: check.id } })).status, 'done');

    // Due again: this time the team writes what is true now.
    sim.clock.advance(31 * DAY);
    await sweep();
    const again = await sim.card(g, 'memory_review');
    assert.equal(again.id, check.id, 'the same card opens again');
    assert.ok((await sim.click(g, again, 'rewrite', { text: 'CSV exports are limited to 1000 rows.' })).ok);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: volatile.id } })).status, 'superseded');
    assert.ok(await sim.db.memory.findFirst({ where: { workspaceId: ws, status: 'active', content: { contains: '1000 rows' } } }));

    // An edit keeps where and when it was said, and reads the new text for its key and dates.
    await sim.db.memory.update({ where: { id: stable.id }, data: { validUntil: new Date(sim.clock.now().getTime() + DAY), entity: 'stale_key' } });
    sim.clock.advance(60_000);
    await updateMemoryContent(sim.ctx, ws, stable.id, 'The API base URL is https://api.hopper.dev/v2 for every plan.');
    const edited = await sim.db.memory.findUniqueOrThrow({ where: { id: stable.id } });
    assert.equal(edited.sourceAt?.getTime(), stable.sourceAt?.getTime(), 'when it was said is kept');
    assert.equal(edited.rawContent, stable.rawContent, "the team's first words are kept");
    assert.equal(edited.revisedAt?.getTime(), sim.clock.now().getTime());
    assert.equal(edited.validUntil, null, 'an old end date does not stick');
    assert.equal(edited.entity, 'api_base', 'the key is read again from the new text');

    // A dry run of learning held cards again proposes a change per card and saves nothing.
    // A card held for its review date waits for the team, not the writer.
    const heldReply = await sim.db.memory.create({ data: { workspaceId: ws, kind: 'team_fact', content: 'Teams get 5 seats on the Starter plan.', rawContent: 'Teams get 5 seats on the Starter plan.', needsReview: true, changeReason: 'It is unclear what this refers to' } });
    await sim.db.memory.create({ data: { workspaceId: ws, kind: 'team_fact', content: 'The beta ends this week.', needsReview: true, reviewBy: new Date(sim.clock.now().getTime() - DAY), changeReason: REVIEW_DUE_REASON } });
    const count = await sim.db.memory.count({ where: { workspaceId: ws } });
    const { proposals } = await relearnMemories(sim.ctx, ws, 'held', async () => ({ place: null, repliedTo: null }), { dryRun: true });
    assert.deepEqual(proposals.map((p) => p.id), [heldReply.id]);
    assert.equal(proposals[0].outcome, 'cards');
    assert.match(proposals[0].cards[0].statement, /5 seats/);
    assert.equal(await sim.db.memory.count({ where: { workspaceId: ws } }), count, 'nothing new saved');
    const untouched = await sim.db.memory.findUniqueOrThrow({ where: { id: heldReply.id } });
    assert.equal(untouched.status, 'active');
    assert.equal(untouched.needsReview, true);
  },
};
