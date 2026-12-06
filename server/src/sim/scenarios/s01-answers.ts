import assert from 'node:assert/strict';
import { correctAnswer, findKnownIssues, onReaction } from '../../core/answer';
import { addTextSource } from '../../core/ingest';
import { deleteMemory, restoreMemory } from '../../core/memory';
import { syncMemoryChecks } from '../../core/memoryChecks';
import { retrieve } from '../../core/retrieval';
import { updateSettings } from '../../core/workspace';
import type { Scenario } from '../types';

export const s01: Scenario = {
  id: 'S1',
  title: 'Install → onboarding → 30-day history import',
  async run(sim) {
    const g = await sim.guild('Hopper', { readChannelIds: [] });
    const day = 86_400_000;
    const now = sim.clock.now().getTime();
    const [alice, bob, carol] = ['u-alice', 'u-bob', 'u-carol'].map((u) => sim.user(g, u, u.slice(2)));
    // History that existed before the bot was configured.
    sim.discord.post(g.guildId, g.general, alice, 'the dashboard crashes with a 500 error when I open the dead letter page', { at: new Date(now - 3 * day) });
    sim.discord.post(g.guildId, g.feedback, bob, 'feature request: please add support for Ruby workers, would be great for our Rails app', { at: new Date(now - 5 * day) });
    sim.discord.post(g.guildId, g.help, carol, 'how do I configure cron timezones for a schedule?', { at: new Date(now - 2 * day) });
    sim.discord.post(g.guildId, g.general, sim.founder, 'heads up: the payload limit is now 1 MB on all paid plans', { at: new Date(now - 4 * day) });
    sim.discord.post(g.guildId, g.general, alice, 'gm', { at: new Date(now - 1 * day) });
    sim.discord.post(g.guildId, g.general, bob, 'the CLI crashes with an error when I run hopper dev on windows', { at: new Date(now - 45 * day) });

    // Onboarding picks channels, which triggers the import.
    await updateSettings(sim.ctx, g.workspaceId, { readChannelIds: [g.help, g.general, g.feedback] });
    await sim.queue.enqueue('history.import', { workspaceId: g.workspaceId });
    await sim.drain();

    const items = await sim.db.feedbackItem.findMany({ where: { workspaceId: g.workspaceId } });
    assert.equal(items.length, 2, 'two feedback items from the last 30 days');
    assert.ok(items.every((i) => i.imported && i.status === 'pending_approval'));
    assert.ok(!items.some((i) => /windows/i.test(i.summary)), 'the 45-day-old message is outside the window');
    const questions = await sim.db.communityMessage.count({ where: { workspaceId: g.workspaceId, classification: 'question', imported: true } });
    assert.equal(questions, 1);
    const facts = await sim.db.memory.findMany({ where: { workspaceId: g.workspaceId, kind: 'team_fact' } });
    assert.equal(facts.length, 1, 'team fact learned from history');
    assert.equal(sim.publicIn(g).length, 0, 'zero public posts during import');
    const cards = await sim.cards(g);
    assert.deepEqual(cards.map((c) => c.kind), ['import_summary'], 'exactly one summary card, no per-item cards');
    assert.equal(sim.discord.cardMessages(g.guildId).length, 1);
    // Re-running the import is a no-op.
    await sim.queue.enqueue('history.import', { workspaceId: g.workspaceId });
    await sim.drain();
    assert.equal((await sim.cards(g)).length, 1);
  },
};

