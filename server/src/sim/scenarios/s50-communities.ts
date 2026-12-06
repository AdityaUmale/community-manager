import assert from 'node:assert/strict';
import { deleteArea, saveArea, setSourceArea } from '../../core/areas';
import { getCommunity } from '../../core/community';
import { addTextSource } from '../../core/ingest';
import { onMessageEdited } from '../../core/intake';
import { relearnMemories } from '../../core/memory';
import { declineItem } from '../../core/shipping';
import { retrieve } from '../../core/retrieval';
import { updateSettings } from '../../core/workspace';
import type { Scenario } from '../types';

/** Community types and areas (docs/communities-plan.md C4, § 3 and § 6.6). */

export const s50: Scenario = {
  id: 'S50',
  title: 'A course without a tracker: Done sends the team’s outcome line to everyone who asked, in their thread',
  async run(sim) {
    const g = await sim.guild();
    await updateSettings(sim.ctx, g.workspaceId, { communityType: 'course' });
    const [a, b] = [sim.user(g, 'u-ana', 'ana'), sim.user(g, 'u-ben', 'ben')];
    // A vague report gets the course's question, not "your app version and OS".
    await sim.say(g, a, g.help, 'portal broken again');
    const ask = sim.publicIn(g, g.help).at(-1)?.content ?? '';
    assert.match(ask, /what were you trying to do/i, 'asks what happened');
    assert.doesNotMatch(ask, /app version|\bOS\b/, 'no software words for a course');

    const report = await sim.say(g, b, g.help, 'the replay for week two is broken, the audio stops after ten minutes');
    const card = await sim.card(g, 'new_feedback');
    assert.match((card.view as { title: string }).title, /Problem/, 'a course sees "Problem", not "Bug"');
    const buttons = ((card.buttons ?? []) as { action: string }[]).map((x) => x.action);
    assert.deepEqual(buttons, ['done', 'decline', 'skip'], 'no tracker: Done, Decline, Skip');

    const empty = await sim.click(g, card, 'done', { outcome: '  ' });
    assert.equal(empty.ok, false, 'Done needs an outcome line');
    const done = await sim.click(g, card, 'done', { outcome: 'The week two replay is fixed, audio and all.' });
    assert.ok(done.ok, done.message);
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(item.status, 'shipped');
    assert.equal(item.outcome, 'The week two replay is fixed, audio and all.');

    // The reply is the team's own line, approve-first.
    const notice = await sim.db.shippedNotice.findFirstOrThrow({ where: { feedbackItemId: item.id } });
    assert.equal(notice.draftText, 'The week two replay is fixed, audio and all.');
    const replyCard = await sim.card(g, 'shipped_reply');
    assert.match((replyCard.view as { title: string }).title, /^Done:/, 'a course is "Done", not "Shipped"');
    assert.ok((await sim.click(g, replyCard, 'post')).ok);
    const posted = sim.publicIn(g).find((p) => p.replyTo === report.id && /week two replay is fixed/.test(p.content));
    assert.ok(posted, 'posted in the reporter’s thread');
    assert.ok(posted.pinged.includes(b), 'mentions the reporter');
  },
};

export const s51: Scenario = {
  id: 'S51',
  title: 'Decline: a reason is sent to everyone who asked; no reason tells nobody',
  async run(sim) {
    const g = await sim.guild();
    await updateSettings(sim.ctx, g.workspaceId, { communityType: 'club' });
    const u = sim.user(g, 'u-sam', 'sam');
    await sim.say(g, u, g.help, 'would love a sunday trail run once a month for the slower group');
    await sim.say(g, u, g.help, 'can we get club shirts in a women’s cut please, the current ones are huge');
    const [first, second] = await sim.db.feedbackItem.findMany({ where: { workspaceId: g.workspaceId }, orderBy: { number: 'asc' } });
    const [cardA, cardB] = await sim.cards(g, 'new_feedback');
    const before = sim.publicIn(g).length;

    assert.ok((await sim.click(g, cardA.refId === first.id ? cardA : cardB, 'decline', { reason: '' })).ok);
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: first.id } })).status, 'closed');
    assert.ok((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: first.id } })).declinedAt, 'marked declined');
    assert.equal(await sim.db.shippedNotice.count({ where: { feedbackItemId: first.id } }), 0, 'no reason: nobody is told');

    assert.ok((await sim.click(g, cardA.refId === second.id ? cardA : cardB, 'decline', { reason: 'Our supplier only makes one cut this year.' })).ok);
    const notice = await sim.db.shippedNotice.findFirstOrThrow({ where: { feedbackItemId: second.id } });
    assert.match(notice.draftText, /decided not to go ahead with it: Our supplier only makes one cut this year\./);
    const replyCard = await sim.card(g, 'shipped_reply');
    assert.match((replyCard.view as { title: string }).title, /^Declined:/);
    assert.ok((await sim.click(g, replyCard, 'post')).ok);
    assert.equal(sim.publicIn(g).length, before + 1, 'one reply, for the declined item with a reason');
  },
};

export const s52: Scenario = {
  id: 'S52',
  title: 'Web3: a posted seed phrase is never stored or read by a model, and the member is told to delete it',
  async run(sim) {
    const g = await sim.guild();
    await updateSettings(sim.ctx, g.workspaceId, { communityType: 'web3' });
    const u = sim.user(g, 'u-kofi', 'kofi');
    const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    const msg = await sim.say(g, u, g.help, `my wallet got drained, here is my seed phrase can you check: ${phrase}`);
    const stored = await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: msg.id } });
    assert.doesNotMatch(stored.content, /abandon ability/, 'the phrase is removed before storing');
    assert.match(stored.content, /\[seed phrase removed\]/);
    assert.equal(stored.classifiedAt, null, 'not classified, so no model reads it');
    const replies = sim.publicIn(g).filter((p) => p.replyTo === msg.id);
    assert.equal(replies.length, 1, 'one reply: the warning');
    assert.match(replies[0].content, /delete that message/i);
    assert.doesNotMatch(replies[0].content, /abandon/);

    // A software community keeps today's behavior: nothing is removed.
    const h = await sim.guild('Plainsoft');
    const v = sim.user(h, 'u-lena', 'lena');
    const other = await sim.say(h, v, h.help, `my seed phrase is ${phrase}`);
    const kept = await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: h.workspaceId, platformMessageId: other.id } });
    assert.match(kept.content, /abandon ability/, 'only web3 communities remove it');
  },
};