export const s02: Scenario = {
  id: 'S2',
  title: 'Answerable question → reply in the channel with citation',
  live: true,
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    const docs = await sim.db.document.count({ where: { workspaceId: g.workspaceId } });
    assert.ok(docs >= 40, `crawled ${docs} docs pages`);
    const u = sim.user(g, 'u-nina', 'nina');
    const q = await sim.say(g, u, g.help, 'What is the default number of retries for a job, and is the backoff exponential?');
    const answer = await sim.db.answer.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(answer.decision, 'posted', `answer decision was ${answer.decision}`);
    const posts = sim.publicIn(g);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].channelId, g.help, 'replies in the same channel, no new thread');
    assert.equal(posts[0].replyTo, q.id, 'as a Discord reply to the question');
    assert.match(posts[0].content, /\/docs\/jobs\/retries/, 'cites the retries page');
    assert.match(posts[0].content, /Automated reply/);
    assert.deepEqual(posts[0].pinged, []);
    const out = await sim.db.outboundMessage.findFirstOrThrow({ where: { purpose: 'answer' } });
    assert.equal(out.status, 'sent');
    // 👍 reaction is recorded.
    await onReaction(sim.ctx, g.communityId, posts[0].id, '👍', 1);
    assert.equal((await sim.db.answer.findFirstOrThrow({ where: { id: answer.id } })).thumbsUp, 1);
  },
};

export const s03: Scenario = {
  id: 'S3',
  title: 'Unanswerable question → silent + card → founder answers → memory',
  live: true,
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    const u = sim.user(g, 'u-raj', 'raj');
    const q = await sim.say(g, u, g.help, 'Is there an official Ruby SDK for Rails apps?');
    assert.equal(sim.publicIn(g).length, 0, 'bot stays silent when unsure');
    const card = await sim.card(g, 'escalation');
    const res = await sim.click(g, card, 'answer', { text: 'No Ruby SDK yet. From Rails you can call the Hopper REST API directly with any HTTP client.' });
    assert.ok(res.ok, res.message);
    const posts = sim.publicIn(g);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].channelId, g.help);
    assert.equal(posts[0].replyTo, q.id, 'replies to the question in its channel');
    assert.deepEqual(posts[0].pinged, [u], 'mentions the asker');
    assert.match(posts[0].content, /Reply from the team/);
    const mem = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: g.workspaceId, kind: 'verified_answer' } });
    assert.match(mem.question ?? '', /Ruby SDK/);
    const esc = await sim.db.escalation.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(esc.status, 'answered');
    // A second click is refused.
    const again = await sim.click(g, card, 'answer', { text: 'dup' });
    assert.equal(again.ok, false);
    assert.equal(sim.publicIn(g).length, 1);

    // The same question again with an @mention and other punctuation: one card, one answer, both closed.
    const mei = sim.user(g, 'u-mei', 'mei');
    const first = await sim.say(g, mei, g.help, 'Is there a Kubernetes operator for on-prem installs?');
    await sim.say(g, mei, g.help, '<@cm-bot>, is there a kubernetes operator for on-prem installs?', { mentionsBot: true });
    assert.equal(await sim.db.escalation.count({ where: { workspaceId: g.workspaceId, status: 'open' } }), 2, 'both copies are escalated');
    const open = await sim.cards(g, 'escalation', 'open');
    assert.equal(open.length, 1, 'the copy shares the first card');
    assert.ok((await sim.click(g, open[0], 'answer', { text: 'No Kubernetes operator yet. On-prem installs run from the Docker Compose file.' })).ok);
    assert.equal(await sim.db.escalation.count({ where: { workspaceId: g.workspaceId, status: 'open' } }), 0, 'answering closes the copy too');
    const replies = sim.publicIn(g).filter((p) => /Reply from the team/.test(p.content) && /Kubernetes/.test(p.content));
    assert.equal(replies.length, 1, 'one reply, not one per copy');
    assert.equal(replies[0].replyTo, first.id, 'the reply goes to the first copy');

    // Ignoring a card ignores its copies.
    await sim.say(g, mei, g.help, 'Is there an Apple Watch complication?');
    await sim.say(g, mei, g.help, '<@cm-bot> is there an Apple Watch complication?', { mentionsBot: true });
    assert.ok((await sim.click(g, await sim.card(g, 'escalation'), 'dismiss')).ok);
    assert.equal(await sim.db.escalation.count({ where: { workspaceId: g.workspaceId, status: 'open' } }), 0, 'ignoring closes the copy too');

    // The same question pasted into another channel shares the first card too.
    await sim.say(g, mei, g.help, 'Can I export my dashboards as PDF files?');
    sim.clock.advance(60_000);
    await sim.say(g, mei, g.general, 'Can I export my dashboards as PDF files?');
    assert.equal((await sim.cards(g, 'escalation', 'open')).length, 1, 'a cross-posted copy shares the first card');

    // Saving without replying: the bot learns the answer, the thread stays quiet, and the copy closes.
    const before = sim.publicIn(g).length;
    const saved = await sim.click(g, await sim.card(g, 'escalation'), 'save', { text: 'Dashboards export as PDF from the Share menu.' });
    assert.ok(saved.ok, saved.message);
    assert.equal(sim.publicIn(g).length, before, 'nothing is posted');
    assert.equal(await sim.db.escalation.count({ where: { workspaceId: g.workspaceId, status: 'open' } }), 0, 'saving closes the copy too');
    await sim.drain();
    assert.ok(await sim.db.memory.findFirst({ where: { workspaceId: g.workspaceId, kind: 'verified_answer', question: { contains: 'PDF' } } }), 'the answer is remembered');
  },
};

export const s04: Scenario = {
  id: 'S4',
  title: 'Same question in other words → answered from memory',
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    const raj = sim.user(g, 'u-raj', 'raj');
    await sim.say(g, raj, g.help, 'Is there an official Ruby SDK for Rails apps?');
    await sim.click(g, await sim.card(g, 'escalation'), 'answer', { text: 'No Ruby SDK yet. From Rails you can call the Hopper REST API directly with any HTTP client.' });
    const mei = sim.user(g, 'u-mei', 'mei');
    await sim.say(g, mei, g.help, 'any ruby sdk for a rails app?');
    const answers = await sim.db.answer.findMany({ where: { workspaceId: g.workspaceId }, orderBy: { createdAt: 'asc' } });
    const second = answers[1];
    assert.equal(second.decision, 'posted');
    const citations = second.citations as { id: string }[];
    assert.ok(citations.some((c) => c.id.startsWith('m:')), 'cites the verified memory');
    assert.equal(sim.publicIn(g).length, 2);
  },
};

export const s15: Scenario = {
  id: 'S15',
  title: 'Founder corrects an answer → correction memory is used next time',
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    const u = sim.user(g, 'u-nina', 'nina');
    await sim.say(g, u, g.help, 'What is the default number of retries for a job, and is the backoff exponential?');
    const first = await sim.db.answer.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(first.decision, 'posted');
    await correctAnswer(sim.ctx, g.workspaceId, first.id, 'Default retries for a job is 3 (4 attempts total) and the backoff is exponential starting at 10 seconds.', sim.founder);
    await sim.drain(); // learning runs as a job
    const mem = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: g.workspaceId, kind: 'correction' } });
    assert.equal(mem.answerId, first.id);
    sim.clock.advance(60_000);
    const v = sim.user(g, 'u-vic', 'vic');
    await sim.say(g, v, g.help, 'what is the default retries for a job? is backoff exponential?');
    const second = (await sim.db.answer.findMany({ where: { workspaceId: g.workspaceId }, orderBy: { createdAt: 'asc' } }))[1];
    assert.equal(second.decision, 'posted');
    assert.ok((second.citations as { id: string }[]).some((c) => c.id === `m:${mem.id}`), 'uses the correction');
  },
};