export const s53: Scenario = {
  id: 'S53',
  title: 'Areas: a members-only fact, doc or request is never used in an open channel, and deleting the area keeps it hidden',
  async run(sim) {
    const g = await sim.guild();
    await updateSettings(sim.ctx, g.workspaceId, { communityType: 'creator', answerChannelIds: [g.help, g.forum, g.general] });
    // Without areas the filter changes nothing: an area nobody uses returns the same evidence as none.
    await sim.docsSource(g);
    const open = await retrieve(sim.ctx, g.workspaceId, 'how do retries work', 10, null);
    const unused = await retrieve(sim.ctx, g.workspaceId, 'how do retries work', 10, '00000000-0000-0000-0000-000000000000');
    assert.deepEqual(unused.evidence.map((e) => e.id), open.evidence.map((e) => e.id), 'no areas: identical results');

    const area = await saveArea(sim.ctx, g.workspaceId, { name: 'Members', channels: [{ communityId: g.communityId, channelId: g.general }] });
    // The team announces a members-only perk in the members channel.
    await sim.say(g, sim.founder, g.general, 'The members discount code is now FRIENDS20 for the shop');
    const memory = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: g.workspaceId, content: { contains: 'FRIENDS20' } } });
    assert.equal(memory.areaId, area.id, 'learned in the members area');
    const ids = async (areaId: string | null) => (await retrieve(sim.ctx, g.workspaceId, 'members discount code shop', 10, areaId)).evidence.map((e) => e.id);
    assert.ok(!(await ids(null)).includes(`m:${memory.id}`), 'an open channel never sees it');
    assert.ok((await ids(area.id)).includes(`m:${memory.id}`), 'the members channel does');

    // A member asking in the open channel never gets the code.
    const q = await sim.say(g, sim.user(g, 'u-ola', 'ola'), g.help, 'what is the members discount code for the shop?');
    for (const p of sim.publicIn(g).filter((x) => x.replyTo === q.id)) assert.doesNotMatch(p.content, /FRIENDS20/);

    // The same request from both places stays two items.
    const report = 'the shop checkout is broken, it fails when I add the apron';
    await sim.say(g, sim.user(g, 'u-ina', 'ina'), g.general, report);
    await sim.say(g, sim.user(g, 'u-tom', 'tom'), g.help, report);
    const items = await sim.db.feedbackItem.findMany({ where: { workspaceId: g.workspaceId }, orderBy: { number: 'asc' } });
    assert.equal(items.length, 2, 'no merge across areas');
    assert.deepEqual(items.map((i) => i.areaId), [area.id, null]);

    // A source put in the area leaves the open channel's results.
    const source = await sim.db.source.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.ok(await setSourceArea(sim.ctx, g.workspaceId, source.id, area.id));
    assert.equal(await sim.db.chunk.count({ where: { workspaceId: g.workspaceId, areaId: null } }), 0, 'every chunk moved with its source');
    assert.equal((await retrieve(sim.ctx, g.workspaceId, 'how do retries work', 10, null)).evidence.filter((e) => e.kind === 'doc').length, 0);

    // Deleting the area frees its channel but what it held stays hidden.
    assert.ok(await deleteArea(sim.ctx, g.workspaceId, area.id));
    assert.equal(await sim.db.areaChannel.count({ where: { workspaceId: g.workspaceId } }), 0);
    assert.ok(!(await ids(null)).includes(`m:${memory.id}`), 'never public after the area is gone');
  },
};

export const s54: Scenario = {
  id: 'S54',
  title: 'A team post that resolves an open request offers to mark it done, prefilled with the post; an unrelated post offers nothing',
  async run(sim) {
    const g = await sim.guild();
    await updateSettings(sim.ctx, g.workspaceId, { communityType: 'course' });
    const asker = sim.user(g, 'u-mia', 'mia');
    const request = await sim.say(g, asker, g.help, 'would love the slides shared before each live call');
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(item.kind, 'request');

    await sim.say(g, sim.founder, g.general, 'Our office moves to a new building next month, see you all there');
    assert.equal((await sim.cards(g, 'done_suggestion')).length, 0, 'an unrelated post offers nothing');

    await sim.say(g, sim.founder, g.general, 'The slides are now shared before each live call, in the portal under Resources');
    const card = await sim.card(g, 'done_suggestion');
    assert.match((card.view as { title: string }).title, new RegExp(`^Is #${item.number} done\\?`));
    assert.match((card.view as { description: string }).description, /tell the person who asked/);
    const res = await sim.click(g, card, 'done', { outcome: 'The slides are now shared before each live call, in the portal under Resources.' });
    assert.ok(res.ok, res.message);
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'shipped');
    assert.equal((await sim.cards(g, 'new_feedback'))[0].decision, 'settled', 'the item’s own card is settled too');
    const replyCard = await sim.card(g, 'shipped_reply');
    assert.ok((await sim.click(g, replyCard, 'post')).ok);
    assert.ok(sim.publicIn(g).some((p) => p.replyTo === request.id && /slides are now shared/.test(p.content)), 'the asker is told in their thread');

    // Software keeps today's behavior: no suggestions.
    const h = await sim.guild('Plainsoft');
    await sim.say(h, sim.user(h, 'u-ivo', 'ivo'), h.help, 'would love the slides shared before each live call');
    await sim.say(h, sim.founder, h.general, 'The slides are now shared before each live call, in the portal under Resources');
    assert.equal((await sim.cards(h, 'done_suggestion')).length, 0);
  },
};