export const s21: Scenario = {
  id: 'S21',
  title: 'Burst of questions in one channel → over the limit waits and retries, then escalates; none dropped',
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    await updateSettings(sim.ctx, g.workspaceId, { channelAnswersPer30s: 1, channelAnswersPerHour: 2 });
    const question = 'What is the default number of retries for a job, and is the backoff exponential?';
    for (const name of ['ana', 'ben', 'cy']) await sim.say(g, sim.user(g, `u-${name}`, name), g.help, question);
    const decisions = async () => (await sim.db.answer.findMany({ where: { workspaceId: g.workspaceId }, orderBy: { createdAt: 'asc' } })).map((a) => a.decision);
    assert.deepEqual(await decisions(), ['posted'], 'one answer inside the 30-second limit; the others wait');

    await sim.advance(31_000);
    assert.deepEqual(await decisions(), ['posted', 'posted'], 'the next question is answered once the window passes');

    // The hourly limit (2) is reached, so the third keeps retrying for about 5 minutes, then goes to the team.
    for (let i = 0; i < 10; i++) await sim.advance(31_000);
    assert.deepEqual(await decisions(), ['posted', 'posted', 'escalated'], 'never dropped: escalated after the retries');
    await sim.card(g, 'escalation');
    assert.match(JSON.stringify(sim.discord.cardMessages(g.guildId).at(-1)), /Too many questions at once/, 'the card says why');
    assert.equal(sim.publicIn(g).length, 2);
  },
};

export const s22: Scenario = {
  id: 'S22',
  title: 'Several questions in one message → answers the confident parts, escalates the rest',
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    const u = sim.user(g, 'u-ola', 'ola');
    await sim.say(g, u, g.help, 'What is the default number of retries for a job, and is the backoff exponential?\nIs there an official Ruby SDK for Rails apps?');
    const m = await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal((m.questions as string[]).length, 2, 'the classifier found two questions');
    const answer = await sim.db.answer.findFirstOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.equal(answer.decision, 'posted', 'the answerable part is posted');
    const posts = sim.publicIn(g);
    assert.equal(posts.length, 1, 'one reply for the whole message');
    assert.match(posts[0].content, /retries/i);
    assert.doesNotMatch(posts[0].content, /\*\*/, 'one reply as a person writes it, with no headings restating the questions');
    assert.match(posts[0].content, /I'm not sure about your other question, so I've passed it to the team: “Is there an official Ruby SDK for Rails apps\?”/, 'names what went to the team');
    assert.match(posts[0].content, /\/docs\/jobs\/retries/, 'cites the retries page');
    await sim.card(g, 'escalation');
    const card = JSON.stringify(sim.discord.cardMessages(g.guildId).at(-1));
    const stillOpen = card.match(/"name":"Still unanswered","value":"([^"]*)"/)?.[1] ?? '';
    assert.match(stillOpen, /Ruby SDK/);
    assert.doesNotMatch(stillOpen, /retries/, 'only the unanswered part is listed');
  },
};

export const s23: Scenario = {
  id: 'S23',
  title: 'Founder pastes a doc → the bot answers from it; removing it stops that',
  async run(sim) {
    const g = await sim.guild();
    const content = '# Refunds\n## Refund window\nCustomers can request a full refund within 14 days of purchase by emailing the billing team. Refunds go back to the original card within 5 business days.';
    const doc = await addTextSource(sim.ctx, g.workspaceId, content);
    await sim.drain();
    const source = await sim.db.source.findUniqueOrThrow({ where: { id: doc.id } });
    assert.equal(source.status, 'ready', 'the pasted doc syncs like any source');
    assert.equal(source.title, 'Refunds', 'titled from its first heading');
    const drafted = await sim.db.productProfile.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.ok(drafted.draftedAt, 'the profile is drafted from the pasted doc');

    // New docs re-draft an unedited profile; once the team edits it, it's left alone.
    await sim.advance(60_000);
    await addTextSource(sim.ctx, g.workspaceId, '# Pricing\n## Plans\nThe Pro plan costs 12 dollars per user per month and includes unlimited boards.');
    await sim.drain();
    const redrafted = await sim.db.productProfile.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } });
    assert.ok(redrafted.draftedAt! > drafted.draftedAt!, 'changed docs re-draft the profile');
    await sim.db.productProfile.update({ where: { workspaceId: g.workspaceId }, data: { name: 'Edited by the team', editedAt: sim.clock.now() } });
    await addTextSource(sim.ctx, g.workspaceId, '# Status\n## Uptime\nThe status page lists incidents and uptime for the last 90 days.');
    await sim.drain();
    assert.equal((await sim.db.productProfile.findUniqueOrThrow({ where: { workspaceId: g.workspaceId } })).name, 'Edited by the team', 'team edits are never overwritten');
    assert.ok((await sim.db.chunk.count({ where: { workspaceId: g.workspaceId } })) > 0, 'and is chunked and embedded');

    const u = sim.user(g, 'u-rae', 'rae');
    await sim.say(g, u, g.help, 'Can I get a full refund within 14 days of purchase?');
    const posts = sim.publicIn(g);
    assert.equal(posts.length, 1, 'answered from the pasted doc');
    assert.match(posts[0].content, /refund/i);
    assert.doesNotMatch(posts[0].content, /Sources:|text:/, 'pasted docs have no public link to show');

    await sim.db.source.delete({ where: { id: doc.id } });
    assert.equal(await sim.db.chunk.count({ where: { document: { sourceId: doc.id } } }), 0, 'removing it removes its chunks');
    await sim.say(g, u, g.help, 'Can I get a full refund within 14 days of purchase, by card?');
    assert.equal(sim.publicIn(g).length, 1, 'nothing left to answer from');
  },
};