export const s55: Scenario = {
  id: 'S55',
  title: 'Areas and web3 hold up: area facts never replace public ones, relearned facts and new docs keep their area, edits and Undo close their gaps',
  async run(sim) {
    const g = await sim.guild();
    await updateSettings(sim.ctx, g.workspaceId, { communityType: 'web3' });
    const area = await saveArea(sim.ctx, g.workspaceId, { name: 'Members', channels: [{ communityId: g.communityId, channelId: g.general }] });

    // A public fact, then a members-only one about the same thing: the public fact stays as it was for everyone.
    await sim.say(g, sim.founder, g.help, 'Office hours are now on Tuesdays at 5 PM UTC');
    const pub = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: g.workspaceId, content: { contains: 'Tuesdays' } } });
    await sim.say(g, sim.founder, g.general, 'Office hours are now on Thursdays at 5 PM UTC for members');
    const members = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: g.workspaceId, content: { contains: 'Thursdays' } } });
    assert.equal(members.areaId, area.id);
    const pubNow = await sim.db.memory.findUniqueOrThrow({ where: { id: pub.id } });
    assert.equal(pubNow.status, 'active', 'an area fact never replaces a public one');
    assert.equal(pubNow.disputed, false, 'nor disputes it');

    // Learned again with no message to go by, the members fact keeps its area.
    await sim.db.memory.update({ where: { id: members.id }, data: { writtenAt: null, sourceMessageId: null } });
    await relearnMemories(sim.ctx, g.workspaceId, 'unwritten', async () => ({ place: null, repliedTo: null }));
    const relearned = await sim.db.memory.findMany({ where: { workspaceId: g.workspaceId, status: 'active', content: { contains: 'Thursdays' } } });
    assert.ok(relearned.length > 0 && relearned.every((m) => m.areaId === area.id), 'relearning keeps the area');

    // A doc added for the area starts there: none of it is ever open to everyone.
    await addTextSource(sim.ctx, g.workspaceId, '# Members handbook\n\nMembers get early access to every release, one week before everyone else.', area.id);
    await sim.drain();
    assert.equal(await sim.db.chunk.count({ where: { workspaceId: g.workspaceId, areaId: null } }), 0);

    // An edit can't slip a seed phrase in: it's removed and the member is warned.
    const u = sim.user(g, 'u-kofi', 'kofi');
    const msg = await sim.say(g, u, g.help, 'hey can anyone help me with my wallet');
    await onMessageEdited(sim.ctx, await getCommunity(sim.ctx, g.communityId), msg.id, 'my seed phrase is abandon ability able about above absent absorb abstract absurd abuse access accident');
    await sim.drain();
    const stored = await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: msg.id } });
    assert.doesNotMatch(stored.content, /abandon ability/);
    assert.ok(sim.publicIn(g).some((p) => p.replyTo === msg.id && /delete that message/i.test(p.content)), 'warned after the edit');
    // A question about seed phrases is a question, not a phrase.
    const q = await sim.say(g, u, g.help, 'How should someone safely store their recovery phrase offline without anyone seeing?');
    const kept = await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: q.id } });
    assert.match(kept.content, /safely store their recovery phrase/);

    // Skipped, then declined from the dashboard: Undo can't bring the item back.
    await sim.say(g, sim.user(g, 'u-ada', 'ada'), g.help, 'the claim page is broken, it fails every time I connect');
    const card = await sim.card(g, 'new_feedback');
    assert.ok((await sim.click(g, card, 'skip')).ok);
    const item = await sim.db.feedbackItem.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.ok(await declineItem(sim.ctx, item.id, '', sim.founder));
    const undo = await sim.click(g, card, 'undo');
    assert.equal(undo.ok, false, 'nothing to undo after a decline');
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'closed');
  },
};