export const s24: Scenario = {
  id: 'S24',
  title: '@mentions: pings and "who are you" get a short reply, complaints an acknowledgement; unapproved feedback stays private',
  async run(sim) {
    const g = await sim.guild();
    await sim.docsSource(g);
    await sim.connect(g, 'linear', 'linear_completed');
    const bot = `<@${sim.discord.botUserId}>`;
    const [ana, ben, cy, dee] = ['u-ana', 'u-ben', 'u-cy', 'u-dee'].map((u) => sim.user(g, u, u.slice(2)));

    // An empty ping and "who are you" get a short in-character reply, and no card.
    const ping = await sim.say(g, ana, g.general, bot, { mentionsBot: true });
    const who = await sim.say(g, ben, g.help, `${bot} who are you?`, { mentionsBot: true });
    let posts = sim.publicIn(g);
    assert.equal(posts.length, 2);
    assert.deepEqual(posts.map((p) => p.replyTo), [ping.id, who.id]);
    for (const p of posts) {
      assert.match(p.content, /community bot/);
      assert.doesNotMatch(p.content, /Sources:|passed it to the team/);
    }
    assert.equal((await sim.cards(g, 'escalation')).length, 0, 'no card for the team');

    // Not addressed to the bot: silent. A Discord reply to the bot's message counts as addressed.
    await sim.say(g, cy, g.help, 'who are you?');
    assert.equal(sim.publicIn(g).length, 2, 'chat not addressed to the bot stays silent');
    await sim.say(g, cy, g.help, 'what are you exactly?', { replyTo: posts[1].id });
    assert.equal(sim.publicIn(g).length, 3, 'a reply to the bot is answered');
    assert.equal((await sim.cards(g, 'escalation')).length, 0);

    // From production: a member asked another member about their setup, the bot answered for them,
    // and then replied to "I know that" with an offer to help.
    const fan = await sim.say(g, ana, g.help, 'Hopper looks so good, I moved my whole workflow over and it has been smooth');
    const toAna = await sim.say(g, cy, g.help, 'Do you use the API or a connection?', { replyTo: fan.id });
    assert.equal(sim.publicIn(g).length, 3, "a question in reply to another member is theirs to answer");
    const storedId = async (id: string) => (await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: g.workspaceId, platformMessageId: id } })).id;
    assert.equal(await sim.db.answer.count({ where: { messageId: await storedId(toAna.id) } }), 0);
    const knewIt = await sim.say(g, cy, g.help, 'I know that', { replyTo: sim.publicIn(g)[2].id });
    assert.equal(sim.publicIn(g).length, 3, 'a reply to the bot that asks nothing gets no reply');
    assert.equal((await sim.db.answer.findUniqueOrThrow({ where: { messageId: await storedId(knewIt.id) } })).reason, 'acknowledgement');
    assert.equal((await sim.cards(g, 'escalation')).length, 0);
    // An @mention in a reply to another member still reaches the bot.
    sim.clock.advance(60_000);
    await sim.say(g, ben, g.help, `${bot} who are you?`, { mentionsBot: true, replyTo: fan.id });
    assert.equal(sim.publicIn(g).length, 4);

    // A complaint aimed at the bot: an acknowledgement, and only the feedback card.
    await sim.say(g, dee, g.general, `${bot} your tool is so buggy, it crashes all the time`, { mentionsBot: true });
    posts = sim.publicIn(g);
    assert.equal(posts.length, 5);
    assert.match(posts[4].content, /Thanks for reporting this/);
    assert.equal((await sim.cards(g, 'new_feedback')).length, 1);
    assert.equal((await sim.cards(g, 'escalation')).length, 0, 'no second card');

    // D7: the known-issue tool never shows feedback the team hasn't approved.
    assert.equal((await findKnownIssues(sim.ctx, g.workspaceId, 'tool buggy crashes all the time', null, 0)).length, 0, 'pending feedback stays private');
    await sim.click(g, await sim.card(g, 'new_feedback'), 'create');
    const known = await findKnownIssues(sim.ctx, g.workspaceId, 'tool buggy crashes all the time', null, 0);
    assert.equal(known.length, 1, 'tracked feedback is a known issue');
    assert.equal(known[0].identifier, sim.linear.only().identifier);
  },
};

const words = (topic: string) => Array.from({ length: 40 }, (_, i) => `${topic}${i % 7}`).join(' ');

export const s27: Scenario = {
  id: 'S27',
  title: 'Memory cards: a change replaces the old card (restorable), out-of-date cards are never searched, re-pasted docs keep unchanged sections',
  async run(sim) {
    const g = await sim.guild();
    const ws = g.workspaceId;
    const searchIds = async (q: string) => (await retrieve(sim.ctx, ws, q, 10)).evidence.map((e) => e.id);

    // A change to the same thing replaces the old card, which stays as history and can be restored.
    assert.match(await sim.command(g, sim.founder, 'remember', { fact: 'Upload limit is 50MB per file' }), /Saved/);
    sim.clock.advance(60_000);
    assert.match(await sim.command(g, sim.founder, 'remember', { fact: 'Upload limit is now 200MB per file' }), /replaced an older note/);
    const [oldCard, newCard] = await sim.db.memory.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: 'asc' } });
    assert.equal(oldCard.status, 'superseded');
    assert.equal(oldCard.supersededById, newCard.id);
    assert.match(oldCard.changeReason ?? '', /Replaced/);
    assert.ok((await searchIds('upload limit per file')).includes(`m:${newCard.id}`));
    assert.ok(!(await searchIds('upload limit per file')).includes(`m:${oldCard.id}`), 'replaced cards are not searched');
    await restoreMemory(sim.ctx, ws, oldCard.id);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: newCard.id } })).status, 'superseded', 'restoring makes the newer card history');
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: oldCard.id } })).status, 'active');

    // Expired, not-yet-valid and needs-review cards are kept but never searched.
    await sim.db.memory.update({ where: { id: oldCard.id }, data: { validUntil: new Date(sim.clock.now().getTime() - 1) } });
    assert.ok(!(await searchIds('upload limit per file')).includes(`m:${oldCard.id}`), 'expired');
    await sim.db.memory.update({ where: { id: oldCard.id }, data: { validUntil: null, validFrom: new Date(sim.clock.now().getTime() + 86_400_000) } });
    assert.ok(!(await searchIds('upload limit per file')).includes(`m:${oldCard.id}`), 'not valid yet');
    await sim.db.memory.update({ where: { id: oldCard.id }, data: { validFrom: null, needsReview: true } });
    assert.ok(!(await searchIds('upload limit per file')).includes(`m:${oldCard.id}`), 'needs review');

    // A held message that looks like an update disputes the card it may change, so the bot asks the team.
    assert.match(await sim.command(g, sim.founder, 'remember', { fact: 'Seat limit is 10 per workspace' }), /Saved/);
    await sim.say(g, sim.founder, g.general, 'that seat limit per workspace is now 25');
    const seats = await sim.db.memory.findFirstOrThrow({ where: { workspaceId: ws, content: 'Seat limit is 10 per workspace' } });
    assert.equal(seats.disputed, true, 'the old card is disputed, not silently kept');
    assert.ok(await sim.db.memory.findFirst({ where: { workspaceId: ws, needsReview: true, rawContent: { contains: 'now 25' } } }), 'the unclear update waits for review');
    const asker = sim.user(g, 'u-seats', 'sid');
    const q = await sim.say(g, asker, g.help, 'what is the seat limit per workspace?');
    const asked = await sim.db.communityMessage.findFirstOrThrow({ where: { workspaceId: ws, platformMessageId: q.id } });
    assert.equal((await sim.db.answer.findUniqueOrThrow({ where: { messageId: asked.id } })).decision, 'escalated');

    // A one-off answer to one member isn't kept as a fact.
    const u = sim.user(g, 'u-oneoff', 'olive');
    await sim.say(g, u, g.help, 'Can I still get a refund for my order from last year?');
    const before = await sim.db.memory.count({ where: { workspaceId: ws } });
    await sim.click(g, await sim.card(g, 'escalation'), 'answer', { text: 'Done, I refunded your account.' });
    assert.equal(sim.publicIn(g).filter((p) => p.content.includes('refunded your account')).length, 1, 'the answer is still posted');
    assert.equal(await sim.db.memory.count({ where: { workspaceId: ws } }), before, 'but not remembered');

    // Pasting a doc with the same title updates it; unchanged sections keep their chunk and date.
    const v1 = `# Guide\n\n## Setup\n\n${words('setup')}\n\n## Billing\n\n${words('billing')}`;
    await addTextSource(sim.ctx, ws, v1);
    await sim.drain();
    const first = await sim.db.chunk.findMany({ where: { workspaceId: ws }, orderBy: { ordinal: 'asc' } });
    assert.equal(first.length, 2);
    sim.clock.advance(86_400_000);
    await addTextSource(sim.ctx, ws, v1.replace(words('billing'), `${words('billing')} changed`));
    await sim.drain();
    assert.equal(await sim.db.source.count({ where: { workspaceId: ws, kind: 'text' } }), 1, 'a re-paste is a new version, not a second doc');
    const second = await sim.db.chunk.findMany({ where: { workspaceId: ws }, orderBy: { ordinal: 'asc' } });
    assert.equal(second.length, 2);
    assert.equal(second[0].id, first[0].id, 'unchanged section keeps its chunk');
    assert.equal(second[0].firstSeenAt.getTime(), first[0].firstSeenAt.getTime(), 'and its date');
    assert.notEqual(second[1].id, first[1].id, 'the edited section is new');
    assert.ok(second[1].firstSeenAt > first[1].firstSeenAt);
  },
};

export const s28: Scenario = {
  id: 'S28',
  title: 'Memory checks: a held update and a disagreement each become one card, settled by one tap or one sentence; deleting one side settles it too; Skip can be undone',
  async run(sim) {
    const g = await sim.guild();
    const ws = g.workspaceId;
    const live = (where: object) => sim.db.memory.findMany({ where: { workspaceId: ws, status: 'active', ...where } });
    const postedCard = async (cardId: string) => sim.db.outboundMessage.findUnique({ where: { idempotencyKey: `card:${cardId}` } });

    // A held update: one card that shows the reply and the card it may change, posted to the approval channel.
    await sim.command(g, sim.founder, 'remember', { fact: 'Seat limit is 10 per workspace' });
    await sim.say(g, sim.founder, g.general, 'that seat limit per workspace is now 25');
    const review = await sim.card(g, 'memory_review');
    assert.match(JSON.stringify(review.view), /now 25/);
    assert.match(JSON.stringify(review.view), /Seat limit is 10/, 'shows the card it may change');
    assert.ok(await postedCard(review.id), 'posted to Discord');

    // The founder writes the fact: the held reply and the old card go, the new fact is used.
    const res = await sim.click(g, review, 'rewrite', { text: 'Seat limit is 25 per workspace' });
    assert.ok(res.ok, res.message);
    assert.equal((await live({ OR: [{ disputed: true }, { needsReview: true }] })).length, 0, 'nothing left on hold');
    assert.ok((await live({ content: { contains: '25' } })).length >= 1);
    assert.equal((await live({ content: 'Seat limit is 10 per workspace' })).length, 0, 'the old value is not used');
    assert.equal((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: review.id } })).status, 'done');

    // Two cards disputed before groups existed: one conflict card for both. Deleting one settles it.
    const base = { workspaceId: ws, kind: 'team_fact' as const, entity: 'acme', attribute: 'website_url', disputed: true };
    const a = await sim.db.memory.create({ data: { ...base, content: 'Acme is at https://lite.acme.dev' } });
    const b = await sim.db.memory.create({ data: { ...base, content: 'Acme moved to https://acme.dev' } });
    await syncMemoryChecks(sim.ctx, ws);
    const conflict = await sim.card(g, 'memory_conflict');
    assert.equal((await live({ disputeGroup: conflict.refId })).length, 2);
    await deleteMemory(sim.ctx, ws, a.id);
    await syncMemoryChecks(sim.ctx, ws);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: b.id } })).disputed, false, 'nothing left to disagree with');
    assert.equal((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: conflict.id } })).decision, 'settled');

    // Keep one: the others become history pointing at it.
    const c = await sim.db.memory.create({ data: { ...base, attribute: 'support_email', content: 'Support is help@acme.dev' } });
    const d = await sim.db.memory.create({ data: { ...base, attribute: 'support_email', content: 'Support is team@acme.dev' } });
    await syncMemoryChecks(sim.ctx, ws);
    const pick = await sim.card(g, 'memory_conflict');
    assert.ok((await sim.click(g, pick, `keep_${d.id}`)).ok);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: c.id } })).supersededById, d.id);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: d.id } })).disputed, false);

    // A quiet check (history import) waits in the inbox without a Discord post.
    const held = await sim.db.memory.create({ data: { workspaceId: ws, kind: 'team_fact', content: 'Out now in the latest release', needsReview: true } });
    await syncMemoryChecks(sim.ctx, ws, { quiet: true });
    const quiet = await sim.db.approvalCard.findUniqueOrThrow({ where: { kind_refId: { kind: 'memory_review', refId: held.id } } });
    assert.equal(quiet.status, 'open');
    assert.equal(await postedCard(quiet.id), null, 'not posted');
    assert.ok((await sim.click(g, quiet, 'discard')).ok);
    assert.equal((await sim.db.memory.findUniqueOrThrow({ where: { id: held.id } })).status, 'deleted');

    // Skip, then Undo: the card and the item open again as they were.
    await sim.connect(g, 'linear', 'linear_completed');
    await sim.say(g, sim.user(g, 'u-bug', 'bea'), g.feedback, 'Bug: exporting a report crashes the app every time');
    const fb = await sim.card(g, 'new_feedback');
    assert.ok((await sim.click(g, fb, 'skip')).undoable);
    const undone = await sim.click(g, fb, 'undo');
    assert.ok(undone.ok, undone.message);
    assert.equal((await sim.db.approvalCard.findUniqueOrThrow({ where: { id: fb.id } })).status, 'open');
    assert.equal((await sim.db.feedbackItem.findUniqueOrThrow({ where: { id: fb.refId } })).status, 'pending_approval');
    assert.match(JSON.stringify((await postedCard(fb.id))?.components), /:create/, 'Discord card has its buttons back');
    assert.equal((await sim.click(g, fb, 'undo')).ok, false, 'nothing to undo on an open card');
  },
};
